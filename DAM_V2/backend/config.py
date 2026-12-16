from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "DAM_V2"
    APP_ENV: str = "development"
    BASE_URL: str = "http://localhost:8000"
    FRONTEND_URL: str = "http://localhost:5173"

    SECRET_KEY: str = "dev-secret-key-change-in-production-32bytes"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440

    SUPERADMIN_EMAIL: str = "superadmin@dam.dev"
    SUPERADMIN_PASSWORD: str = "SuperAdmin@12345"
    SUPERADMIN_SECRET_KEY: str = "dev-superadmin-secret-key-change-in-prod"

    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URL: str = "http://localhost:8000/api/auth/google/callback"

    DATABASE_URL: str = f"sqlite:///{(BASE_DIR / 'dam_v2.db').as_posix()}"

    STORAGE_DRIVER: str = "local"
    LOCAL_STORAGE_PATH: str = str(BASE_DIR / "storage")
    MAX_UPLOAD_BYTES: int = 5 * 1024 * 1024 * 1024  # 5 GB
    TRASH_RETENTION_DAYS: int = 30
    HANDOVER_EXPIRY_DAYS: int = 90

    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_SECURE: bool = False
    SMTP_USER: str = ""
    SMTP_PASS: str = ""
    SMTP_FROM: str = "noreply@dam.dev"


settings = Settings()
