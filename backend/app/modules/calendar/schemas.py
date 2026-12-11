from datetime import date, timezone
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field, model_validator

from app.core.schemas import Input, Output


class CalendarEntryInput(Input):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=10000)
    start: AwareDatetime
    end: AwareDatetime
    all_day: bool = False
    start_date: date | None = None
    end_date: date | None = None
    # Read-only link to a synced calendar. Accepted so clients can echo a record back,
    # but never written: only calendar sync sets it.
    source_id: UUID | None = Field(default=None, exclude=True)
    source: str | None = Field(default=None, exclude=True)

    @model_validator(mode="after")
    def order(self):
        if self.end <= self.start:
            raise ValueError("End must be after start.")
        if self.all_day:
            if not self.start_date or not self.end_date or self.end_date <= self.start_date:
                raise ValueError(
                    "All-day entries require a start date and an exclusive end date after it."
                )
        elif self.start_date or self.end_date:
            raise ValueError("Date fields are only for all-day entries.")
        self.start = self.start.astimezone(timezone.utc)
        self.end = self.end.astimezone(timezone.utc)
        return self


class CalendarEntryOutput(CalendarEntryInput, Output):
    id: UUID
    # Name of the synced calendar this entry comes from; None for entries made in Daybook.
    source_id: UUID | None = None
    source: str | None = None


class CalendarSourceInput(Input):
    name: str = Field(min_length=1, max_length=80)
    url: str = Field(min_length=1, max_length=2000)


class CalendarSourceOutput(BaseModel):
    """A subscription. Its address is a secret, so only the host name is returned."""

    id: UUID
    name: str
    host: str
    last_synced_at: AwareDatetime | None
    last_error: str
    events: int
    tasks: int


class SyncResult(BaseModel):
    changed: int
    sources: list[CalendarSourceOutput]
