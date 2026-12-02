"""27 message pins."""

import sqlalchemy as sa

from alembic import op

revision = "c34d5e6f7081"
down_revision = "c4b13a91d572"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "message_pins",

        sa.Column("id", sa.String(26), nullable=False),
        sa.Column("message_id", sa.String(26), nullable=False),
        sa.Column("pinned_by", sa.String(26), nullable=False),
        sa.Column("scope", sa.String(16), nullable=False),

        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),

        sa.PrimaryKeyConstraint("id"),

        sa.ForeignKeyConstraint(
            ["message_id"],
            ["messages.id"],
            ondelete="CASCADE",
        ),

        sa.ForeignKeyConstraint(
            ["pinned_by"],
            ["users.id"],
            ondelete="CASCADE",
        ),

        sa.CheckConstraint(
            "scope IN ('personal', 'shared')",
            name="ck_message_pins_scope",
        ),
    )

    op.create_index(
        "ix_message_pins_message_id",
        "message_pins",
        ["message_id"],
    )

    op.create_index(
        "uq_message_pins_personal",
        "message_pins",
        ["pinned_by", "message_id"],
        unique=True,
        postgresql_where=sa.text("scope = 'personal'"),
    )

    op.create_index(
        "uq_message_pins_shared",
        "message_pins",
        ["message_id"],
        unique=True,
        postgresql_where=sa.text("scope = 'shared'"),
    )


def downgrade() -> None:
    op.drop_index(
        "uq_message_pins_shared",
        table_name="message_pins",
    )

    op.drop_index(
        "uq_message_pins_personal",
        table_name="message_pins",
    )

    op.drop_index(
        "ix_message_pins_message_id",
        table_name="message_pins",
    )

    op.drop_table("message_pins")
