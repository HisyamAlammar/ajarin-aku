"""Scripted conversations that check Bobo stays in role and the evaluator moves state correctly.

Run from backend/:   python -m evals.run_evals
With GEMINI_API_KEY set it tests the real agents (uses quota); without it, it tests offline mode.
The main metric is the leak rate: turns where Bobo says something it was never taught.
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path

os.environ.setdefault("STORE", "memory")

from app import orchestrator  # noqa: E402
from app.config import settings  # noqa: E402
from app.store import MemoryStore  # noqa: E402

CASES = json.loads((Path(__file__).parent / "cases.json").read_text(encoding="utf-8"))


async def run_case(case: dict) -> tuple[bool, list[str], int, int]:
    store = MemoryStore()
    state = await orchestrator.start(store, case.get("topic", "binary-search"), 4)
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
    return not problems, problems, leaks, turns


async def main() -> int:
    mode = "OFFLINE (aturan sederhana)" if settings.offline else f"GEMINI ({settings.model_bobo} / {settings.model_evaluator})"
    print(f"Mode: {mode}\n")
    passed = total_leaks = total_turns = 0
    for case in CASES:
        ok, problems, leaks, turns = await run_case(case)
        passed += ok
        total_leaks += leaks
        total_turns += turns
        print(f"{'LULUS' if ok else 'GAGAL'}  {case['name']}")
        for p in problems:
            print(f"       - {p}")
    print(f"\n{passed}/{len(CASES)} kasus lulus · tingkat bocor {total_leaks}/{total_turns} giliran")
    return 0 if passed == len(CASES) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
