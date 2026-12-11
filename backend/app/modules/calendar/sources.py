"""Calendar subscriptions: add, remove and sync external iCalendar feeds."""

import logging
from datetime import datetime, timedelta, timezone
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import Conflict, Invalid, NotFound
from app.modules.calendar import feeds, ics
from app.modules.calendar.models import CalendarEntry, CalendarSource
from app.modules.settings.service import SettingsService
from app.modules.tasks.models import Task

logger = logging.getLogger(__name__)
MAX_SOURCES = 10
# Opening the app re-syncs feeds last synced longer ago than this.
STALE_AFTER = timedelta(minutes=30)
EVENT_FIELDS = ("title", "description", "start", "end", "all_day", "start_date", "end_date")
TASK_FIELDS = ("title", "notes", "due_date", "due_at")


class CalendarSourceRepository:
    def __init__(self, session: Session, user_id: UUID):
        self.session = session
        self.user_id = user_id

    def list(self):
        return self.session.scalars(
            select(CalendarSource)
            .where(CalendarSource.user_id == self.user_id)
            .order_by(CalendarSource.name, CalendarSource.id)
        ).all()

    def get(self, source_id: UUID):
        return self.session.scalar(
            select(CalendarSource).where(
                CalendarSource.id == source_id, CalendarSource.user_id == self.user_id
            )
        )

    def synced(self, model, source: CalendarSource):
        return self.session.scalars(
            select(model).where(model.user_id == self.user_id, model.source_id == source.id)
        ).all()

    def count(self, model, source: CalendarSource) -> int:
        return self.session.scalar(
            select(func.count()).where(model.user_id == self.user_id, model.source_id == source.id)
        )

    def remove(self, source: CalendarSource):
        for model in (CalendarEntry, Task):
            self.session.execute(
                delete(model).where(model.user_id == self.user_id, model.source_id == source.id)
            )
        self.session.delete(source)
        self.session.commit()


def merge(session, existing, incoming: dict[str, dict], fields, make, update=None, keep=None):
    """Make ``existing`` synced rows match ``incoming`` (keyed by external_id). Returns changes."""
    rows = {row.external_id: row for row in existing}
    changes = 0
    for key, values in incoming.items():
        row = rows.pop(key, None)
        if row is None:
            created = make(key, values)
            if created is not None:
                session.add(created)
                changes += 1
            continue
        target = update(row, values) if update else {k: values[k] for k in fields}
        if any(getattr(row, k) != v for k, v in target.items()):
            for k, v in target.items():
                setattr(row, k, v)
            changes += 1
    for row in rows.values():
        if keep is None or not keep(row):
            session.delete(row)
            changes += 1
    return changes


