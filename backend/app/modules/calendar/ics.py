"""Read an iCalendar (RFC 5545) feed into Daybook calendar-entry and task values.

Repeating events are expanded into one entry per occurrence within a window around today.
Each value carries an ``external_id``: a hash of the feed's UID and the occurrence, so the
same occurrence keeps its identity across syncs and edits made in the source calendar
update the existing entry.
"""

import hashlib
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import recurring_ical_events
from icalendar import Calendar

from app.modules.calendar.feeds import FeedError

PAST_DAYS = 90
FUTURE_DAYS = 400
MAX_EVENTS = 5000
MAX_TASKS = 2000
TITLE_LENGTH = 200
TEXT_LENGTH = 10000
# RFC 5545: an event with a start time and no end takes no time. Entries need an end.
INSTANT = timedelta(minutes=1)


def external_id(*parts: str) -> str:
    return hashlib.sha256("\x1f".join(parts).encode()).hexdigest()


def text(component, key: str) -> str:
    return str(component.get(key) or "")


def title(component) -> str:
    return clip(" ".join(text(component, "SUMMARY").split()) or "(No title)", TITLE_LENGTH)


def clip(value: str, length: int) -> str:
    return value if len(value) <= length else value[: length - 1].rstrip() + "…"


def aware(value: datetime, zone: ZoneInfo) -> datetime:
    """Floating (zone-less) times are read in the account's timezone."""
    return (value if value.tzinfo else value.replace(tzinfo=zone)).astimezone(timezone.utc)


def midnight(day: date, zone: ZoneInfo) -> datetime:
    return datetime.combine(day, time(), zone).astimezone(timezone.utc)


def parse(body: bytes) -> Calendar:
    try:
        calendar = Calendar.from_ical(body)
    except Exception:  # icalendar raises ValueError and others for malformed input
        calendar = None
    if calendar is None or getattr(calendar, "name", None) != "VCALENDAR":
        raise FeedError("This address did not return a calendar (iCalendar) file.")
    return calendar


def event_values(component, zone: ZoneInfo) -> dict | None:
    if str(component.get("STATUS", "")).upper() == "CANCELLED" or "DTSTART" not in component:
        return None
    start = component.decoded("DTSTART")
    end = component.decoded("DTEND") if "DTEND" in component else None
    duration = component.decoded("DURATION") if "DURATION" in component else None
    description = text(component, "DESCRIPTION")
    location = text(component, "LOCATION")
    if location:
        description = "Location: " + location + ("\n\n" + description if description else "")
    values = dict(
        title=title(component),
        description=clip(description, TEXT_LENGTH),
    )
    if isinstance(start, datetime):
        start_at = aware(start, zone)
        if isinstance(end, datetime):
            end_at = aware(end, zone)
        elif duration is not None:
            end_at = start_at + duration
        else:
            end_at = start_at
        if end_at <= start_at:
            end_at = start_at + INSTANT
        return dict(
            values, all_day=False, start=start_at, end=end_at, start_date=None, end_date=None
        )
    # All-day: the end date is exclusive, and a missing end means one day.
    end_day = end if isinstance(end, date) and not isinstance(end, datetime) else None
    if end_day is None and duration is not None:
        end_day = start + timedelta(days=duration.days)
    if end_day is None or end_day <= start:
        end_day = start + timedelta(days=1)
    return dict(
        values,
        all_day=True,
        start_date=start,
        end_date=end_day,
        start=midnight(start, zone),
        end=midnight(end_day, zone),
    )


def repeating_uids(calendar: Calendar) -> set[str]:
    """UIDs of events that repeat (a rule, extra dates, or overridden occurrences)."""
    return {
        str(component.get("UID") or "")
        for component in calendar.walk("VEVENT")
        if any(key in component for key in ("RRULE", "RDATE", "RECURRENCE-ID"))
    }


def occurrence_key(component, repeating: bool) -> str:
    """For a repeating event, the occurrence's original start: stable even when that one
    occurrence is moved. A single event is identified by its UID alone, so moving it in the
    source calendar updates the same entry."""
    if not repeating:
        return ""
    marker = component.get("RECURRENCE-ID") or component.get("DTSTART")
    return marker.to_ical().decode() if marker is not None else ""


def events(calendar: Calendar, zone: ZoneInfo, today: date) -> dict[str, dict]:
    window_start = today - timedelta(days=PAST_DAYS)
    window_end = today + timedelta(days=FUTURE_DAYS)
    try:
        occurrences = recurring_ical_events.of(calendar, components=["VEVENT"]).between(
            window_start, window_end
        )
    except Exception:
        raise FeedError("This calendar has a repeating event that could not be read.") from None
    repeating = repeating_uids(calendar)
    found: dict[str, dict] = {}
    for component in occurrences:
        uid = str(component.get("UID") or "")
        try:
            values = event_values(component, zone)
        except (KeyError, TypeError, ValueError):
            continue  # one unreadable event does not stop the rest
        if values is None:
            continue
        if uid:
            key = external_id("event", uid, occurrence_key(component, uid in repeating))
        else:  # RFC 5545 requires a UID; without one, the best identity is what it is
            key = external_id("event", values["title"], str(values["start"]))
        found[key] = values
        if len(found) > MAX_EVENTS:
            raise FeedError(f"This calendar has more than {MAX_EVENTS} events to sync.")
    return found


def tasks(calendar: Calendar, zone: ZoneInfo) -> dict[str, dict]:
    """To-dos (VTODO). A repeating to-do is imported once, as its current instance."""
    found: dict[str, dict] = {}
    for component in calendar.walk("VTODO"):
        status = str(component.get("STATUS", "")).upper()
        uid = str(component.get("UID") or "")
        if status == "CANCELLED" or not uid:
            continue
        due = component.decoded("DUE") if "DUE" in component else None
        found[external_id("task", uid)] = dict(
            title=title(component),
            notes=clip(text(component, "DESCRIPTION"), TEXT_LENGTH),
            due_date=due if isinstance(due, date) and not isinstance(due, datetime) else None,
            due_at=aware(due, zone) if isinstance(due, datetime) else None,
            completed=status == "COMPLETED" or "COMPLETED" in component,
        )
        if len(found) > MAX_TASKS:
            raise FeedError(f"This calendar has more than {MAX_TASKS} to-dos to sync.")
    return found
