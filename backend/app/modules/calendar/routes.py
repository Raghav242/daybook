from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.infrastructure.database import get_session
from app.modules.auth.dependencies import current_user
from app.modules.calendar.repository import CalendarEntryRepository
from app.modules.calendar.schemas import (
    CalendarEntryInput,
    CalendarEntryOutput,
    CalendarSourceInput,
    CalendarSourceOutput,
    SyncResult,
)
from app.modules.calendar.service import CalendarEntryService
from app.modules.calendar.sources import CalendarSourceRepository, CalendarSourceService
from app.modules.settings.repository import SettingsRepository
from app.modules.settings.service import SettingsService

router = APIRouter(prefix="/calendar", tags=["calendar"])
sources_router = APIRouter(prefix="/calendar-sources", tags=["calendar"])


def get_service(session: Session = Depends(get_session), user=Depends(current_user)):
    return CalendarEntryService(
        CalendarEntryRepository(session, user.id),
        SettingsService(SettingsRepository(session, user.id)),
    )


def get_sources(session: Session = Depends(get_session), user=Depends(current_user)):
    return CalendarSourceService(
        CalendarSourceRepository(session, user.id),
        SettingsService(SettingsRepository(session, user.id)),
    )


class Page(BaseModel):
    items: list[CalendarEntryOutput]
    total: int
    offset: int
    limit: int


@router.get("", response_model=Page)
def list_records(
    offset: int = Query(0, ge=0),
    limit: int = Query(25, ge=1, le=100),
    period: Literal["all", "upcoming", "past"] = "all",
    service: CalendarEntryService = Depends(get_service),
):
    return service.list(offset, limit, period)


@router.get("/{record_id}", response_model=CalendarEntryOutput)
def get_record(record_id: UUID, service: CalendarEntryService = Depends(get_service)):
    return service.get(record_id)


@router.post("", response_model=CalendarEntryOutput, status_code=201)
def create(data: CalendarEntryInput, service: CalendarEntryService = Depends(get_service)):
    return service.create(data)


@router.put("/{record_id}", response_model=CalendarEntryOutput)
def update(
    record_id: UUID, data: CalendarEntryInput, service: CalendarEntryService = Depends(get_service)
):
    return service.update(record_id, data)


@router.delete("/{record_id}", status_code=204)
def delete(record_id: UUID, service: CalendarEntryService = Depends(get_service)):
    service.delete(record_id)
    return Response(status_code=204)


@sources_router.get("", response_model=list[CalendarSourceOutput])
def list_sources(service: CalendarSourceService = Depends(get_sources)):
    return service.list()


@sources_router.post("", response_model=CalendarSourceOutput, status_code=201)
def add_source(data: CalendarSourceInput, service: CalendarSourceService = Depends(get_sources)):
    """Subscribe to an iCalendar (ICS) address and import its events and to-dos."""
    return service.create(data.name, data.url)


@sources_router.post("/sync", response_model=SyncResult)
def sync_sources(stale: bool = False, service: CalendarSourceService = Depends(get_sources)):
    """Refresh every synced calendar, or with ``stale`` only those not synced recently."""
    return service.sync_all(stale)


@sources_router.post("/{source_id}/sync", response_model=SyncResult)
def sync_source(source_id: UUID, service: CalendarSourceService = Depends(get_sources)):
    return service.sync(source_id)


@sources_router.delete("/{source_id}", status_code=204)
def remove_source(source_id: UUID, service: CalendarSourceService = Depends(get_sources)):
    service.delete(source_id)
    return Response(status_code=204)