class CalendarSourceService:
    def __init__(self, repository: CalendarSourceRepository, settings: SettingsService):
        self.repository = repository
        self.settings = settings
        if repository.user_id != settings.repository.user_id:
            raise ValueError("Calendar sources and settings must use the same owner.")

    @property
    def session(self):
        return self.repository.session

    def output(self, source: CalendarSource):
        return dict(
            id=source.id,
            name=source.name,
            host=httpx.URL(source.url).host,
            last_synced_at=source.last_synced_at,
            last_error=source.last_error,
            events=self.repository.count(CalendarEntry, source),
            tasks=self.repository.count(Task, source),
        )

    def get(self, source_id: UUID):
        source = self.repository.get(source_id)
        if source is None:
            raise NotFound("This calendar could not be found.")
        return source

    def list(self):
        return [self.output(source) for source in self.repository.list()]

    def create(self, name: str, raw_url: str):
        try:
            return self._create(name, raw_url)
        except (Invalid, Conflict) as error:
            # The address is a secret: log only its host, never the full link.
            try:
                host = httpx.URL(feeds.normalize_url(raw_url)).host
            except feeds.FeedError:
                host = "(unreadable address)"
            logger.warning("Adding a calendar from %s was refused: %s", host, error)
            raise

    def _create(self, name: str, raw_url: str):
        sources = self.repository.list()
        if len(sources) >= MAX_SOURCES:
            raise Invalid(f"You can sync up to {MAX_SOURCES} calendars.")
        try:
            url = feeds.normalize_url(raw_url)
        except feeds.FeedError as error:
            raise Invalid(str(error)) from None
        if any(source.url == url for source in sources):
            raise Conflict("This calendar is already synced.")
        # Check the address works before saving it, so a typo is reported straight away.
        try:
            calendar = ics.parse(feeds.fetch(url))
        except feeds.FeedError as error:
            raise Invalid(str(error)) from None
        now = datetime.now(timezone.utc)
        source = CalendarSource(
            user_id=self.repository.user_id,
            name=" ".join(name.split()),
            url=url,
            created_at=now,
            last_synced_at=now,
            last_error="",
        )
        self.session.add(source)
        self.session.flush()
        try:
            self.apply(source, calendar)
        except feeds.FeedError as error:
            self.session.rollback()
            raise Invalid(str(error)) from None
        self.session.commit()
        return self.output(source)

    def delete(self, source_id: UUID):
        """Unsubscribe and remove every event and task that came from this calendar."""
        self.repository.remove(self.get(source_id))

    def apply(self, source: CalendarSource, calendar) -> int:
        zone = ZoneInfo(self.settings.get().timezone)
        today = datetime.now(timezone.utc).astimezone(zone).date()
        events = ics.events(calendar, zone, today)
        tasks = ics.tasks(calendar, zone)
        owner = dict(user_id=self.repository.user_id, source_id=source.id)
        window_start = ics.midnight(today - timedelta(days=ics.PAST_DAYS), zone)

        def new_task(key, values):
            # Finished to-dos are not imported, only kept in step once imported.
            return None if values["completed"] else Task(**owner, external_id=key, **values)

        def task_update(row, values):
            # Completing a synced task in Daybook sticks; the source can also complete it.
            return {k: values[k] for k in TASK_FIELDS} | {
                "completed": row.completed or values["completed"]
            }

        return merge(
            self.session,
            self.repository.synced(CalendarEntry, source),
            events,
            EVENT_FIELDS,
            lambda key, values: CalendarEntry(**owner, external_id=key, **values),
            # Older events fall outside the synced window; they are history, not deletions.
            keep=lambda row: row.end < window_start,
        ) + merge(
            self.session,
            self.repository.synced(Task, source),
            tasks,
            TASK_FIELDS,
            new_task,
            update=task_update,
        )

    def sync_source(self, source: CalendarSource) -> int:
        """Refresh one calendar. A failure is recorded on the source rather than raised."""
        source_id = source.id
        try:
            changes = self.apply(source, ics.parse(feeds.fetch(source.url)))
            source.last_synced_at = datetime.now(timezone.utc)
            source.last_error = ""
            self.session.commit()
            return changes
        except feeds.FeedError as failure:
            self.session.rollback()
            error = str(failure)
            logger.warning(
                "Syncing calendar %s from %s failed: %s",
                source_id,
                httpx.URL(source.url).host,
                error,
            )
        except IntegrityError:
            # Another sync of the same calendar (another tab) committed first.
            self.session.rollback()
            return 0
        source = self.get(source_id)
        source.last_synced_at = datetime.now(timezone.utc)
        source.last_error = error
        self.session.commit()
        return 0

    def sync(self, source_id: UUID):
        source = self.get(source_id)
        changed = self.sync_source(source)
        return {"changed": changed, "sources": [self.output(self.get(source_id))]}

    def sync_all(self, stale_only: bool):
        now = datetime.now(timezone.utc)
        changed = 0
        for source in self.repository.list():
            if stale_only and source.last_synced_at and now - source.last_synced_at < STALE_AFTER:
                continue
            changed += self.sync_source(source)
        return {"changed": changed, "sources": self.list()}
