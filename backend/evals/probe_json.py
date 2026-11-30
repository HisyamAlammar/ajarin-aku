"""Probe: which ANTHROPIC_JSON_MODE gives the Evaluator valid JSON through the configured Claude endpoint?

Some Anthropic-compatible proxies (Command Code Provider API among them) ignore `output_config.format`, so the
Evaluator's reply can come back fenced, wrapped in an extra key, or with verdicts in the wrong shape. This script
calls the real Evaluator (app/agents/evaluator.py) N times per json_mode and reports which mode passes validation.

Run from backend/ (env from .env: ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL, ANTHROPIC_VERSION, EVALUATOR_MODEL, ...):
    python -m evals.probe_json --modes schema,prompt,both --n 5
    python -m evals.probe_json --fake          # no network, no key: a simulated proxy that ignores the schema

Exit code: 0 when at least one mode passed N/N, 1 when none did, 2 when the probe could not run (no key, bad args).
Never prints the API key, request bodies or headers; only response bodies (truncated) are kept for failed trials.
"""
from __future__ import annotations

import argparse
import asyncio
import inspect
import json
import os
import random
import re
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path

import httpx

MODES = ("schema", "prompt", "both")
MAX_N = 10
ERR_CHARS, RAW_CHARS = 200, 400

# Student explanations taken from evals/cases.json: correct, misconception, keywords without explanation.
EXPLANATIONS = [
    ("benar", "Binary search hanya bisa dipakai kalau array sudah terurut, karena kita membuang separuh data "
              "berdasarkan urutannya. Ambil elemen di tengah. Kalau target lebih besar dari elemen tengah, buang "
              "separuh kiri; kalau lebih kecil, buang separuh kanan."),
    ("miskonsepsi", "Binary search nggak harus urut kok, bisa dipakai di array apa aja. Kompleksitasnya O(n)."),
    ("kata-kunci", "harus urut tengah bandingkan buang kosong log"),
]

_secrets: list[str] = []


def scrub(text: str, limit: int) -> str:
    """One line, secrets removed, cut to `limit` characters."""
    for s in _secrets:
        text = text.replace(s, "***")
    text = re.sub(r"""(?i)(["']?(?:x-api-key|authorization)["']?\s*[:=]\s*)(?:Bearer\s+)?("[^"]*"|'[^']*'|[^\s,}]+)""", r"\1***", text)
    text = text.replace("\r", "").replace("\n", "\\n")
    return text if len(text) <= limit else text[: limit - 3] + "..."


def safe_url(url: str) -> str:
    u = httpx.URL(url)
    port = f":{u.port}" if u.port else ""
    return f"{u.scheme}://{u.host}{port}{u.path}"


# ---------- transport that records responses (never request bodies or headers) ----------
class RecordingTransport(httpx.AsyncBaseTransport):
    """Sends through an inner client and keeps each response body. Of the request it keeps only flags:
    whether output_config.format was sent, whether the schema hint is in the prompt, and the message count."""

    def __init__(self, inner: httpx.AsyncClient, hint_marker: str) -> None:
        self._inner = inner
        self._marker = hint_marker
        self.log: list[dict] = []

    def _flags(self, request: httpx.Request) -> dict:
        try:
            raw = request.content.decode("utf-8", "replace")
            body = json.loads(raw)
            return {"format": "format" in (body.get("output_config") or {}), "hint": self._marker in raw,
                    "messages": len(body.get("messages") or [])}
        except Exception:
            return {"format": None, "hint": None, "messages": None}

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        entry = self._flags(request)
        t0 = time.perf_counter()
        try:
            # The inner client (trust_env) applies HTTPS_PROXY/NO_PROXY like the app's own client would;
            # passing a transport to the provider's client would otherwise skip the environment proxy.
            resp = await self._inner.send(request)
        except httpx.HTTPError as e:
            entry.update(status=None, body=f"({type(e).__name__})", secs=time.perf_counter() - t0)
            self.log.append(entry)
            raise
        entry.update(status=resp.status_code, body=resp.text, secs=time.perf_counter() - t0)
        self.log.append(entry)
        headers = [(k, v) for k, v in resp.headers.multi_items()
                   if k.lower() not in ("content-encoding", "content-length", "transfer-encoding")]
        return httpx.Response(resp.status_code, headers=headers, content=resp.content, request=request)


