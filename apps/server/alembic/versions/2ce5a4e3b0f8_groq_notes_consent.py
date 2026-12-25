"""Track explicit per-Huddle Groq processing consent separately."""
import sqlalchemy as sa
from alembic import op

revision = "2ce5a4e3b0f8"
down_revision = "1bd4f3d2a9e7"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("huddle_members", sa.Column("groq_notes", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade():
    op.drop_column("huddle_members", "groq_notes")
