"""Track explicit per-Huddle OpenRouter processing consent separately."""
import sqlalchemy as sa
from alembic import op

revision = "1bd4f3d2a9e7"
down_revision = "e85493cb412f"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("huddle_members", sa.Column("openrouter_notes", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade():
    op.drop_column("huddle_members", "openrouter_notes")
