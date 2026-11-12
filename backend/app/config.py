"""Runtime settings, read from environment variables (see .env.example)."""
import os
from dataclasses import dataclass, field


def _list(value: str) -> list[str]:
    return [v.strip() for v in value.split(",") if v.strip()]


@dataclass(frozen=True)
class Settings:
    # Gemini. Leave GEMINI_API_KEY empty to run in offline mode (rule-based Bobo, for UI work without quota).
    gemini_api_key: str = field(default_factory=lambda: os.getenv("GEMINI_API_KEY", ""))
    model_bobo: str = field(default_factory=lambda: os.getenv("GEMINI_MODEL_BOBO", "gemini-3.8-flash"))
    model_evaluator: str = field(default_factory=lambda: os.getenv("GEMINI_MODEL_EVALUATOR", "gemini-3.8-flash"))

    # Storage: "firestore" (cloud) or "memory" (lost on restart, for quick tests without credentials).
    store: str = field(default_factory=lambda: os.getenv("STORE", "memory"))
    gcp_project: str = field(default_factory=lambda: os.getenv("GOOGLE_CLOUD_PROJECT", ""))
    firestore_database: str = field(default_factory=lambda: os.getenv("FIRESTORE_DATABASE", "(default)"))

    allowed_origins: list[str] = field(
        default_factory=lambda: _list(os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"))
    )
    max_turns: int = field(default_factory=lambda: int(os.getenv("MAX_TURNS", "20")))

    @property
    def offline(self) -> bool:
        return not self.gemini_api_key


settings = Settings()
