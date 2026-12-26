"""Workspace-scoped personal OAuth connections.

Revision ID: bc87c51de429
Revises: ab19c6e7f03b
"""
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "bc87c51de429"
down_revision = "ab19c6e7f03b"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "integration_registrations",
        sa.Column("space_id", sa.String(26), sa.ForeignKey("spaces.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("provider", sa.String(40), primary_key=True),
        sa.Column("credentials_ciphertext", sa.Text(), nullable=False),
    )
    op.create_table(
        "mcp_connection_keys",
        sa.Column("bot_id", sa.String(26), sa.ForeignKey("app_bots.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("issued_by", sa.String(26), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("token_hash", sa.String(64), unique=True, nullable=False),
        sa.Column("token_hint", sa.String(8), nullable=False),
        sa.Column("send_messages", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("send_photos", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "integration_grants",
        sa.Column("space_id", sa.String(26), sa.ForeignKey("spaces.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("provider", sa.String(40), primary_key=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.create_table(
        "integration_connections",
        sa.Column("space_id", sa.String(26), nullable=False),
        sa.Column("user_id", sa.String(26), nullable=False),
        sa.Column("provider", sa.String(40), nullable=False),
        sa.Column("token_ciphertext", sa.Text(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.Column("granted_scopes", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False),
        sa.Column("connected_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("last_checked_at", sa.DateTime(timezone=True)),
        sa.Column("needs_reconnect", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.PrimaryKeyConstraint("space_id", "user_id", "provider"),
        sa.ForeignKeyConstraint(["space_id", "user_id"], ["space_members.space_id", "space_members.user_id"],
                                ondelete="CASCADE", name="fk_integration_connection_membership"),
    )


def downgrade():
    op.drop_table("integration_connections")
    op.drop_table("integration_grants")
    op.drop_table("mcp_connection_keys")
    op.drop_table("integration_registrations")
