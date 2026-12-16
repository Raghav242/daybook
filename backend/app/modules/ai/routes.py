import json
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.errors import Invalid
from app.infrastructure.database import get_session
from app.modules.ai.providers import AiUnavailable
from app.modules.ai.repository import AiRepository
from app.modules.ai.service import AiService
from app.modules.auth.dependencies import current_user
from app.modules.dashboard.routes import get_service as get_dashboard
from app.modules.settings.repository import SettingsRepository
from app.modules.settings.service import SettingsService

router = APIRouter(prefix="/ai", tags=["ai"])


def get_service(session: Session = Depends(get_session), user=Depends(current_user)):
    return AiService(
        AiRepository(session, user.id),
        SettingsService(SettingsRepository(session, user.id)),
        dashboard=get_dashboard(session, user),
    )


class Status(BaseModel):
    """``local`` is true when the model runs on this machine (Ollama), false when hosted."""

    available: bool
    model: str
    provider: Literal["ollama", "groq"]
    local: bool
    message: str


class InsightItem(BaseModel):
    title: str
    detail: str
    kind: Literal["good", "warning", "tip", "info"]


class TopCategory(BaseModel):
    category: str
    spent: str


class Highlights(BaseModel):
    """Exact figures computed by Daybook, not by the model."""

    currency: str
    month: str
    spent: str
    last_month_same_point: str
    change_pct: int | None
    top_category: TopCategory | None
    income: str
    net: str
    average_month: str
    over_budget: list[str]


class Insight(BaseModel):
    summary: str
    insights: list[InsightItem]
    tip: str
    highlights: Highlights | None
    generated_at: datetime
    model: str


class InsightState(BaseModel):
    """``fresh`` is false when the money data changed since the insight was generated."""

    insight: Insight | None
    fresh: bool
    has_data: bool


class GenerateInput(BaseModel):
    force: bool = False


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class ChatInput(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=20)


@router.get("/status", response_model=Status)
def status(service: AiService = Depends(get_service)):
    """Whether the local model can be reached."""
    return service.status()


@router.get("/insights", response_model=InsightState)
def insights(service: AiService = Depends(get_service)):
    """The last insight, without generating. Fast: the model is never called."""
    return service.insights()


@router.post("/insights", response_model=InsightState)
def generate(data: GenerateInput, service: AiService = Depends(get_service)):
    """Generate today's insight. Without `force`, an up-to-date insight is returned as is."""
    return service.generate(data.force)


@router.post("/chat")
def chat(data: ChatInput, service: AiService = Depends(get_service)):
    """Answer the last user message. The reply streams as JSON lines: {"delta": "..."},
    then {"done": true}, or {"error": "..."} if the model stops responding."""
    if data.messages[-1].role != "user":
        raise Invalid("The last message must be a question.")
    # The data is read now, before streaming starts; streaming only talks to the model.
    model, messages = service.chat_messages([m.model_dump() for m in data.messages[-12:]])

    def lines():
        try:
            for piece in service.stream(model, messages):
                yield json.dumps({"delta": piece}) + "\n"
            yield json.dumps({"done": True, "model": model}) + "\n"
        except AiUnavailable as error:
            yield json.dumps({"error": error.message}) + "\n"

    return StreamingResponse(lines(), media_type="application/x-ndjson")
