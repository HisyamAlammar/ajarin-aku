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
    """An empty value (KEY= in .env) counts as unset, so the default applies."""
    return os.getenv(name, "").strip() or default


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
    # schema = structured-output field only (api.anthropic.com); prompt or both for gateways that ignore that field.
    anthropic_json_mode: str = field(default_factory=lambda: _env("ANTHROPIC_JSON_MODE", "schema").lower())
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
    # PostgreSQL on the VPS: postgresql://user:password@host:5432/dbname
    database_url: str = field(default_factory=lambda: _env("DATABASE_URL"))
    # "postgres" when DATABASE_URL is set, otherwise "memory" (lost on restart). "firestore" = old Google Cloud setup.
    store: str = field(default_factory=lambda: _env("STORE") or ("postgres" if _env("DATABASE_URL") else "memory"))
    gcp_project: str = field(default_factory=lambda: _env("GOOGLE_CLOUD_PROJECT"))
    firestore_database: str = field(default_factory=lambda: _env("FIRESTORE_DATABASE", "(default)"))

    # ---- Original PDFs in Cloudflare R2 (optional). Empty = only the extracted text is kept. ----
    r2_account_id: str = field(default_factory=lambda: _env("R2_ACCOUNT_ID"))
    r2_bucket: str = field(default_factory=lambda: _env("R2_BUCKET"))
    r2_access_key_id: str = field(default_factory=lambda: _env("R2_ACCESS_KEY_ID"))
    r2_secret_access_key: str = field(default_factory=lambda: _env("R2_SECRET_ACCESS_KEY"))
    # Another S3-compatible endpoint instead of R2 (e.g. MinIO in development); empty = R2 from the account id.
    r2_endpoint: str = field(default_factory=lambda: _env("R2_ENDPOINT"))

    # ---- Redis: rate limits now, job queue for PDF extraction later. Empty = no rate limit. ----
    redis_url: str = field(default_factory=lambda: _env("REDIS_URL"))
    rate_turns_per_minute: int = field(default_factory=lambda: int(_env("RATE_TURNS_PER_MINUTE", "20") or 0))
    rate_sessions_per_hour: int = field(default_factory=lambda: int(_env("RATE_SESSIONS_PER_HOUR", "30") or 0))
    rate_uploads_per_hour: int = field(default_factory=lambda: int(_env("RATE_UPLOADS_PER_HOUR", "20") or 0))
    rate_edits_per_hour: int = field(default_factory=lambda: int(_env("RATE_EDITS_PER_HOUR", "120") or 0))
    # The per-IP ceiling is this many times the per-browser limit: a class on campus Wi-Fi shares one address.
    rate_ip_factor: int = field(default_factory=lambda: max(1, int(_env("RATE_IP_FACTOR", "6") or 1)))

    # ---- Cloudflare Turnstile (anti-bot) on expensive actions. Empty secret = off (development). ----
    turnstile_site_key: str = field(default_factory=lambda: _env("TURNSTILE_SITE_KEY"))
    turnstile_secret: str = field(default_factory=lambda: _env("TURNSTILE_SECRET_KEY"))
    # Hostnames the widget may run on, e.g. app.ajarinaku.id. Empty = not checked (Cloudflare test keys
    # always answer example.com).
    turnstile_hostnames: list[str] = field(default_factory=lambda: _list(_env("TURNSTILE_HOSTNAMES")))
    # Production refuses to start without Turnstile unless this is set to 1 (e.g. until the Cloudflare keys exist).
    turnstile_optional: bool = field(default_factory=lambda: _env("TURNSTILE_OPTIONAL") == "1")

    allowed_origins: list[str] = field(
        default_factory=lambda: _list(_env("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"))
    )
    max_turns: int = field(default_factory=lambda: int(_env("MAX_TURNS", "20")))
    # Daily AI spend in USD (WIB day). When reached, paid models switch off until midnight and the app runs in
    # offline mode. 0 = no limit. See budget.py.
    ai_daily_budget_usd: float = field(default_factory=lambda: float(_env("AI_DAILY_BUDGET_USD", "0") or 0))
    # Price per million tokens (input, output) for paid models without a built-in price (Gemini, OpenAI, DeepSeek)
    ai_price_other: tuple[float, float] = field(default_factory=lambda: tuple(
        float(x) for x in (_env("AI_PRICE_OTHER", "2,10") or "2,10").split(",")[:2]))
    # "Bobo lupa": days after mastering a chapter (then after each successful reminder) until Bobo forgets.
    # Small values (for example 0.002 = about 3 minutes) are handy for a demo.
    review_days: tuple[float, ...] = field(default_factory=lambda: tuple(
        float(x) for x in _env("REVIEW_DAYS", "2,7,21,60").split(",") if x.strip()))
    review_retry_days: float = field(default_factory=lambda: float(_env("REVIEW_RETRY_DAYS", "1")))

    @property
    def production(self) -> bool:
        return self.app_env == "production"

    def agent(self, name: str) -> AgentConfig:
        return self.agents.get(name, AgentConfig())

    def production_problems(self) -> list[str]:
        """What is missing for APP_ENV=production. Checked at startup; the app refuses to start if anything is listed."""
        problems = []
        if self.store != "postgres" or not self.database_url:
            problems.append("DATABASE_URL is empty (production keeps data in PostgreSQL)")
        if not self.redis_url:
            problems.append("REDIS_URL is empty (needed for rate limits)")
        if not (self.anthropic_api_key or self.gemini_api_key or (self.openai_api_key and self.openai_model)):
            problems.append("no AI key is set (ANTHROPIC_API_KEY, GEMINI_API_KEY or OPENAI_API_KEY + OPENAI_MODEL)")
        if not self.turnstile_secret and not self.turnstile_optional:
            problems.append("TURNSTILE_SECRET_KEY is empty: bots could start sessions and uploads with only the rate "
                            "limits in the way (set the keys, see deploy/CLOUDFLARE.md; TURNSTILE_OPTIONAL=1 accepts the risk)")
        if self.turnstile_secret and not self.turnstile_hostnames:
            problems.append("TURNSTILE_HOSTNAMES is empty: set the hostname of the web app, so tokens made on other "
                            "sites are refused")
        if any("localhost" in o or "127.0.0.1" in o for o in self.allowed_origins):
            problems.append("ALLOWED_ORIGINS still lists localhost: set it to the web app's origin, "
                            "e.g. https://app.example.id")
        if self.turnstile_secret.startswith(("1x0000", "2x0000", "3x0000")):
            problems.append("TURNSTILE_SECRET_KEY is a Cloudflare test key, which lets every bot through")
        if bool(self.turnstile_secret) != bool(self.turnstile_site_key):
            problems.append("set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY, or neither")
        r2 = (self.r2_bucket, self.r2_access_key_id, self.r2_secret_access_key, self.r2_account_id or self.r2_endpoint)
        if any(r2) and not all(r2):
            problems.append("R2 is half configured: set R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID and "
                            "R2_SECRET_ACCESS_KEY, or none of them")
        return problems


settings = Settings()
