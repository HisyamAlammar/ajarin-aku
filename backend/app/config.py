"""Runtime settings, read from environment variables (see .env.example).

Every credential is optional in development: with no AI key the backend runs in offline mode,
and with no database URL it keeps data in memory. Set APP_ENV=production to make missing pieces an error.
"""
import os
from dataclasses import dataclass, field

AGENTS = ("bobo", "evaluator", "extractor")


def _list(value: str) -> list[str]:
    return [v.strip() for v in value.split(",") if v.strip()]


def _env(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


@dataclass(frozen=True)
class AgentConfig:
    """Which model serves one agent. Empty values mean "choose automatically from the keys that are set"."""

    provider: str = ""   # anthropic | local | openai | gemini | offline
    model: str = ""      # empty = the default model for that provider and agent
    fallback: str = ""   # "anthropic", "anthropic:claude-haiku-5-5", "none"; empty = automatic
    timeout: float = 0   # seconds; 0 = default for the provider
    effort: str = ""     # Claude only: low | medium | high | xhigh | max


def _agents_from_env() -> dict[str, AgentConfig]:
    out = {}
    for agent in AGENTS:
        p = agent.upper()
        out[agent] = AgentConfig(
            provider=_env(f"{p}_PROVIDER").lower(),
            model=_env(f"{p}_MODEL"),
            fallback=_env(f"{p}_FALLBACK").lower(),
            timeout=float(_env(f"{p}_TIMEOUT", "0") or 0),
            effort=_env(f"{p}_EFFORT").lower(),
        )
    return out


@dataclass(frozen=True)
class Settings:
    app_env: str = field(default_factory=lambda: _env("APP_ENV", "development").lower())

    # ---- AI providers (all optional; see "Model AI" in README) ----
    # Claude API: Evaluator and Extractor by default.
    anthropic_api_key: str = field(default_factory=lambda: _env("ANTHROPIC_API_KEY"))
    anthropic_base_url: str = field(default_factory=lambda: _env("ANTHROPIC_BASE_URL", "https://api.anthropic.com"))
    anthropic_version: str = field(default_factory=lambda: _env("ANTHROPIC_VERSION", "2026-10-21"))
    # Local model on the team's laptop through an OpenAI-compatible server (Ollama: http://<tailscale-ip>:11434/v1).
    local_base_url: str = field(default_factory=lambda: _env("LOCAL_BASE_URL"))
    local_model: str = field(default_factory=lambda: _env("LOCAL_MODEL", "qwen3:8b"))
    local_api_key: str = field(default_factory=lambda: _env("LOCAL_API_KEY"))
    local_json_mode: str = field(default_factory=lambda: _env("LOCAL_JSON_MODE", "schema"))
    # Any other OpenAI-compatible API (OpenAI, DeepSeek, ...).
    openai_base_url: str = field(default_factory=lambda: _env("OPENAI_BASE_URL", "https://api.openai.com/v1"))
    openai_api_key: str = field(default_factory=lambda: _env("OPENAI_API_KEY"))
    openai_model: str = field(default_factory=lambda: _env("OPENAI_MODEL"))
    openai_json_mode: str = field(default_factory=lambda: _env("OPENAI_JSON_MODE", "schema"))
    # Gemini, kept as an option.
    gemini_api_key: str = field(default_factory=lambda: _env("GEMINI_API_KEY"))
    gemini_model: str = field(
        default_factory=lambda: _env("GEMINI_MODEL") or _env("GEMINI_MODEL_EVALUATOR", "gemini-3.8-flash")
    )
    agents: dict[str, AgentConfig] = field(default_factory=_agents_from_env)

    # ---- Storage ----
    # "memory" (lost on restart, for quick tests) or "firestore" (legacy cloud option).
    store: str = field(default_factory=lambda: _env("STORE", "memory"))
    gcp_project: str = field(default_factory=lambda: _env("GOOGLE_CLOUD_PROJECT"))
    firestore_database: str = field(default_factory=lambda: _env("FIRESTORE_DATABASE", "(default)"))

    allowed_origins: list[str] = field(
        default_factory=lambda: _list(os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"))
    )
    max_turns: int = field(default_factory=lambda: int(os.getenv("MAX_TURNS", "20")))

    @property
    def production(self) -> bool:
        return self.app_env == "production"

    def agent(self, name: str) -> AgentConfig:
        return self.agents.get(name, AgentConfig())


settings = Settings()
