"""Granular MCP grants, preserving existing tokens and their original capabilities."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "f12ba8439a01"
down_revision = "cb92a81e0504"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("mcp_connection_keys", sa.Column("permissions", JSONB(none_as_null=True), nullable=True))
    op.create_table(
        "mcp_task_requests",
        sa.Column("bot_id", sa.String(26), sa.ForeignKey("app_bots.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("request_id", sa.String(36), primary_key=True),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("task_id", sa.String(26), nullable=False),
        sa.Column("status", sa.String(8), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def downgrade():
    # The old runtime does not understand customized read restrictions. Revoke customized
    # keys rather than silently broadening them on rollback. Legacy rows stay intact.
    op.execute("DELETE FROM mcp_connection_keys WHERE permissions IS NOT NULL")
    op.drop_table("mcp_task_requests")
    op.drop_column("mcp_connection_keys", "permissions")
