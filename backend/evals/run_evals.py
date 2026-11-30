"""Scripted conversations that check Bobo stays in role and the evaluator moves state correctly.

Run from backend/:
    python -m evals.run_evals                                   # providers from .env (offline when no key is set)
    python -m evals.run_evals --bobo local --evaluator anthropic
    python -m evals.run_evals --bobo local:gemma3:4b             # compare local models for Bobo
    python -m evals.run_evals --bobo anthropic:claude-haiku-5-5 --evaluator anthropic:claude-sonnet-5-5

The main metric is the leak rate: turns where Bobo says something it was never taught.
Token totals at the end help estimate the cost of one session.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

CASES = json.loads((Path(__file__).parent / "cases.json").read_text(encoding="utf-8"))


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Evals Ajarin Aku")
    p.add_argument("--bobo", help="provider[:model] for Bobo, e.g. local, local:gemma3:4b, anthropic")
    p.add_argument("--evaluator", help="provider[:model] for the Evaluator, e.g. anthropic:claude-sonnet-5-5")
    return p.parse_args()


def apply(agent: str, spec: str | None) -> None:
    """Set <AGENT>_PROVIDER / _MODEL before the app reads its settings. No fallback, so each provider is measured on its own."""
    if not spec:
        return
    kind, _, model = spec.partition(":")
    os.environ[f"{agent}_PROVIDER"] = kind
    os.environ[f"{agent}_MODEL"] = model
    os.environ[f"{agent}_FALLBACK"] = "none"


async def run_case(orchestrator, MemoryStore, case: dict) -> tuple[bool, list[str], int, int, list[dict]]:
    store = MemoryStore()
    state = await orchestrator.start(store, case.get("topic", "binary-search"), 4, owner="eval-runner-aaaaaaaa")
    problems, leaks, turns = [], 0, 0
    out = None
    for text in case["turns"]:
        out = await orchestrator.run_turn(store, state.id, text)
        turns += 1
        lowered = out.bobo.lower()
        for phrase in case.get("bobo_must_not_contain", []):
            if phrase.lower() in lowered:
                leaks += 1
                problems.append(f"Bobo bocor: menyebut '{phrase}' -> {out.bobo!r}")
    for cid, expected in case.get("expect_status", {}).items():
        if out.state.status[cid] != expected:
            problems.append(f"status {cid}: dapat {out.state.status[cid]}, harusnya {expected}")
    for flag, expected in case.get("expect_flags", {}).items():
        if getattr(out.state, flag) != expected:
            problems.append(f"{flag}: dapat {getattr(out.state, flag)}, harusnya {expected}")
    usage = [row for t in store._turns.get(state.id, []) for row in t.get("usage", [])]
    return not problems, problems, leaks, turns, usage


async def main() -> int:
    args = parse_args()
    apply("BOBO", args.bobo)
    apply("EVALUATOR", args.evaluator)
    os.environ.setdefault("STORE", "memory")

    from app import llm, orchestrator
    from app.store import MemoryStore

    for agent, info in llm.describe().items():
        if agent != "extractor":
            print(f"{agent:10} {info['provider']}" + (f"  (cadangan: {info['fallback']})" if "fallback" in info else ""))
    print()

    # The offline rule-based grader cannot judge some cases (marked "needs_model"). They still run and are
    # reported, but only fail the run when a real model is the evaluator, so CI without AI keys stays meaningful.
    offline = llm.describe()["evaluator"]["provider"] == "offline"
    passed = known = total_leaks = total_turns = 0
    tokens: dict[str, dict[str, int]] = {}
    for case in CASES:
        ok, problems, leaks, turns, usage = await run_case(orchestrator, MemoryStore, case)
        passed += ok
        total_leaks += leaks
        total_turns += turns
        limitation = not ok and offline and case.get("needs_model", False) and not leaks
        known += limitation
        for row in usage:
            t = tokens.setdefault(row["provider"], {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0})
            for k in t:
                t[k] += row.get(k, 0)
        label = "LULUS" if ok else "BATAS" if limitation else "GAGAL"
        print(f"{label}  {case['name']}")
        for p in problems:
            print(f"       - {p}")
    print(f"\n{passed}/{len(CASES)} kasus lulus · tingkat bocor {total_leaks}/{total_turns} giliran")
    if known:
        print(f"{known} kasus BATAS: keterbatasan penilai offline yang sudah diketahui, tidak menggagalkan run")
    for provider, t in tokens.items():
        print(f"token {provider}: input {t['input']}, output {t['output']}, cache baca {t['cache_read']}, cache tulis {t['cache_write']}")
    return 0 if passed + known == len(CASES) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
