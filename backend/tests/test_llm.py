"""Provider layer tests. HTTP is replaced by httpx.MockTransport, so nothing leaves the machine and no key is needed."""
import asyncio
import json

import httpx
import pytest
from pydantic import BaseModel

from app.config import AgentConfig, Settings
from app.llm import ConfigError, LLMError, Message, SystemPart, WithFallback, collect_usage
from app.llm.anthropic import AnthropicProvider
from app.llm.base import normalize_turns, parse_json, strict_schema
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


def claude(text, out=20):
    return {"content": [{"type": "text", "text": text}], "stop_reason": "end_turn",
            "usage": {"input_tokens": 10, "output_tokens": out}}


def gateway(transport, mode):
    return AnthropicProvider(model="claude-sonnet-5-5", api_key="k", base_url="https://api.commandcode.ai/provider",
                             version="v", effort="medium", timeout=5, json_mode=mode, transport=transport)


async def test_anthropic_schema_mode_sends_no_prompt_hint():
    transport, seen = recorder([claude(json.dumps(VALID))])
    await gateway(transport, "schema").json(SYSTEM, MESSAGES, EvaluationResult)
    body = json.loads(seen[0].content)
    assert len(body["system"]) == 2 and "format" in body["output_config"]


async def test_anthropic_prompt_mode_puts_schema_after_cached_parts():
    transport, seen = recorder([claude(json.dumps(VALID))])
    result = await gateway(transport, "prompt").json(SYSTEM, MESSAGES, EvaluationResult)
    assert result.verdicts[0].verdict == "correct"
    body = json.loads(seen[0].content)
    assert str(seen[0].url) == "https://api.commandcode.ai/provider/v1/messages"
    assert body["output_config"] == {"effort": "medium"}
    assert body["system"][1]["cache_control"] == {"type": "ephemeral"}
    assert "JSON schema" in body["system"][2]["text"] and "cache_control" not in body["system"][2]


async def test_anthropic_both_mode_sends_field_and_hint():
    transport, seen = recorder([claude(json.dumps(VALID))])
    await gateway(transport, "both").json(SYSTEM, MESSAGES, EvaluationResult)
    body = json.loads(seen[0].content)
    assert body["output_config"]["format"]["type"] == "json_schema" and "JSON schema" in body["system"][-1]["text"]


async def test_anthropic_json_retries_once_with_the_validation_error():
    wrong = {"verdicts": {"mid": "correct"}, "misconception": "not_addressed"}
    transport, seen = recorder([claude("Berikut hasilnya:\n```json\n" + json.dumps(wrong) + "\n```"),
                                claude("```json\n" + json.dumps(VALID) + "\n```")])
    with collect_usage() as usage:
        result = await gateway(transport, "both").json(SYSTEM, MESSAGES, EvaluationResult)
    assert result.verdicts[0].concept_id == "mid" and len(seen) == 2
    retry = json.loads(seen[1].content)
    assert [m["role"] for m in retry["messages"]][-3:] == ["user", "assistant", "user"]
    assert "did not match" in retry["messages"][-1]["content"]
    assert retry["output_config"]["format"]["type"] == "json_schema"
    assert len(usage) == 2  # both calls are counted against the daily budget


async def test_anthropic_json_gives_up_after_one_retry():
    transport, seen = recorder([claude("{\"verdicts\": 1}"), claude("bukan JSON")])
    with pytest.raises(LLMError):
        await gateway(transport, "prompt").json(SYSTEM, MESSAGES, EvaluationResult)
    assert len(seen) == 2


async def test_json_wrapped_in_one_outer_key_is_accepted_without_retry():
    transport, seen = recorder([claude(json.dumps({"result": VALID}))])
    result = await gateway(transport, "prompt").json(SYSTEM, MESSAGES, EvaluationResult)
    assert result.misconception == "not_addressed" and len(seen) == 1


async def test_verdicts_keyed_by_concept_id_are_turned_into_a_list():
    keyed = {"verdicts": {"mid": {"verdict": "partial", "evidence_quote": "", "note": "kurang"}},
             "misconception": "not_addressed"}
    transport, seen = recorder([claude(json.dumps(keyed))])
    result = await gateway(transport, "prompt").json(SYSTEM, MESSAGES, EvaluationResult)
    assert result.verdicts[0].concept_id == "mid" and result.verdicts[0].verdict == "partial" and len(seen) == 1
    with pytest.raises(Exception):
        EvaluationResult.model_validate({"verdicts": {"mid": {"verdict": "benar", "evidence_quote": "", "note": ""}},
                                         "misconception": "not_addressed"})


