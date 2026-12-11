from datetime import date, datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    ForeignKeyConstraint,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    select,
)
from sqlalchemy.orm import Mapped, column_property, mapped_column

from app.infrastructure.database import Base
from app.infrastructure.types import UTCDateTime


class CalendarSource(Base):
    """An external calendar subscribed to by its iCalendar (ICS) address.

    Its events become calendar entries and its to-dos become tasks, each linked back through
    ``source_id`` and a stable ``external_id``. Synced records are refreshed from the feed.
    """

    __tablename__ = "calendar_sources"
    __table_args__ = (
        # Target of the same-owner composite foreign keys on calendar entries and tasks.
        UniqueConstraint("id", "user_id", name="uq_calendar_sources_id_user"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(80))
    # The subscription address is a secret (it grants read access); it is never returned.
    url: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime())
    last_synced_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    last_error: Mapped[str] = mapped_column(Text, default="")


def source_constraints(table: str):
    """Keys of a synced record: its source stays in the owner's account, and each feed item
    maps to at most one record."""
    return (
        ForeignKeyConstraint(
            ["source_id", "user_id"],
            ["calendar_sources.id", "calendar_sources.user_id"],
            name=f"fk_{table}_source_owner",
        ),
        UniqueConstraint("source_id", "external_id", name=f"uq_{table}_source_external"),
        CheckConstraint(
            "(source_id IS NULL) = (external_id IS NULL)", name=f"{table}_source_external"
        ),
    )


def source_name(model):
    """Read-only display name of the calendar a synced record comes from."""
    return column_property(
        select(CalendarSource.name)
        .where(CalendarSource.id == model.source_id, CalendarSource.user_id == model.user_id)
        .correlate_except(CalendarSource)
        .scalar_subquery()
    )


class CalendarEntry(Base):
    __tablename__ = "calendar"
    __table_args__ = (
        CheckConstraint('"end" > start', name="event_time_order"),
        CheckConstraint(
            "(all_day = false AND start_date IS NULL AND end_date IS NULL) OR (all_day = true AND start_date IS NOT NULL AND end_date IS NOT NULL AND end_date > start_date)",
            name="event_date_order",
        ),
        *source_constraints("calendar"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    start: Mapped[datetime] = mapped_column(UTCDateTime(), index=True)
    end: Mapped[datetime] = mapped_column(UTCDateTime())
    all_day: Mapped[bool] = mapped_column(Boolean, default=False)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    # Set only by calendar sync; read-only through the API.
    source_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True, index=True)
    # SHA-256 of the feed's UID and occurrence, so re-syncs update rather than duplicate.
    external_id: Mapped[str | None] = mapped_column(String(64), nullable=True)


CalendarEntry.source = source_name(CalendarEntry)
