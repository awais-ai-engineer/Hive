"""Queue automatic channel recaps and track per-speaker permission."""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "e85493cb412f"
down_revision = "d45e6f708192"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("huddle_members", sa.Column("share_notes", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("huddle_sessions", sa.Column("shared_notes", JSONB()))
    op.add_column("huddle_sessions", sa.Column("notes_due_at", sa.DateTime(timezone=True)))
    op.create_index("ix_huddle_sessions_notes_due_at", "huddle_sessions", ["notes_due_at"])


def downgrade():
    op.drop_index("ix_huddle_sessions_notes_due_at", table_name="huddle_sessions")
    op.drop_column("huddle_sessions", "notes_due_at")
    op.drop_column("huddle_sessions", "shared_notes")
    op.drop_column("huddle_members", "share_notes")
