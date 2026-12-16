"""AI insights: the cached daily insight.

Upgrade
- Creates ``ai_insights``: at most one cached insight per user, with the fingerprint of the
  money data it was generated from.

Downgrade
- Drops the cached insights. They are regenerated on the next visit.
"""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "ai_insights",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("model", sa.String(100), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("generated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("user_id", name="uq_ai_insights_user"),
    )


def downgrade():
    op.drop_table("ai_insights")
