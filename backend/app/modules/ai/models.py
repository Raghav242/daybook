from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import ForeignKey, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base
from app.infrastructure.types import UTCDateTime


class AiInsight(Base):
    """The last generated daily insight for one user.

    ``fingerprint`` identifies the money data (and month) it was generated from, so the same
    insight is shown again until that data changes or the user asks for a new one.
    """

    __tablename__ = "ai_insights"
    __table_args__ = (UniqueConstraint("user_id", name="uq_ai_insights_user"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False)
    fingerprint: Mapped[str] = mapped_column(String(64))
    model: Mapped[str] = mapped_column(String(100))
    content: Mapped[str] = mapped_column(Text)
    generated_at: Mapped[datetime] = mapped_column(UTCDateTime())
