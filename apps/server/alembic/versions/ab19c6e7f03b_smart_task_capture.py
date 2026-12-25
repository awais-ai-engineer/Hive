"""Store provenance, review state and idempotent smart task captures."""

import sqlalchemy as sa
from alembic import op

revision = "ab19c6e7f03b"
down_revision = "2ce5a4e3b0f8"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("tasks", sa.Column("capture_key", sa.String(64), nullable=True))
    op.add_column("tasks", sa.Column("capture_kind", sa.String(8), nullable=True))
    op.add_column("tasks", sa.Column("needs_review", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("tasks", sa.Column("due_hint", sa.String(80), nullable=True))
    op.create_unique_constraint("uq_tasks_capture_key", "tasks", ["capture_key"])


def downgrade():
    op.drop_constraint("uq_tasks_capture_key", "tasks", type_="unique")
    for column in ("due_hint", "needs_review", "capture_kind", "capture_key"):
        op.drop_column("tasks", column)
