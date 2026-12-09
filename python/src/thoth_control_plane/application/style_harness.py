"""The style harness loop (phase 2, task 7): a model changes one template through its tools.

The loop is the only writer of the run row: spend, rounds, events and preview after every turn,
then the end state. It never starts a model call that could pass the run's cap.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import math
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any, get_args

from thoth_control_plane.activities.prompt_proposal import _safe_failure_code
from thoth_control_plane.application.prompt_proposal_ports import (
    ProviderInvalidOutput,
    ProviderRateLimited,
    ProviderTimeout,
    ProviderUnavailable,
)
from thoth_control_plane.application.style_harness_tools import TOOL_SCHEMAS, HarnessSession
from thoth_control_plane.application.style_skills import read_skill_file
from thoth_control_plane.application.styles import StyleTemplateBody, StyleTemplateRefused
from thoth_control_plane.domain.style_harness import (
    CRITIQUE_IN_TOKENS,
    MAX_ROUNDS,
    MAX_TURNS,
    ChatTurn,
    HarnessEvent,
    HarnessPrices,
    StyleHarnessRun,
    turn_usd,
)
from thoth_control_plane.domain.style_templates import MAX_PACKAGE_BYTES, MAX_SLOT_BYTES, SlotName
from thoth_control_plane.infrastructure.prompt_provider import _loads_answer
from thoth_control_plane.infrastructure.style_sandbox_gateway import (
    StyleProbeBusy,
    StyleProbeUnavailable,
)

logger = logging.getLogger(__name__)

ChatFn = Callable[..., Awaitable[ChatTurn]]

MAX_TOKENS = 8_000
CRITIC_MAX_TOKENS = 2_000
NUDGE = "Call a tool. Call finish when done."
FINISH_ONLY = [t for t in TOOL_SCHEMAS if t["function"]["name"] == "finish"]
FORCE_FINISH = {"type": "function", "function": {"name": "finish"}}
ROUND_LIMIT = json.dumps(
    {"error": "round_limit", "detail": f"all {MAX_ROUNDS} rounds are used; call finish"}
)
_PROVIDER_ERRORS = (
    ProviderTimeout,
    ProviderUnavailable,
    ProviderRateLimited,
    ProviderInvalidOutput,
)

SYSTEM_PROMPT = f"""You change one Thoth style template by calling tools. The tools are the only \
way to change the style: text you write in a reply changes nothing.

The bundled style library is your only reference, and nothing else is available: no web, no \
package, no other template. read_skill_index lists its guides and read_skill_file reads one. Read \
the SDK guide (style-sdk-guide.md) first, then the guide for each slot you fill, and the \
critique rubric before a critique.

Slot contract: a slot is one Remotion TSX module for one of \
{", ".join(get_args(SlotName))}. One file with one default-exported function component, imports \
only from the SDK guide's allow-list, no other export, at most {MAX_SLOT_BYTES:,} bytes per slot \
and {MAX_PACKAGE_BYTES:,} bytes for all slots together. Fill only the slots the request needs; an \
empty slot keeps the built-in look. write_slot writes a module; when it would make the package too \
large, write_slot answers invalid_arguments with the reason in detail. write_template changes the \
other fields with a JSON merge patch.

