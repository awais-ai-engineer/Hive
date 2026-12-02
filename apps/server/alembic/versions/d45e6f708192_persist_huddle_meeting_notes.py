"""Persist Huddle notes for the authorized session."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "d45e6f708192"
down_revision = "c34d5e6f7081"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("huddle_sessions", sa.Column("meeting_notes", postgresql.JSONB(), nullable=True))
    op.add_column("huddle_sessions", sa.Column("meeting_notes_hash", sa.String(length=64), nullable=True))
    op.add_column("huddle_sessions", sa.Column("meeting_notes_generated_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("huddle_sessions", "meeting_notes_generated_at")
    op.drop_column("huddle_sessions", "meeting_notes_hash")
    op.drop_column("huddle_sessions", "meeting_notes")
