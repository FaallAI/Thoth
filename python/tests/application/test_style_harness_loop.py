"""The style harness loop (phase 2, task 7) over a scripted chat and the task 6 fakes."""

from __future__ import annotations

import asyncio
import base64
import copy
import json
import math
from pathlib import Path

import pytest

from tests.application.test_style_harness_tools import RUN, Critic, Service
from tests.application.test_style_slot_service import body
from thoth_control_plane.application.prompt_proposal_ports import ProviderTimeout
from thoth_control_plane.application.style_harness import (
    CRITIC_MAX_TOKENS,
    FORCE_FINISH,
    MAX_TOKENS,
    NUDGE,
    SYSTEM_PROMPT,
    ModelCritic,
    Spend,
    projected_tokens,
    run_harness,
    user_message,
)
from thoth_control_plane.application.style_harness_tools import TOOL_SCHEMAS, HarnessSession
from thoth_control_plane.application.styles import StyleTemplateBody
from thoth_control_plane.domain.style_harness import (
    MAX_TURNS,
    ChatTurn,
    HarnessPrices,
    ToolCall,
    turn_usd,
)
from thoth_control_plane.infrastructure.style_harness_repository import (
    InMemoryStyleHarnessRunRepository,
)
from thoth_control_plane.infrastructure.style_sandbox_gateway import StyleProbeUnavailable

POP_CAPTION = (
    Path(__file__).resolve().parents[3] / "renderer/src/style-gate-fixtures/good-caption.tsx"
).read_text(encoding="utf-8")
PRICES = HarnessPrices(usd_per_token_in=1e-6, usd_per_token_out=2e-6)


def turn(*calls: tuple[str, dict | str], tokens: tuple[int, int] = (1_000, 100)) -> ChatTurn:
    return ChatTurn(
        content="",
        tool_calls=tuple(
            ToolCall(
                call_id=f"c{i}",
                name=name,
                arguments=args if isinstance(args, str) else json.dumps(args),
            )
            for i, (name, args) in enumerate(calls)
        ),
        tokens_in=tokens[0],
        tokens_out=tokens[1],
    )


class Chat:
    """Answers the scripted turns in order, then keeps answering the last one."""

    def __init__(self, turns: list[ChatTurn]) -> None:
        self.turns = turns
        self.calls: list[dict] = []

    async def __call__(self, **kwargs) -> ChatTurn:
        self.calls.append(copy.deepcopy(kwargs))
        return self.turns[min(len(self.calls), len(self.turns)) - 1]


class CountingService(Service):
    def __init__(self) -> None:
        super().__init__()
        self.attempts = 0

    async def update(self, ws, template_id, request):
        self.attempts += 1
        return await super().update(ws, template_id, request)


@pytest.fixture
def service() -> CountingService:
    return CountingService()


@pytest.fixture
async def runs() -> InMemoryStyleHarnessRunRepository:
    repository = InMemoryStyleHarnessRunRepository()
    await repository.create(RUN)
    return repository


@pytest.fixture
def events() -> list:
    return []


@pytest.fixture
def session(service, events) -> HarnessSession:
    working = body(StyleTemplateBody, "export const A = 1;")
    return HarnessSession("ws_a", RUN, service, Critic(), events.append, working, 1)


async def harness(session, chat, runs, events, prices=PRICES, heartbeat=lambda: None, run=RUN):
    return await run_harness(run, session, chat, prices, runs, heartbeat, events=events)


def tool_answers(call: dict) -> list[dict]:
    return [json.loads(m["content"]) for m in call["messages"] if m["role"] == "tool"]