@pytest.mark.parametrize("verdicts", [
    {},  # nothing graded: must not pass as "every concept not_addressed"
    {"mid": {"concept_id": "sorted", "verdict": "correct", "evidence_quote": "", "note": ""}},  # key and id disagree
])
def test_ambiguous_keyed_verdicts_are_rejected(verdicts):
    with pytest.raises(LLMError):
        parse_json(json.dumps({"verdicts": verdicts, "misconception": "not_addressed"}), EvaluationResult)
    same = {"mid": {"concept_id": "mid", "verdict": "correct", "evidence_quote": "", "note": ""}}
    assert parse_json(json.dumps({"verdicts": same, "misconception": "not_addressed"}), EvaluationResult).verdicts[0].verdict == "correct"


async def test_evaluator_refuses_verdicts_with_no_rubric_concept_id():
    from app.agents import evaluator
    from app.orchestrator import new_state
    from app.topics import get_topic

    topic = get_topic("binary-search")
    state = new_state(topic, 4)
    by_label = {"verdicts": {c["label"]: {"verdict": "correct", "evidence_quote": "", "note": ""} for c in topic["concepts"]},
                "misconception": "not_addressed"}
    transport, _ = recorder([claude(json.dumps(by_label))])
    with pytest.raises(LLMError, match="no rubric concept id"):
        await evaluator.evaluate(gateway(transport, "prompt"), topic, state, "Data harus terurut.")
    # Off-topic messages may legitimately come back with no verdicts at all: every concept is then not_addressed.
    transport, _ = recorder([claude(json.dumps({"verdicts": [], "misconception": "not_addressed"}))])
    result = await evaluator.evaluate(gateway(transport, "prompt"), topic, state, "Halo, apa kabar?")
    assert {v.verdict for v in result.verdicts} == {"not_addressed"}


def test_anthropic_json_mode_comes_from_settings_and_is_checked():
    agents = {"bobo": AgentConfig(), "evaluator": AgentConfig(provider="anthropic"), "extractor": AgentConfig()}
    p = build_agent("evaluator", settings(anthropic_api_key="k", anthropic_json_mode="both", agents=agents))
    assert p._json_mode == "both"
    assert build_agent("evaluator", settings(anthropic_api_key="k", agents=agents))._json_mode == "schema"
    with pytest.raises(ConfigError, match="ANTHROPIC_JSON_MODE"):
        build_agent("evaluator", settings(anthropic_api_key="k", anthropic_json_mode="tool", agents=agents,
                                          app_env="production"))


def test_invalid_json_mode_outside_production_logs_the_reason(caplog):
    agents = {"bobo": AgentConfig(), "evaluator": AgentConfig(provider="anthropic"), "extractor": AgentConfig()}
    assert build_agent("evaluator", settings(anthropic_api_key="k", anthropic_json_mode="promt", agents=agents)) is None
    assert "ANTHROPIC_JSON_MODE" in caplog.text and "promt" in caplog.text


def test_one_key_wrapper_must_not_be_a_field_of_the_schema():
    class Scores(BaseModel):  # every field has a default, so any dict would validate
        score: int = 0
        tags: list[str] = []

    with pytest.raises(LLMError):
        parse_json('{"score": {"value": 9, "reason": "bagus"}}', Scores)
    assert parse_json(json.dumps({"result": VALID}), EvaluationResult).verdicts[0].concept_id == "mid"


async def test_anthropic_retry_feedback_names_the_problems_without_repeating_the_reply():
    wrong = {"judul": "Bab 1", "konsep": [{"label": "x" * 500}] * 6}
    transport, seen = recorder([claude(json.dumps(wrong)), claude(json.dumps(VALID))])
    await gateway(transport, "prompt").json(SYSTEM, MESSAGES, EvaluationResult)
    feedback = json.loads(seen[1].content)["messages"][-1]["content"]
    assert "verdicts: Field required" in feedback and "misconception: Field required" in feedback
    assert "x" * 50 not in feedback and len(feedback) < 600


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
