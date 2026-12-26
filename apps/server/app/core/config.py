from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    port: int = 4000
    web_origin: str = "http://localhost:3000"
    database_url: str = "postgresql+asyncpg://hive:hive@localhost:5434/hive"
    db_pool_size: int = Field(default=4, ge=1)
    db_max_overflow: int = Field(default=2, ge=0)
    redis_url: str = "redis://localhost:6380"
    socketio_channel: str = "hive-socketio"
    moderation_url: str = "http://localhost:8000"
    google_client_id: str = ""
    google_client_secret: str = ""
    # Dedicated encryption key and per-provider OAuth registrations for integrations.
    # Never reuse login credentials implicitly.
    integration_token_key: str = ""
    integration_oauth_clients: str = "{}"
    # Explicit operator allowlist: only release providers after their public consent review.
    integration_public_providers: list[str] = Field(default_factory=list)
    # Legacy enterprise/pilot workspace credentials are preserved; new BYO registrations are disabled.
    integration_workspace_registrations_enabled: bool = False
    jwt_secret: str = "dev-change-me"
    access_token_minutes: int = 15
    refresh_token_days: int = 30
    cookie_secure: bool = False
    # WebRTC STUN servers as JSON; authenticated Coturn settings are configured below.
    ice_servers: str = '[{"urls": "stun:stun.l.google.com:19302"}]'
    # Coturn REST API settings. Credentials are minted per authenticated participant and expire.
    turn_urls: str = ""
    turn_shared_secret: str = ""
    turn_credential_ttl_seconds: int = Field(default=86400, ge=300, le=604800)
    call_invitation_seconds: int = Field(default=45, ge=15, le=180)
    call_reconnect_grace_seconds: int = Field(default=90, ge=15, le=300)
    transcription_url: str = ""
    transcription_token: str = ""
    upload_dir: str = "uploads"
    storage_driver: str = "local"
    max_image_mb: int = 10
    max_video_mb: int = 100
    max_audio_mb: int = 10
    max_file_mb: int = 10
    supabase_url: str = ""
    supabase_service_key: str = ""
    supabase_bucket: str = "hive-media"
    signed_url_seconds: int = 3600
    # Seeds the daily word so answers can't be worked out from the word list alone.
    game_secret: str = "dev-game-secret"
    # AI features: "disabled" or "anthropic". Everything AI stays off until a key is set.
    ai_provider: str = "disabled"
    anthropic_api_key: str = ""
    # Separate optional, free-only router for consented shared Huddle notes.
    openrouter_api_key: str = ""
    groq_api_key: str = ""
    # Groq has no per-request price ceiling. Only enable on a verified Free-plan org.
    groq_free_plan_confirmed: bool = False
    ai_model: str = "claude-sonnet-5-5"
    ai_rate_limit_per_hour: int = 60
    ai_max_input_chars: int = 24000
    ai_max_output_tokens: int = 2000

    # Browser push (Web Push with VAPID). Leave empty to switch push off; generate a pair with
    # `python -m app.push.keys`.
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = "mailto:admin@example.com"

    @field_validator("web_origin", "supabase_url", "supabase_service_key", "supabase_bucket", mode="before")
    @classmethod
    def trim_configuration(cls, value):
        return value.strip().rstrip("/") if isinstance(value, str) else value

    def validate_storage(self):
        if self.storage_driver not in ("local", "supabase"):
            raise ValueError("STORAGE_DRIVER must be local or supabase")
        if self.storage_driver == "supabase" and not all((self.supabase_url, self.supabase_service_key, self.supabase_bucket)):
            raise ValueError("Supabase storage requires SUPABASE_URL, SUPABASE_SERVICE_KEY and SUPABASE_BUCKET")


settings = Settings()