async def test_happy_path_finishes_with_one_result_revision(session, service, runs, events):
    chat = Chat(
        [
            turn(("write_slot", {"slot": "caption", "source": POP_CAPTION})),
            turn(("check", {})),
            turn(("probe", {})),
            turn(("critique", {"focus": "caption"})),
            turn(("finish", {"summary": "Pop captions."})),
        ]
    )

    done = await harness(session, chat, runs, events)

    assert done.status == "finished" and done.failure_code is None
    assert len(service.saved) == 1 and done.result_revision == service.revision
    assert done.rounds == 1 and done.preview == {"caption": "js-caption"}
    assert done.summary == "Pop captions."
    assert done.spent_usd == pytest.approx(5 * turn_usd(PRICES, 1_000, 100), rel=1e-12)
    kinds = [e.kind for e in done.events]
    assert {"tool", "check", "saved", "probe", "critique", "finish"} <= set(kinds)
    assert events == []  # every buffered event was written
    # The first request: the system prompt, then the run's prompt, the template and its slots.
    first = chat.calls[0]
    assert first["messages"][0] == {"role": "system", "content": SYSTEM_PROMPT}
    user = first["messages"][1]["content"]
    assert "a neon look" in user and "export const A = 1;" in user
    assert "Change only what the prompt asks." in user
    assert all(c["tools"] == TOOL_SCHEMAS and c["tool_choice"] is None for c in chat.calls)
    assert all(c["provider_id"] == "p" and c["model_id"] == "m" for c in chat.calls)
    # The assistant message is echoed before its tool messages, in the chat-completions shape.
    second = chat.calls[1]["messages"]
    assert second[2] == {
        "role": "assistant",
        "content": None,
        "tool_calls": [
            {
                "id": "c0",
                "type": "function",
                "function": {
                    "name": "write_slot",
                    "arguments": json.dumps({"slot": "caption", "source": POP_CAPTION}),
                },
            }
        ],
    }
    assert second[3]["role"] == "tool" and second[3]["tool_call_id"] == "c0"
    assert json.loads(second[3]["content"])["ok"] is True


async def test_a_reply_without_usage_is_charged_its_projected_tokens(session, runs, events):
    chat = Chat([turn(("finish", {"summary": "x"}), tokens=(0, 0))])

    done = await harness(session, chat, runs, events)

    sent = chat.calls[0]
    projected = projected_tokens(sent["messages"], sent["tools"])
    assert projected > 0
    assert done.spent_usd == pytest.approx(turn_usd(PRICES, projected, MAX_TOKENS), rel=1e-12)


async def test_the_cap_stops_before_a_turn_that_could_pass_it(session, service, runs, events):
    prices = HarnessPrices(usd_per_token_in=0, usd_per_token_out=1e-5)  # a turn projects $0.08
    run = RUN.model_copy(update={"cap_usd": 0.5})
    chat = Chat([turn(("write_template", {"patch": {"name": "Neon"}}), tokens=(10, 45_000))])

    done = await harness(session, chat, runs, events, prices=prices, run=run)

    assert done.status == "stopped_cap" and done.failure_code is None
    assert len(chat.calls) == 1
    assert len(service.saved) == 1 and service.saved[0].name == "Neon"
    assert done.result_revision == service.revision
    assert done.spent_usd == pytest.approx(0.45)


async def test_the_cap_covers_a_critique(session, service, runs, events):
    prices = HarnessPrices(usd_per_token_in=0, usd_per_token_out=1e-5)
    run = RUN.model_copy(update={"cap_usd": 0.5, "spent_usd": 0.41})
    critic = session._critic
    chat = Chat([turn(("check", {}), ("probe", {}), ("critique", {}), tokens=(10, 8_000))])

    done = await harness(session, chat, runs, events, prices=prices, run=run)

    # 0.41 + 0.08 leaves room for the turn; 0.49 + a critique's 0.02 does not.
    assert pytest.approx(0.02) == CRITIC_MAX_TOKENS * 1e-5
    assert done.status == "stopped_cap" and critic.calls == []
    assert done.spent_usd == pytest.approx(0.49)


async def test_after_three_critiques_only_finish_is_offered(session, runs, events):
    chat = Chat(
        [
            turn(("check", {}), ("probe", {}), ("critique", {})),
            turn(("probe", {}), ("critique", {})),
            turn(("probe", {}), ("critique", {})),
            turn(("finish", {"summary": "Three rounds."})),
        ]
    )

    done = await harness(session, chat, runs, events)

    assert done.status == "finished" and done.rounds == 3
    assert [c["tools"] for c in chat.calls[:3]] == [TOOL_SCHEMAS] * 3
    finish_only = [t for t in TOOL_SCHEMAS if t["function"]["name"] == "finish"]
    assert chat.calls[3]["tools"] == finish_only
    assert chat.calls[3]["tool_choice"] == FORCE_FINISH
    assert FORCE_FINISH == {"type": "function", "function": {"name": "finish"}}


async def test_critiques_past_the_limit_in_one_reply_are_refused(session, runs, events):
    critic = session._critic
    chat = Chat(
        [
            turn(("check", {}), ("probe", {}), *[("critique", {})] * 5),
            turn(("finish", {"summary": "ok"})),
        ]
    )

    done = await harness(session, chat, runs, events)

    assert done.status == "finished" and done.rounds == 3 and len(critic.calls) == 3
    answers = tool_answers(chat.calls[1])
    assert [a.get("error") for a in answers[-2:]] == ["round_limit", "round_limit"]