def reply_text(body: str) -> str:
    """The model's text from a Messages API response body; the raw body when it is not one."""
    try:
        data = json.loads(body)
        blocks = [b.get("text", "") for b in data.get("content", []) if b.get("type") == "text"]
        if blocks:
            return "".join(blocks)
    except Exception:
        pass
    return body


# ---------- simulated Command Code (--fake) ----------
def fake_proxy(topic: dict, hint_marker: str, seed: int):
    """A Messages endpoint that ignores output_config.format, like the proxy in production. The reply shape is
    random: plain JSON, JSON in a ```json fence, JSON wrapped in {"result": ...}, verdicts as a dict per concept,
    or an occasional 529. A schema hint in the prompt or a retry makes the right shape more likely."""
    rng = random.Random(seed)
    ids = [c["id"] for c in topic["concepts"]]
    shapes = ["benar", "fence", "result-wrap", "verdicts-dict", "http-529"]

    def valid() -> dict:
        return {"verdicts": [{"concept_id": cid, "verdict": rng.choice(["correct", "partial", "incorrect", "not_addressed"]),
                              "evidence_quote": "", "note": "Catatan contoh."} for cid in ids],
                "misconception": rng.choice(["corrected", "reinforced", "not_addressed"])}

    async def handler(request: httpx.Request) -> httpx.Response:
        raw = request.content.decode()
        body = json.loads(raw)
        retry = len(body["messages"]) > 1
        weights = [50, 15, 10, 20, 5] if retry else [45, 25, 10, 15, 5] if hint_marker in raw else [20, 20, 25, 30, 5]
        shape = rng.choices(shapes, weights)[0]
        await asyncio.sleep(rng.uniform(0.005, 0.03))
        if shape == "http-529":
            return httpx.Response(529, json={"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}})
        result = valid()
        if shape == "fence":
            text = "```json\n" + json.dumps(result, indent=1) + "\n```"
        elif shape == "result-wrap":
            text = json.dumps({"result": result})
        elif shape == "verdicts-dict":
            text = json.dumps({"verdicts": {v["concept_id"]: {k: x for k, x in v.items() if k != "concept_id"}
                                            for v in result["verdicts"]}, "misconception": result["misconception"]})
        else:
            text = json.dumps(result)
        return httpx.Response(200, json={
            "id": "msg_fake", "type": "message", "role": "assistant", "model": body["model"],
            "content": [{"type": "text", "text": text}], "stop_reason": "end_turn",
            "usage": {"input_tokens": len(raw) // 4, "output_tokens": len(text) // 4,
                      "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0},
        })

    return handler


# ---------- probe ----------
@dataclass
class Trial:
    case: str
    ok: bool
    secs: float
    requests: int
    error: str = ""
    replies: list[str] = field(default_factory=list)
    ids_complete: bool | None = None
    tokens_in: int = 0
    tokens_out: int = 0
    usd: float = 0.0
    flags: list[tuple] = field(default_factory=list)


@dataclass
class ModeResult:
    mode: str
    skipped: str = ""
    trials: list[Trial] = field(default_factory=list)

    @property
    def passed(self) -> int:
        return sum(t.ok for t in self.trials)

    @property
    def schema_failures(self) -> int:
        return sum(1 for t in self.trials if not t.ok and is_schema_error(t.error))

    @property
    def retries(self) -> int:
        return sum(max(0, t.requests - 1) for t in self.trials)

    @property
    def avg_secs(self) -> float:
        return sum(t.secs for t in self.trials) / len(self.trials) if self.trials else 0.0


def is_schema_error(err: str) -> bool:
    """The reply arrived but was not the EvaluationResult shape (as opposed to HTTP errors and timeouts)."""
    return "does not match" in err or "no JSON object" in err


class Capture:
    """Passes calls through and keeps the parsed reply before evaluator.clean() fills in missing concepts."""

    def __init__(self, inner) -> None:
        self.inner, self.label, self.last = inner, inner.label, None

    async def json(self, system, messages, schema):
        self.last = await self.inner.json(system, messages, schema)
        return self.last

    async def text(self, system, messages, *, temperature):
        return await self.inner.text(system, messages, temperature=temperature)


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Probe json_mode Evaluator lewat ANTHROPIC_BASE_URL")
    p.add_argument("--modes", default=",".join(MODES), help="daftar mode dipisah koma: schema,prompt,both")
    p.add_argument("--n", type=int, default=5, help=f"percobaan per mode (maks {MAX_N})")
    p.add_argument("--model", help="ganti model (default: EVALUATOR_MODEL atau default evaluator di registry)")
    p.add_argument("--fake", action="store_true", help="tanpa jaringan: proxy tiruan yang mengabaikan skema")
    p.add_argument("--seed", type=int, default=7, help="seed untuk --fake")
    return p.parse_args(argv)


def fail(msg: str) -> int:
    print(f"probe_json: {msg}", file=sys.stderr)
    return 2


def accepts_json_mode(cls) -> bool:
    params = inspect.signature(cls.__init__).parameters
    return "json_mode" in params or any(p.kind is inspect.Parameter.VAR_KEYWORD for p in params.values())


async def run(args: argparse.Namespace) -> int:
    modes = [m.strip().lower() for m in args.modes.split(",") if m.strip()]
    bad = [m for m in modes if m not in MODES]
    if not modes or bad:
        return fail(f"mode tidak dikenal: {', '.join(bad) or '(kosong)'}; pilih dari {', '.join(MODES)}")
    modes = list(dict.fromkeys(modes))
    if args.n < 1:
        return fail("--n minimal 1")
    n = min(args.n, MAX_N)
    if args.n > MAX_N:
        print(f"--n {args.n} dibatasi menjadi {MAX_N}")

    if args.fake:
        os.environ["REDIS_URL"] = ""  # the simulated calls must not touch the shared daily AI budget
    from app.agents.evaluator import evaluate
    from app.config import settings
    from app.llm import LLMError, collect_usage
    from app.llm import anthropic as anthropic_mod
    from app.llm import registry
    from app.llm.base import schema_hint
    from app.models import EvaluationResult
    from app.orchestrator import new_state
    from app.topics import get_topic

    if args.fake:
        api_key, base_url = "fake-key-not-used", "https://commandcode.fake.invalid/provider"
    else:
        api_key, base_url = settings.anthropic_api_key, settings.anthropic_base_url
        if not api_key:
            return fail("ANTHROPIC_API_KEY kosong. Jalankan dengan env .env server, atau pakai --fake untuk uji tanpa jaringan.")
    if len(api_key) >= 4:
        _secrets.append(api_key)

    cfg = settings.agent("evaluator")
    default_model = getattr(registry, "DEFAULT_ANTHROPIC_MODEL", {}).get("evaluator", "claude-sonnet-5-5")
    env_model = cfg.model if cfg.provider in ("", "anthropic") else ""
    if cfg.model and not env_model and not args.model:
        print(f"Catatan: EVALUATOR_PROVIDER={cfg.provider}, jadi EVALUATOR_MODEL diabaikan; probe memakai {default_model}.")
    model = args.model or env_model or default_model
    effort = cfg.effort or getattr(registry, "DEFAULT_EFFORT", {}).get("evaluator", "medium")
    try:
        timeout = registry._timeout("evaluator", "anthropic", settings)
    except Exception:
        timeout = cfg.timeout or getattr(registry, "DEFAULT_TIMEOUT", {}).get("anthropic", 45.0)

    with open(Path(__file__).parent / "cases.json", encoding="utf-8") as f:
        topic_id = next((c["topic"] for c in json.load(f) if c.get("topic")), "binary-search")
    topic = get_topic(topic_id)
    ids = [c["id"] for c in topic["concepts"]]
    hint_marker = schema_hint(EvaluationResult)[:60]

    Provider = anthropic_mod.AnthropicProvider
    has_json_mode = accepts_json_mode(Provider)
    if args.fake:
        inner = httpx.AsyncClient(transport=httpx.MockTransport(fake_proxy(topic, hint_marker, args.seed)))
    else:
        inner = httpx.AsyncClient()
    rec = RecordingTransport(inner, hint_marker)

    print(f"endpoint   {safe_url(base_url)}{'  (TIRUAN --fake)' if args.fake else ''}")
    print(f"model      {model}  effort={effort or '-'}  version={settings.anthropic_version}  timeout={timeout:.0f}s")
    print(f"topik      {topic_id} ({len(ids)} konsep)  N={n} per mode  mode={','.join(modes)}")
    print(f"json_mode  {'didukung AnthropicProvider' if has_json_mode else 'BELUM didukung AnthropicProvider'}")
    if not has_json_mode:
        print("           Konstruktor AnthropicProvider belum punya parameter json_mode (patch ANTHROPIC_JSON_MODE belum"
              " ada di kode ini).\n           Mode schema diuji dengan perilaku sekarang; mode prompt/both dilewati.")
    print()

    results: list[ModeResult] = []
    hard_timeout = timeout * 2 + 15  # one retry at most
    try:
        for mode in modes:
            res = ModeResult(mode)
            results.append(res)
            kwargs = dict(model=model, api_key=api_key, base_url=base_url, version=settings.anthropic_version,
                          effort=effort, timeout=timeout, transport=rec)
            if has_json_mode:
                kwargs["json_mode"] = mode
            elif mode != "schema":
                res.skipped = "konstruktor belum menerima json_mode"
                print(f"[{mode}] DILEWATI: {res.skipped}")
                continue
            try:
                provider = Capture(Provider(**kwargs))
            except Exception as e:
                res.skipped = scrub(f"konstruktor menolak json_mode={mode!r}: {type(e).__name__}: {e}", ERR_CHARS)
                print(f"[{mode}] DILEWATI: {res.skipped}")
                continue
            for i in range(n):
                case, text = EXPLANATIONS[i % len(EXPLANATIONS)]
                state = new_state(topic, 4)
                provider.last = None
                start = len(rec.log)
                error, t0 = "", time.perf_counter()
                with collect_usage() as rows:
                    try:
                        await asyncio.wait_for(evaluate(provider, topic, state, text), hard_timeout)
                    except asyncio.TimeoutError:
                        error = f"timeout setelah {hard_timeout:.0f} dtk"
                    except LLMError as e:
                        error = str(e) or type(e).__name__
                    except Exception as e:  # anything else is still a failed trial, not a crashed probe
                        error = f"{type(e).__name__}: {e}"
                secs = time.perf_counter() - t0
                calls = rec.log[start:]
                trial = Trial(
                    case=case, ok=not error, secs=secs, requests=len(calls), error=scrub(error, ERR_CHARS),
                    tokens_in=sum(r["input"] + r["cache_read"] + r["cache_write"] for r in rows),
                    tokens_out=sum(r["output"] for r in rows), usd=sum(r["usd"] for r in rows),
                    flags=[(c["format"], c["hint"]) for c in calls],
                )
                if provider.last is not None:
                    got = {v.concept_id for v in provider.last.verdicts}
                    trial.ids_complete = set(ids) <= got
                if error:
                    trial.replies = [scrub((f"HTTP {c['status']}: " if c["status"] else "tanpa respons: ")
                                           + reply_text(c["body"]), RAW_CHARS) for c in calls]
                res.trials.append(trial)
                status = "LULUS" if trial.ok else "GAGAL"
                ids_note = "" if trial.ids_complete in (None, True) else "  id rubrik TIDAK lengkap"
                print(f"[{mode} {i + 1}/{n}] {case:<11} {status}  {secs:6.2f} dtk  permintaan={len(calls)}  "
                      f"token={trial.tokens_in}/{trial.tokens_out}  ${trial.usd:.4f}{ids_note}")
                if error:
                    print(f"      galat: {trial.error}")
                    for k, r in enumerate(trial.replies, 1):
                        print(f"      balasan #{k}: {r}")
    finally:
        await inner.aclose()
        await _drain_budget()

    return report(results, n, has_json_mode)


async def _drain_budget() -> None:
    """Let pending budget writes to Redis finish (they are real spend), then close the Redis client."""
    try:
        from app import budget, ratelimit

        if budget._tasks:
            await asyncio.wait(list(budget._tasks), timeout=5)
        await ratelimit.close()
    except Exception:
        pass


def short_error(err: str) -> str:
    err = re.sub(r"^anthropic:[^:]+: ", "", err)
    return err if len(err) <= 70 else err[:67] + "..."


def expected_flags(mode: str) -> tuple[bool, bool]:
    return {"schema": (True, False), "prompt": (False, True), "both": (True, True)}[mode]


def report(results: list[ModeResult], n: int, has_json_mode: bool) -> int:
    print()
    header = f"{'mode':<7} | {'lulus/N':<7} | {'gagal skema/lain':<16} | {'ulang':<5} | {'rata latensi':<12} | {'token in/out':<15} | {'biaya USD':<9} | contoh galat"
    print(header)
    print("-" * len(header))
    for r in results:
        if r.skipped:
            print(f"{r.mode:<7} | {'-':<7} | {'-':<16} | {'-':<5} | {'-':<12} | {'-':<15} | {'-':<9} | dilewati: {r.skipped}")
            continue
        tin, tout = sum(t.tokens_in for t in r.trials), sum(t.tokens_out for t in r.trials)
        usd = sum(t.usd for t in r.trials)
        err = next((short_error(t.error) for t in r.trials if t.error), "-")
        other = len(r.trials) - r.passed - r.schema_failures
        print(f"{r.mode:<7} | {f'{r.passed}/{n}':<7} | {f'{r.schema_failures}/{other}':<16} | {r.retries:<5} | "
              f"{f'{r.avg_secs:.2f} dtk':<12} | "
              f"{f'{tin}/{tout}':<15} | {usd:<9.4f} | {err}")
    print("(gagal lain = HTTP/jaringan/timeout; ulang = permintaan tambahan setelah balasan pertama;"
          " token in = input + cache baca + cache tulis)")

    for r in results:
        if r.skipped or not r.trials:
            continue
        incomplete = sum(1 for t in r.trials if t.ok and t.ids_complete is False)
        if incomplete:
            print(f"Peringatan {r.mode}: {incomplete} percobaan lulus validasi tetapi tidak memuat semua concept_id rubrik "
                  f"(evaluator.clean mengisinya not_addressed).")
        if has_json_mode:
            want = expected_flags(r.mode)
            seen = {f for t in r.trials for f in t.flags[:1] if None not in f}
            if seen and seen != {want}:
                got = ", ".join(f"format={a} petunjuk={b}" for a, b in sorted(seen))
                print(f"Peringatan {r.mode}: permintaan pertama tidak sesuai mode (harusnya format={want[0]} "
                      f"petunjuk={want[1]}; terlihat {got}).")

    ran = [r for r in results if not r.skipped and r.trials]
    skipped = [r.mode for r in results if r.skipped]
    print()
    if not ran:
        print("Rekomendasi: tidak ada mode yang bisa diuji.")
        return 1
    # On a tie, prefer the mode that does not depend on the gateway honouring the schema field (both > prompt > schema);
    # latency differs by a fraction of a second, a gateway that drops the field breaks every session.
    robust = {"both": 0, "prompt": 1, "schema": 2}
    ranked = sorted(ran, key=lambda r: (-r.passed, robust.get(r.mode, 3), r.avg_secs))
    best = ranked[0]
    note = f" Mode {', '.join(skipped)} belum diuji; jalankan ulang setelah patch json_mode diterapkan." if skipped else ""
    noisy = [r.mode for r in ran if len(r.trials) - r.passed - r.schema_failures]
    if noisy:
        note += (f" Ada gagal non-skema (HTTP/jaringan/timeout) di mode {', '.join(noisy)}: itu bukan soal bentuk JSON;"
                 " ulangi bila selisihnya kecil.")
    if best.passed == n:
        others = [r.mode for r in ranked[1:] if r.passed == n]
        tie = f" (juga {n}/{n}: {', '.join(others)}; dipilih yang paling tahan terhadap gateway)" if others else ""
        print(f"Rekomendasi: ANTHROPIC_JSON_MODE={best.mode}  lulus {n}/{n}, rata {best.avg_secs:.2f} dtk{tie}.{note}")
        return 0
    print(f"Rekomendasi: tidak ada mode yang lulus {n}/{n}. Terbaik {best.mode} ({best.passed}/{n}, rata "
          f"{best.avg_secs:.2f} dtk); belum aman untuk produksi.{note}")
    return 1


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(line_buffering=True)  # progress lines show up live in `docker compose run` logs
    return asyncio.run(run(args))


if __name__ == "__main__":
    sys.exit(main())
