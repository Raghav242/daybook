"""Synced calendars: subscriptions to external iCalendar (ICS) feeds.

Upgrade
- Creates ``calendar_sources``.
- Adds ``source_id`` and ``external_id`` to ``calendar`` and ``tasks``. Existing records are
  unchanged and stay ordinary (unsynced) records.

Downgrade
- Permanently deletes every synced event and task and every calendar subscription. Records
  created in Daybook are kept.
"""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

SYNCED = ("calendar", "tasks")


def upgrade():
    op.create_table(
        "calendar_sources",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("url", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=False, server_default=""),
        sa.UniqueConstraint("id", "user_id", name="uq_calendar_sources_id_user"),
    )
    op.create_index("ix_calendar_sources_user_id", "calendar_sources", ["user_id"])
    for table in SYNCED:
        with op.batch_alter_table(table) as batch:
            batch.add_column(sa.Column("source_id", sa.Uuid(), nullable=True))
            batch.add_column(sa.Column("external_id", sa.String(64), nullable=True))
            batch.create_index(f"ix_{table}_source_id", ["source_id"])
            batch.create_unique_constraint(
                f"uq_{table}_source_external", ["source_id", "external_id"]
            )
            batch.create_foreign_key(
                f"fk_{table}_source_owner",
                "calendar_sources",
                ["source_id", "user_id"],
                ["id", "user_id"],
            )
            batch.create_check_constraint(
                f"{table}_source_external", "(source_id IS NULL) = (external_id IS NULL)"
            )


def downgrade():
    for table in SYNCED:
        op.execute(sa.text(f"DELETE FROM {table} WHERE source_id IS NOT NULL"))
        with op.batch_alter_table(table) as batch:
            batch.drop_constraint(f"{table}_source_external", type_="check")
            batch.drop_constraint(f"fk_{table}_source_owner", type_="foreignkey")
            batch.drop_constraint(f"uq_{table}_source_external", type_="unique")
            batch.drop_index(f"ix_{table}_source_id")
            batch.drop_column("external_id")
            batch.drop_column("source_id")
    op.drop_index("ix_calendar_sources_user_id", "calendar_sources")
    op.drop_table("calendar_sources")
