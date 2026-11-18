"""Provider layer tests. HTTP is replaced by httpx.MockTransport, so nothing leaves the machine and no key is needed."""
import asyncio
import json

import httpx
import pytest

from app.config import AgentConfig, Settings
from app.llm import ConfigError, LLMError, Message, SystemPart, WithFallback, collect_usage
from app.llm.anthropic import AnthropicProvider
from app.llm.base import normalize_turns, strict_schema
from app.llm.openai_compat import OpenAICompatProvider
from app.llm.registry import build_agent
from app.models import EvaluationResult

pytestmark = pytest.mark.anyio

VALID = {
    "verdicts": [{"concept_id": "mid", "verdict": "correct", "evidence_quote": "tengah", "note": "ok"}],
    "misconception": "not_addressed",
}
SYSTEM = [SystemPart("You are the evaluator."), SystemPart("REFERENCE MATERIAL: ...", cache=True)]
MESSAGES = [Message("user", "STUDENT'S LATEST MESSAGE: mulai dari tengah")]


@pytest.fixture
def anyio_backend():
    return "asyncio"


def settings(**kw) -> Settings:
    base = dict(app_env="development", anthropic_api_key="", local_base_url="", openai_api_key="", openai_model="",
                gemini_api_key="", agents={a: AgentConfig() for a in ("bobo", "evaluator", "extractor")})
    base.update(kw)
    return Settings(**base)


def recorder(responses):
    """A transport that records requests and answers with the given JSON bodies in order."""
    seen = []
    queue = list(responses)

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=queue.pop(0))

    return httpx.MockTransport(handler), seen


# ---------- schema ----------
def test_strict_schema_is_self_contained_and_closed():
    schema = strict_schema(EvaluationResult)
    text = json.dumps(schema)
    assert "$ref" not in text and "$defs" not in text and '"title"' not in text
    assert schema["additionalProperties"] is False and schema["required"] == ["verdicts", "misconception"]
    item = schema["properties"]["verdicts"]["items"]
    assert item["additionalProperties"] is False
    assert set(item["required"]) == {"concept_id", "verdict", "evidence_quote", "note"}
    assert item["properties"]["verdict"]["enum"] == ["correct", "partial", "incorrect", "not_addressed"]


def test_normalize_turns_starts_with_user_and_merges_repeats():
    out = normalize_turns([Message("assistant", "Halo!"), Message("user", "a"), Message("user", "b")])
    assert [m.role for m in out] == ["user", "assistant", "user"]
    assert out[-1].text == "a\n\nb"


# ---------- Claude ----------
async def test_anthropic_json_request_and_reply():
    transport, seen = recorder([{
        "content": [{"type": "thinking", "thinking": "..."}, {"type": "text", "text": json.dumps(VALID)}],
        "stop_reason": "end_turn",
        "usage": {"input_tokens": 50, "output_tokens": 80, "cache_read_input_tokens": 900, "cache_creation_input_tokens": 0},
    }])
    p = AnthropicProvider(model="claude-sonnet-5-5", api_key="k", base_url="https://api.anthropic.com",
                          version="2026-10-21", effort="medium", timeout=5, transport=transport)
    with collect_usage() as usage:
        result = await p.json(SYSTEM, MESSAGES, EvaluationResult)
    assert result.verdicts[0].concept_id == "mid"
    req = seen[0]
    assert str(req.url) == "https://api.anthropic.com/v1/messages"
    assert req.headers["x-api-key"] == "k" and req.headers["anthropic-version"] == "2026-10-21"
    body = json.loads(req.content)
    assert body["model"] == "claude-sonnet-5-5"
    assert "cache_control" not in body["system"][0]
    assert body["system"][1]["cache_control"] == {"type": "ephemeral"}
    assert body["output_config"]["effort"] == "medium"
    assert body["output_config"]["format"]["type"] == "json_schema"
    assert body["output_config"]["format"]["schema"]["additionalProperties"] is False
    assert "temperature" not in body
    # 50 x $2 + 80 x $10 + 900 cached x $0.10 per million tokens
    assert usage == [{"provider": "anthropic:claude-sonnet-5-5", "input": 50, "output": 80, "cache_read": 900, "cache_write": 0,
                      "usd": 0.00099}]


async def test_anthropic_refusal_and_http_errors_raise():
    transport, _ = recorder([{"content": [], "stop_reason": "refusal", "usage": {}}])
    p = AnthropicProvider(model="m", api_key="k", base_url="https://x", version="v", effort="", timeout=5, transport=transport)
    with pytest.raises(LLMError, match="refusal"):
        await p.text(SYSTEM, MESSAGES, temperature=0.5)

    def fail(request):
        return httpx.Response(529, text="overloaded")

    p = AnthropicProvider(model="m", api_key="k", base_url="https://x", version="v", effort="", timeout=5,
                          transport=httpx.MockTransport(fail))
    with pytest.raises(LLMError, match="529"):
        await p.text(SYSTEM, MESSAGES, temperature=0.5)


# ---------- OpenAI-compatible (Ollama on the laptop, DeepSeek, OpenAI) ----------
def chat(content):
    return {"choices": [{"message": {"content": content}}], "usage": {"prompt_tokens": 10, "completion_tokens": 5}}