Work in rounds: write, then check and fix every error it reports, then probe (it saves the working \
copy and renders every slot in a sandbox), then critique (a reviewer judges the probe's frames \
against the request). A probe and its critique are one round, and a run has at most {MAX_ROUNDS} \
rounds. After the last round only finish is left.

Finish: call finish once the request is met, or when no round is left, with a short summary, what \
is only approximated, and what a slot cannot express. finish ends the run. A person reviews and \
approves the slots afterwards; you never approve anything."""

CRITIC_PROMPT = """You review a probe render of a Thoth style. Follow the rubric below and judge \
only what the frames show.

Answer with one JSON object and nothing else: {"requested": [one line per requested change], \
"kept": [one line per item that must not change], "quality": a whole number from 1 to 5, \
"summary": the verdict, ready or revise, with the shortest list of fixes}.

"""


def user_message(kind: str, prompt: str, working: StyleTemplateBody) -> str:
    """The run's first user message: the request, the template and every slot's source."""
    template = json.dumps(
        working.model_dump(mode="json", exclude={"slots"}),
        ensure_ascii=False,
        separators=(",", ":"),
    )
    parts = [f"Request:\n{prompt}", f"Template (JSON, slots apart):\n{template}"]
    parts += [f"Slot {name} source:\n{slot.source}" for name, slot in working.slots.items()]
    if not working.slots:
        parts.append("No slot is filled: every slot draws the built-in look.")
    if kind == "edit":
        parts.append("Change only what the prompt asks.")
    return "\n\n".join(parts)


def projected_tokens(messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> int:
    """The request's input tokens at four characters a token, the tools included."""
    return math.ceil((len(json.dumps(messages)) + len(json.dumps(tools))) / 4)


def _charged(prices: HarnessPrices, reply: ChatTurn, tokens_in: int, tokens_out: int) -> float:
    """What a reply cost; a count it does not report is charged as projected, so spend never
    reads low and the cap holds."""
    return turn_usd(prices, reply.tokens_in or tokens_in, reply.tokens_out or tokens_out)


class Spend:
    """The run's spend in USD; the loop and the critic both charge it."""

    def __init__(self, usd: float = 0.0) -> None:
        self.usd = usd

    def __call__(self, usd: float) -> None:
        self.usd += usd


class StyleHarnessUnavailable(RuntimeError):
    """No workflow runtime to start or cancel a run."""


class StyleHarnessWorkflowGone(RuntimeError):
    """The run's workflow does not exist (its start never happened, or it was purged)."""


class _CapReached(Exception):
    pass


class ModelCritic:
    """The reviewer behind `critique`: one chat call on the probe's stills."""

    def __init__(
        self,
        chat: ChatFn,
        provider_id: str,
        model_id: str,
        prices: HarnessPrices,
        spend: Callable[[float], None],
    ) -> None:
        self._chat = chat
        self._provider_id = provider_id
        self._model_id = model_id
        self._prices = prices
        self._spend = spend

    async def critique(self, prompt: str, stills: list[bytes], focus: str) -> dict[str, Any]:
        text = f"Request:\n{prompt}\n\nFocus:\n{focus or 'the whole request'}"
        images = [
            {
                "type": "image_url",
                "image_url": {"url": "data:image/png;base64," + base64.b64encode(s).decode()},
            }
            for s in stills
        ]
        reply = await self._chat(
            provider_id=self._provider_id,
            model_id=self._model_id,
            messages=[
                {
                    "role": "system",
                    "content": CRITIC_PROMPT + read_skill_file("critique-rubric.md"),
                },
                {"role": "user", "content": [{"type": "text", "text": text}, *images]},
            ],
            max_tokens=CRITIC_MAX_TOKENS,
        )
        self._spend(_charged(self._prices, reply, CRITIQUE_IN_TOKENS, CRITIC_MAX_TOKENS))
        try:
            answer = _loads_answer(reply.content)
            requested, kept = answer.get("requested", []), answer.get("kept", [])
            if not isinstance(requested, list) or not isinstance(kept, list):
                raise TypeError("lists expected")
            quality = min(5, max(1, int(answer.get("quality", 1))))
        except (ValueError, TypeError, AttributeError) as error:
            raise ProviderInvalidOutput() from error
        return {
            "requested": [str(item) for item in requested],
            "kept": [str(item) for item in kept],
            "quality": quality,
            "summary": str(answer.get("summary", "")),
        }


def _assistant(reply: ChatTurn) -> dict[str, Any]:
    """The reply echoed back in the chat-completions shape, before its tool messages."""
    if not reply.tool_calls:
        # Null only beside tool calls, and never empty: some upstreams refuse empty text.
        return {"role": "assistant", "content": reply.content or "(no reply)"}
    calls = [
        {
            "id": call.call_id,
            "type": "function",
            "function": {"name": call.name, "arguments": call.arguments},
        }
        for call in reply.tool_calls
    ]
    return {"role": "assistant", "content": reply.content or None, "tool_calls": calls}


async def run_harness(
    run: StyleHarnessRun,
    session: HarnessSession,
    chat: ChatFn,
    prices: HarnessPrices,
    runs: Any,
    heartbeat: Callable[[], None],
    *,
    events: list[HarnessEvent] | None = None,
    spend: Spend | None = None,
) -> StyleHarnessRun:
    """Turns until the model finishes, the cap or the turn limit stops it, or it fails.

    `events` is the buffer the session's `on_event` appends to, and `spend` the one the critic
    charges: the loop writes both to the run after every turn.
    """
    events = [] if events is None else events
    spend = Spend(run.spent_usd) if spend is None else spend
    start = session.revision
    critique_usd = turn_usd(prices, CRITIQUE_IN_TOKENS, CRITIC_MAX_TOKENS)
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": user_message(run.kind, run.prompt, session.working)},
    ]

    def note(kind: str, text: str = "") -> None:
        events.append(
            HarnessEvent(at=datetime.now(UTC), kind=kind, text=text, revision=session.revision)
        )

    async def persist(**fields: Any) -> None:
        await runs.update(
            run.run_id,
            spent_usd=spend.usd,
            rounds=session.rounds,
            preview=dict(session.preview),
            **fields,
        )
        if events:
            await runs.append_events(run.run_id, list(events))
            events.clear()

    async def turns() -> tuple[str, str | None]:
        for number in range(1, MAX_TURNS + 1):
            last_round = session.rounds >= MAX_ROUNDS
            tools = FINISH_ONLY if last_round else TOOL_SCHEMAS
            tokens_in = projected_tokens(messages, tools)
            if spend.usd + turn_usd(prices, tokens_in, MAX_TOKENS) > run.cap_usd:
                return "stopped_cap", None
            reply = await chat(
                provider_id=run.provider_id,
                model_id=run.model_id,
                messages=messages,
                tools=tools,
                tool_choice=FORCE_FINISH if last_round else None,
                max_tokens=MAX_TOKENS,
            )
            spend(_charged(prices, reply, tokens_in, MAX_TOKENS))
            messages.append(_assistant(reply))
            if reply.content:
                note("message", reply.content)
            if not reply.tool_calls:
                messages.append({"role": "user", "content": NUDGE})
            for call in reply.tool_calls:
                note("tool", call.name)
                # Checked per call: one reply may hold several critiques, or ignore tool_choice.
                if session.rounds >= MAX_ROUNDS and call.name != "finish":
                    answer = ROUND_LIMIT
                else:
                    if call.name == "critique" and spend.usd + critique_usd > run.cap_usd:
                        raise _CapReached()
                    answer = await session.call(call.name, call.arguments)
                messages.append({"role": "tool", "tool_call_id": call.call_id, "content": answer})
                if session.finished:
                    break
            await persist()
            logger.info("style harness run=%s turn=%d spent=%.4f", run.run_id, number, spend.usd)
            heartbeat()
            if session.finished:
                return "finished", None
        return "failed", "turn_limit"

    async def end(status: str, code: str | None, *, save: bool = True) -> StyleHarnessRun:
        if save:
            try:
                await session.save()
            except StyleTemplateRefused as refused:
                status, code = "failed", refused.code
        if code is not None:
            note("error", code)
        await persist(
            status=status,
            failure_code=code,
            summary=session.summary,
            result_revision=session.revision if session.revision != start else None,
        )
        logger.info("style harness run=%s ended %s spent=%.4f", run.run_id, status, spend.usd)
        ended = await runs.get(run.workspace_id, run.run_id)
        return ended if ended is not None else run

    try:
        status, code = await turns()
    except _CapReached:
        status, code = "stopped_cap", None
    except StyleTemplateRefused as refused:  # a revision conflict: never save over it
        return await end("failed", refused.code, save=False)
    except (StyleProbeBusy, StyleProbeUnavailable):
        return await end("failed", "style_probe_unavailable")
    except _PROVIDER_ERRORS as error:
        return await end("failed", _safe_failure_code(error))
    except asyncio.CancelledError:
        await end("cancelled", None)
        raise
    return await end(status, code)
