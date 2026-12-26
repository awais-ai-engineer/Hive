"""Member-owned, revocable assistant connections."""
import sqlalchemy as sa
from alembic import op

revision = "cb92a81e0504"
down_revision = "bc87c51de429"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "assistant_links",
        sa.Column("space_id", sa.String(26), primary_key=True),
        sa.Column("user_id", sa.String(26), primary_key=True),
        sa.Column("channel_id", sa.String(26), sa.ForeignKey("channels.id", ondelete="CASCADE"), nullable=False),
        sa.Column("token_hash", sa.String(64), unique=True, nullable=False),
        sa.Column("token_hint", sa.String(8), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_used", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(["space_id", "user_id"], ["space_members.space_id", "space_members.user_id"], ondelete="CASCADE"),
    )


def downgrade():
    op.drop_table("assistant_links")
