"""Model access for the agents.

Each agent (bobo, evaluator, extractor) gets its own provider and model from the environment:
Claude, a local model on the team's laptop, any OpenAI-compatible API, Gemini, or offline mode.
See registry.py for how the choice is made and README ("Model AI") for the variables.
"""
from .base import LLMError, Message, Provider, SystemPart
from .registry import ConfigError, WithFallback, registry
from .usage import collect_usage

provider_for = registry.provider_for
describe = registry.describe
configure = registry.configure
override = registry.override
reset = registry.reset


def is_offline(agent: str) -> bool:
    return registry.provider_for(agent) is None


__all__ = [
    "LLMError", "Message", "Provider", "SystemPart", "ConfigError", "WithFallback", "collect_usage",
    "provider_for", "describe", "configure", "override", "reset", "is_offline",
]