async def test_a_non_finish_call_on_the_forced_turn_is_refused(session, service, runs, events):
    chat = Chat(
        [
            turn(("check", {}), ("probe", {}), *[("critique", {})] * 3),
            turn(("write_template", {"patch": {"name": "Late"}}), ("finish", {"summary": "ok"})),
        ]
    )

    done = await harness(session, chat, runs, events)

    assert done.status == "finished" and session.working.name != "Late"
    assert chat.calls[1]["tool_choice"] == FORCE_FINISH
    assert all(request.name != "Late" for request in service.saved)


async def test_a_revision_conflict_fails_after_one_save_attempt(session, service, runs, events):
    service.conflict = True
    chat = Chat(
        [
            turn(("write_template", {"patch": {"name": "Neon"}}), ("check", {})),
            turn(("probe", {})),
        ]
    )

    done = await harness(session, chat, runs, events)

    assert (done.status, done.failure_code) == ("failed", "style_revision_conflict")
    assert service.attempts == 1 and done.result_revision is None


async def test_a_cancel_saves_and_ends_cancelled(session, service, runs, events):
    beats = 0

    def heartbeat() -> None:
        nonlocal beats
        beats += 1
        if beats == 2:
            raise asyncio.CancelledError()

    chat = Chat(
        [
            turn(("write_template", {"patch": {"name": "Neon"}})),
            turn(("read_skill_index", {})),
        ]
    )

    with pytest.raises(asyncio.CancelledError):
        await harness(session, chat, runs, events, heartbeat=heartbeat)

    done = await runs.get(RUN.workspace_id, RUN.run_id)
    assert done.status == "cancelled" and len(chat.calls) == 2
    assert len(service.saved) == 1 and done.result_revision == service.revision


async def test_the_turn_limit_fails_the_run(session, runs, events):
    chat = Chat([turn(("read_skill_index", {}))])

    done = await harness(session, chat, runs, events)

    assert (done.status, done.failure_code) == ("failed", "turn_limit")
    assert len(chat.calls) == MAX_TURNS


async def test_a_reply_without_calls_is_nudged(session, runs, events):
    chat = Chat([turn(), turn(("finish", {"summary": "ok"}))])

    done = await harness(session, chat, runs, events)

    assert done.status == "finished"
    assert chat.calls[1]["messages"][-1] == {"role": "user", "content": NUDGE}
    assert NUDGE == "Call a tool. Call finish when done."


async def test_malformed_arguments_answer_invalid_arguments_and_the_run_goes_on(
    session, runs, events
):
    chat = Chat([turn(("write_slot", "{not json")), turn(("finish", {"summary": "ok"}))])

    done = await harness(session, chat, runs, events)

    assert done.status == "finished"
    assert tool_answers(chat.calls[1])[0]["error"] == "invalid_arguments"


async def test_a_provider_error_fails_after_a_save(session, service, runs, events):
    class Failing(Chat):
        async def __call__(self, **kwargs) -> ChatTurn:
            if self.calls:
                raise ProviderTimeout()
            return await super().__call__(**kwargs)

    chat = Failing([turn(("write_template", {"patch": {"name": "Neon"}}))])

    done = await harness(session, chat, runs, events)

    assert (done.status, done.failure_code) == ("failed", "provider_timeout")
    assert len(service.saved) == 1


async def test_an_unavailable_sandbox_fails_after_a_save(session, service, runs, events):
    async def down(ws, template_id, modules):
        raise StyleProbeUnavailable()

    service.check_slots = down
    chat = Chat([turn(("write_template", {"patch": {"name": "Neon"}}), ("check", {}))])

    done = await harness(session, chat, runs, events)

    assert (done.status, done.failure_code) == ("failed", "style_probe_unavailable")
    assert len(service.saved) == 1


def test_the_prompts_hold_the_contract_and_no_secret() -> None:
    for words in (
        "style-sdk-guide.md",
        "first",
        "only",
        "caption, heading, emphasis, transition, background",
        "20,000",
        "80,000",
        "invalid_arguments",
        "detail",
        "3",
        "finish",
    ):
        assert words in SYSTEM_PROMPT, words
    assert "ws_a" not in SYSTEM_PROMPT and "tpl_" not in SYSTEM_PROMPT
    created = user_message("create", "bold", body(StyleTemplateBody, "x"))
    assert "Change only what the prompt asks." not in created and "bold" in created
    assert '"name"' in created and '"slots"' not in created


