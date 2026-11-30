"""Topic content (concepts, rubric criteria, planted misconception, transfer question).

Each topic is one JSON file in this folder. Content must be team-authored or openly licensed.
"""
import json
from functools import lru_cache
from pathlib import Path

_DIR = Path(__file__).parent


@lru_cache
def all_topics() -> dict[str, dict]:
    topics = {}
    for path in sorted(_DIR.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        topics[data["id"]] = data
    return topics


def get_topic(topic_id: str) -> dict:
    topic = all_topics().get(topic_id)
    if topic is None:
        raise KeyError(topic_id)
    return topic


def concept_ids(topic: dict) -> list[str]:
    return [c["id"] for c in topic["concepts"]]
