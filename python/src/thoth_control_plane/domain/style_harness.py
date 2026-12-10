"""Shared types of the style harness (phase 2): the provider's chat turn and its tool calls."""

from __future__ import annotations

import math
from collections.abc import Mapping
from datetime import datetime
from typing import Literal

from pydantic import Field, field_validator

from thoth_control_plane.domain.models import StrictModel
from thoth_control_plane.domain.style_templates import SlotName

#: Its own queue and worker, so a 45-minute run never holds the prompt queue (ruling 6).
STYLE_HARNESS_TASK_QUEUE = "thoth-style-harness"

DEFAULT_CAP_USD = 5.0
MIN_CAP_USD = 0.5
MAX_CAP_USD = 50.0
MAX_ROUNDS = 3
MAX_TURNS = 40
MAX_EVENTS = 400
PROMPT_LIMIT = 4_000
EVENT_TEXT_LIMIT = 2_000

ESTIMATE_TURNS = 14
GROWTH_TOKENS = 6_000
OUT_TOKENS = 1_500
CRITIQUE_IN_TOKENS = 10_000
CRITIQUE_OUT_TOKENS = 800

RunKind = Literal["create", "edit"]
RunStatus = Literal["running", "finished", "stopped_cap", "failed", "cancelled"]


class ToolCall(StrictModel):
    """One tool call the model asked for; `arguments` is raw JSON text the tool parses itself."""

    call_id: str
    name: str
    arguments: str


class ChatTurn(StrictModel):
    """One chat-completions answer: its text, its tool calls in order, and the tokens used."""

    content: str = ""
    tool_calls: tuple[ToolCall, ...] = ()
    tokens_in: int = 0
    tokens_out: int = 0


class HarnessEvent(StrictModel):
    """One line of a run's log."""

    at: datetime
    kind: Literal["message", "tool", "check", "probe", "critique", "saved", "error", "finish"]
    text: str = ""
    revision: int | None = None

    @field_validator("text")
    @classmethod
    def _cut(cls, text: str) -> str:
        return text[:EVENT_TEXT_LIMIT]


class StyleHarnessRun(StrictModel):
    run_id: str = Field(pattern=r"^shr_[0-9a-f]{24}$")
    workspace_id: str
    template_id: str
    kind: RunKind
    prompt: str
    base_revision: int
    provider_id: str
    model_id: str
    cap_usd: float
    estimate_usd: float
    spent_usd: float = 0
    rounds: int = 0
    status: RunStatus = "running"
    events: tuple[HarnessEvent, ...] = ()
    #: The latest gated `preview_js` per slot.
    preview: dict[SlotName, str] = Field(default_factory=dict)
    result_revision: int | None = None
    summary: str = ""
    failure_code: str | None = None
    created_at: datetime
    updated_at: datetime


class StyleHarnessInput(StrictModel):
    """The harness workflow's input: ids only, never the prompt or a source."""

    run_id: str
    workspace_id: str


class HarnessPrices(StrictModel):
    usd_per_token_in: float
    usd_per_token_out: float


def prices_for(model_id: str, prices: Mapping[tuple[str, str, str], float]) -> HarnessPrices | None:
    """The model's token prices, an exact key before `*` as in `metering.estimate`."""

    def price(unit: str) -> float | None:
        found = prices.get(("provider_call", model_id, unit))
        return prices.get(("provider_call", "*", unit)) if found is None else found

    token_in, token_out = price("token_in"), price("token_out")
    if token_in is None or token_out is None:
        return None
    return HarnessPrices(usd_per_token_in=token_in, usd_per_token_out=token_out)


def turn_usd(prices: HarnessPrices, tokens_in: int, tokens_out: int) -> float:
    return tokens_in * prices.usd_per_token_in + tokens_out * prices.usd_per_token_out


def estimate_run_usd(context_chars: int, prices: HarnessPrices) -> float:
    """A run's expected cost: its turns on a growing context, plus its critique rounds."""
    base = math.ceil(context_chars / 4)
    turns = ESTIMATE_TURNS * turn_usd(prices, base + GROWTH_TOKENS, OUT_TOKENS)
    critiques = MAX_ROUNDS * turn_usd(prices, CRITIQUE_IN_TOKENS, CRITIQUE_OUT_TOKENS)
    return turns + critiques