# The critic.


async def test_the_model_critic_sends_the_rubric_and_five_images_and_charges() -> None:
    answer = {"requested": ["pop: done"], "kept": ["lane: kept"], "quality": 4, "summary": "ok"}
    chat = Chat(
        [ChatTurn(content=f"```json\n{json.dumps(answer)}\n```", tokens_in=9, tokens_out=3)]
    )
    charged: list[float] = []
    critic = ModelCritic(chat, "p", "m", PRICES, charged.append)

    got = await critic.critique("a neon look", [b"png%d" % i for i in range(5)], "caption")

    assert got == answer
    assert charged == [turn_usd(PRICES, 9, 3)]
    sent = chat.calls[0]
    assert (sent["provider_id"], sent["model_id"]) == ("p", "m")
    assert sent["max_tokens"] == CRITIC_MAX_TOKENS
    assert "Critique rubric" in sent["messages"][0]["content"]
    parts = sent["messages"][1]["content"]
    assert "a neon look" in parts[0]["text"] and "caption" in parts[0]["text"]
    images = [p for p in parts if p["type"] == "image_url"]
    assert len(images) == 5
    assert images[0]["image_url"]["url"] == "data:image/png;base64," + base64.b64encode(
        b"png0"
    ).decode("ascii")


async def test_the_model_critic_charges_projected_tokens_without_usage() -> None:
    chat = Chat([ChatTurn(content='{"requested":[],"kept":[],"quality":9,"summary":3}')])
    charged: list[float] = []

    got = await ModelCritic(chat, "p", "m", PRICES, charged.append).critique("x", [], "")

    assert got == {"requested": [], "kept": [], "quality": 5, "summary": "3"}
    assert charged == [turn_usd(PRICES, 10_000, CRITIC_MAX_TOKENS)]


async def test_an_unreadable_critique_is_invalid_provider_output() -> None:
    from thoth_control_plane.application.prompt_proposal_ports import ProviderInvalidOutput

    chat = Chat([ChatTurn(content="looks good", tokens_in=1, tokens_out=1)])
    charged: list[float] = []
    with pytest.raises(ProviderInvalidOutput):
        await ModelCritic(chat, "p", "m", PRICES, charged.append).critique("x", [], "")
    assert len(charged) == 1  # the call was still paid for


def test_spend_adds_up() -> None:
    spend = Spend(0.25)
    spend(0.5)
    assert spend.usd == 0.75
    assert math.isclose(Spend().usd, 0.0)


# A busy sandbox (ruling 7).


def patient_session(service, events, waits: list) -> HarnessSession:
    async def wait(seconds: float) -> None:
        waits.append(seconds)

    working = body(StyleTemplateBody, "export const A = 1;")
    return HarnessSession("ws_a", RUN, service, Critic(), events.append, working, 1, wait=wait)


async def test_a_sandbox_busy_twice_is_waited_on_and_the_run_goes_on(service, runs, events):
    from tests.application.test_style_harness_tools import Busy

    service.check_slots = Busy(service.check_slots, 2)
    waits: list = []
    session = patient_session(service, events, waits)
    chat = Chat([turn(("check", {})), turn(("finish", {"summary": "ok"}))])

    done = await harness(session, chat, runs, events)

    assert done.status == "finished" and done.failure_code is None
    assert waits == [5, 10]
    answers = tool_answers(chat.calls[1])
    assert len(answers) == 1 and answers[0]["ok"] is True


async def test_a_sandbox_busy_past_every_try_fails_after_a_save(service, runs, events):
    from tests.application.test_style_harness_tools import Busy

    service.check_slots = Busy(service.check_slots, 99)
    session = patient_session(service, events, [])
    chat = Chat([turn(("write_template", {"patch": {"name": "Neon"}}), ("check", {}))])

    done = await harness(session, chat, runs, events)

    assert (done.status, done.failure_code) == ("failed", "style_probe_unavailable")
    assert len(service.saved) == 1 and service.saved[0].name == "Neon"


async def test_an_empty_reply_is_echoed_with_placeholder_text(session, runs, events):
    # Final review: some upstreams refuse an assistant message whose text is empty.
    chat = Chat([turn(), turn(("finish", {"summary": "x"}))])

    await harness(session, chat, runs, events)

    echoed = chat.calls[1]["messages"][2]
    assert echoed == {"role": "assistant", "content": "(no reply)"}