async def test_local_model_text_strips_thinking():
    transport, seen = recorder([chat("<think>hmm</think>\nOke, terus gimana?")])
    p = OpenAICompatProvider(kind="local", model="qwen3:8b", base_url="http://100.64.0.2:11434/v1", api_key="",
                             json_mode="schema", timeout=5, transport=transport)
    assert await p.text(SYSTEM, [Message("assistant", "Halo"), Message("user", "x")], temperature=0.8) == "Oke, terus gimana?"
    body = json.loads(seen[0].content)
    assert str(seen[0].url) == "http://100.64.0.2:11434/v1/chat/completions"
    assert "authorization" not in seen[0].headers
    assert [m["role"] for m in body["messages"]] == ["system", "user", "assistant", "user"]
    assert body["temperature"] == 0.8


async def test_json_schema_mode_retries_once_on_invalid_reply():
    transport, seen = recorder([chat("{\"verdicts\": \"oops\"}"), chat("```json\n" + json.dumps(VALID) + "\n```")])
    p = OpenAICompatProvider(kind="local", model="qwen3:8b", base_url="http://h/v1", api_key="", json_mode="schema",
                             timeout=5, transport=transport)
    result = await p.json(SYSTEM, MESSAGES, EvaluationResult)
    assert result.misconception == "not_addressed" and len(seen) == 2
    first = json.loads(seen[0].content)
    assert first["response_format"]["type"] == "json_schema"
    assert first["response_format"]["json_schema"]["strict"] is True
    assert json.loads(seen[1].content)["messages"][-1]["role"] == "user"


async def test_json_object_mode_puts_schema_in_prompt():
    transport, seen = recorder([chat(json.dumps(VALID))])
    p = OpenAICompatProvider(kind="openai", model="deepseek-chat", base_url="https://api.deepseek.com", api_key="sk",
                             json_mode="object", timeout=5, transport=transport)
    await p.json(SYSTEM, MESSAGES, EvaluationResult)
    body = json.loads(seen[0].content)
    assert body["response_format"] == {"type": "json_object"}
    assert "JSON schema" in body["messages"][0]["content"]
    assert seen[0].headers["authorization"] == "Bearer sk"


# ---------- fallback ----------
class Stub:
    def __init__(self, label, reply=None, error=None, delay=0.0):
        self.label, self.reply, self.error, self.delay, self.calls = label, reply, error, delay, 0

    async def text(self, system, messages, *, temperature):
        self.calls += 1
        await asyncio.sleep(self.delay)
        if self.error:
            raise self.error
        return self.reply


async def test_fallback_on_error_and_on_timeout():
    backup = Stub("backup", reply="dari Claude")
    assert await WithFallback(Stub("laptop", error=LLMError("off")), backup, 1).text([], [], temperature=0) == "dari Claude"
    slow = Stub("laptop", reply="telat", delay=0.5)
    assert await WithFallback(slow, backup, 0.05).text([], [], temperature=0) == "dari Claude"
    assert backup.calls == 2


async def test_no_fallback_needed_when_primary_answers():
    backup = Stub("backup", reply="x")
    assert await WithFallback(Stub("laptop", reply="dari laptop"), backup, 1).text([], [], temperature=0) == "dari laptop"
    assert backup.calls == 0


# ---------- automatic choice ----------
def test_no_keys_means_offline():
    assert all(build_agent(a, settings()) is None for a in ("bobo", "evaluator", "extractor"))


def test_claude_key_alone_serves_every_agent_with_sensible_models():
    s = settings(anthropic_api_key="k")
    assert build_agent("evaluator", s).label == "anthropic:claude-sonnet-5-5"
    assert build_agent("bobo", s).label == "anthropic:claude-haiku-5-5"


def test_laptop_serves_bobo_with_claude_as_fallback():
    s = settings(anthropic_api_key="k", local_base_url="http://100.64.0.2:11434/v1", local_model="gemma3:4b")
    bobo = build_agent("bobo", s)
    assert isinstance(bobo, WithFallback)
    assert bobo.primary.label == "local:gemma3:4b" and bobo.fallback.label == "anthropic:claude-haiku-5-5"
    assert build_agent("evaluator", s).label == "anthropic:claude-sonnet-5-5"  # the laptop only serves Bobo


def test_explicit_choice_and_fallback_spec():
    s = settings(anthropic_api_key="k", gemini_api_key="g",
                 agents={"bobo": AgentConfig(provider="gemini", fallback="anthropic:claude-haiku-5-5"),
                         "evaluator": AgentConfig(provider="anthropic", model="claude-opus-5-5", effort="high"),
                         "extractor": AgentConfig()})
    bobo = build_agent("bobo", s)
    assert bobo.primary.label.startswith("gemini:") and bobo.fallback.label == "anthropic:claude-haiku-5-5"
    assert build_agent("evaluator", s).label == "anthropic:claude-opus-5-5"


def test_missing_key_is_offline_in_development_but_an_error_in_production():
    agents = {"bobo": AgentConfig(), "evaluator": AgentConfig(provider="anthropic"), "extractor": AgentConfig()}
    assert build_agent("evaluator", settings(agents=agents)) is None
    with pytest.raises(ConfigError, match="ANTHROPIC_API_KEY"):
        build_agent("evaluator", settings(agents=agents, app_env="production"))
