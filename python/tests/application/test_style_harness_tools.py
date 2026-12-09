"""The style harness tools on a working copy (phase 2, task 6), over fake service and critic."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from tests.application.test_style_slot_service import body
from thoth_control_plane.application.style_harness_tools import (
    TOOL_SCHEMAS,
    HarnessSession,
    merge_patch,
)
from thoth_control_plane.application.styles import (
    SlotCheck,
    StyleTemplateBody,
    StyleTemplateRefused,
)
from thoth_control_plane.domain.style_harness import StyleHarnessRun


class Service:
    def __init__(self) -> None:
        self.saved: list = []
        self.check_ok = True
        self.probe_status = "probed"
        self.revision = 1
        self.conflict = False
        self.probed_revisions: list = []

    async def update(self, ws, template_id, request):
        if self.conflict:
            raise StyleTemplateRefused("style_revision_conflict", 409)
        self.saved.append(request)
        self.revision = request.base_revision + 1
        return SimpleNamespace(revision=self.revision)

    async def check_slots(self, ws, template_id, modules):
        if self.check_ok:
            return {n: SlotCheck(ok=True, preview_js=f"js-{n}") for n in modules}
        return {n: SlotCheck(ok=False, errors=[{"rule": "no_fetch", "line": 2}]) for n in modules}

    async def probe_package(self, ws, template_id, revision=None):
        self.probed_revisions.append(revision)
        if revision is not None and revision != self.revision:
            raise StyleTemplateRefused("style_revision_conflict", 409)
        self.revision += 1
        slot = SimpleNamespace(
            status=self.probe_status,
            gate_errors=() if self.probe_status == "probed" else ("probe_timeout",),
        )
        return SimpleNamespace(revision=self.revision, slots={"caption": slot})

    async def probe_stills(self, ws, template_id):
        return [b"s"] * 5


class Critic:
    def __init__(self) -> None:
        self.calls = []

    async def critique(self, prompt, stills, focus):
        self.calls.append((prompt, len(stills), focus))
        return {"score": 7}


RUN = StyleHarnessRun(
    run_id="shr_" + "a" * 24,
    workspace_id="ws_a",
    template_id="tpl_x",
    kind="edit",
    prompt="a neon look",
    base_revision=1,
    provider_id="p",
    model_id="m",
    cap_usd=5,
    estimate_usd=1,
    created_at=datetime.now(UTC),
    updated_at=datetime.now(UTC),
)


@pytest.fixture
def service() -> Service:
    return Service()


@pytest.fixture
def events() -> list:
    return []


@pytest.fixture
def critic() -> Critic:
    return Critic()


@pytest.fixture
def session(service, critic, events) -> HarnessSession:
    working = body(StyleTemplateBody, "export const A = 1;")
    return HarnessSession("ws_a", RUN, service, critic, events.append, working, 1)


async def run(session, tool, **args) -> dict:
    return json.loads(await session.call(tool, json.dumps(args)))


def test_schemas_name_the_eight_tools() -> None:
    names = [t["function"]["name"] for t in TOOL_SCHEMAS]
    assert names == [
        "read_skill_index",
        "read_skill_file",
        "write_template",
        "write_slot",
        "check",
        "probe",
        "critique",
        "finish",
    ]
    assert all(t["type"] == "function" and t["function"]["parameters"] for t in TOOL_SCHEMAS)


def test_merge_patch_follows_rfc_7386() -> None:
    target = {"a": {"b": 1, "c": 2}, "d": [1]}
    assert merge_patch(target, {"a": {"b": None, "e": 3}, "d": [2]}) == {
        "a": {"c": 2, "e": 3},
        "d": [2],
    }


async def test_skill_tools(session) -> None:
    assert "content" in await run(session, "read_skill_index")
    assert (await run(session, "read_skill_file", name="slot-caption.md"))["content"]
    assert (await run(session, "read_skill_file", name="nope.md"))["error"] == "skill_not_found"


async def test_bad_arguments_and_unknown_tool_never_raise(session) -> None:
    assert json.loads(await session.call("check", "{not json"))["error"] == "invalid_arguments"
    assert json.loads(await session.call("check", "[]"))["error"] == "invalid_arguments"
    assert json.loads(await session.call("bogus", "{}"))["error"] == "unknown_tool"
    assert json.loads(await session.call("__init__", "{}"))["error"] == "unknown_tool"


async def test_write_template_merges_and_marks_dirty(session) -> None:
    assert (await run(session, "write_template", patch={"name": "Neon"})) == {"ok": True}
    assert (session.working.name, session.dirty) == ("Neon", True)


async def test_write_template_errors(session) -> None:
    answer = await run(session, "write_template", patch={"slots": {}})
    assert answer["error"] == "field_not_writable"
    answer = await run(session, "write_template", patch={"name": ""})
    assert answer["error"] == "invalid_patch" and "name" in answer["detail"]
    answer = await run(session, "write_template", patch={"name": None})
    assert answer["error"] == "invalid_patch"
    assert (await run(session, "write_template", patch=[1]))["error"] == "invalid_arguments"
    assert not session.dirty


async def test_write_slot_source_edits_and_remove(session) -> None:
    await run(session, "write_slot", slot="heading", source="export const H = 1;")
    assert session.working.slots["heading"].source == "export const H = 1;"
    answer = await run(
        session,
        "write_slot",
        slot="caption",
        edits=[
            {"search": "A = 1", "replace": "A = 2"},
            {"search": "A = 2", "replace": "B = 3"},
        ],
    )
    assert answer["ok"] and session.working.slots["caption"].source == "export const B = 3;"
    await run(session, "write_slot", slot="heading", remove=True)
    assert "heading" not in session.working.slots


async def test_write_slot_errors(session) -> None:
    for args in (
        {"slot": "caption"},
        {"slot": "caption", "source": "x", "remove": True},
        {"slot": "caption", "source": "x", "edits": []},
        {"slot": "nope", "source": "x"},
        {"slot": "caption", "edits": [{"search": "", "replace": "x"}]},
        {"slot": "heading", "edits": [{"search": "a", "replace": "b"}]},
    ):
        assert (await run(session, "write_slot", **args))["error"] == "invalid_arguments", args
    answer = await run(
        session, "write_slot", slot="caption", edits=[{"search": "zz", "replace": ""}]
    )
    assert (answer["error"], answer["detail"]) == ("edit_not_found", "zz")
    answer = await run(
        session, "write_slot", slot="caption", edits=[{"search": "t", "replace": ""}]
    )
    assert (answer["error"], answer["detail"]) == ("edit_ambiguous", "t")
    answer = await run(session, "write_slot", slot="caption", source="x" * 20_001)
    assert answer["error"] == "slot_too_large"
    assert not session.dirty


async def test_an_edit_made_ambiguous_by_an_earlier_edit_is_refused(session) -> None:
    edits = [{"search": "A = 1", "replace": "t t"}, {"search": "t", "replace": "u"}]
    answer = await run(session, "write_slot", slot="caption", edits=edits)
    assert answer["error"] == "edit_ambiguous"
    assert session.working.slots["caption"].source == "export const A = 1;"


async def test_check_sets_the_preview_and_emits(session, events) -> None:
    answer = await run(session, "check")
    assert answer == {"ok": True, "slots": {"caption": {"ok": True}}}
    assert session.preview == {"caption": "js-caption"}
    assert [e.kind for e in events] == ["check"]


async def test_a_failing_check_answers_errors_and_keeps_the_preview(session, service) -> None:
    service.check_ok = False
    answer = await run(session, "check")
    assert answer["ok"] is False and answer["slots"]["caption"]["errors"][0]["rule"] == "no_fetch"
    assert session.preview == {}
    assert (await run(session, "probe"))["error"] == "check_first"


async def test_probe_needs_a_check_since_the_last_write(session, service, events) -> None:
    assert (await run(session, "probe"))["error"] == "check_first"
    await run(session, "check")
    await run(session, "write_slot", slot="caption", source="export const C = 1;")
    assert (await run(session, "probe"))["error"] == "check_first"
    await run(session, "check")
    answer = await run(session, "probe")
    assert answer == {"ok": True, "slots": {"caption": {"status": "probed"}}}
    assert [r.base_revision for r in service.saved] == [1]
    assert session.revision == 3 and not session.dirty
    assert [e.kind for e in events if e.kind in ("saved", "probe")] == ["saved", "probe"]


async def test_probe_reports_failure_codes(session, service) -> None:
    service.probe_status = "failed"
    await run(session, "check")
    answer = await run(session, "probe")
    assert answer["ok"] is False
    assert answer["slots"]["caption"] == {"status": "failed", "failures": ["probe_timeout"]}
    assert (await run(session, "critique"))["error"] == "probe_first"


async def test_a_revision_conflict_propagates_after_one_save_attempt(session, service) -> None:
    await run(session, "write_template", patch={"name": "Neon"})
    await run(session, "check")
    service.conflict = True
    with pytest.raises(StyleTemplateRefused, match="style_revision_conflict"):
        await session.call("probe", "{}")
    assert session.dirty and session._probes == 0


async def test_a_probe_failing_before_the_sandbox_uses_no_round(session, service) -> None:
    await run(session, "check")
    assert (await run(session, "probe"))["ok"]
    assert session._probes == 1
    await run(session, "write_template", patch={"name": "Other"})
    assert (await run(session, "probe"))["error"] == "check_first"
    assert session._probes == 1
    await run(session, "write_template", patch={"name": "Neon"})
    await run(session, "check")
    service.conflict = True
    with pytest.raises(StyleTemplateRefused):
        await session.call("probe", "{}")
    assert session._probes == 1


async def test_removing_a_beat_is_an_invalid_patch_and_leaves_no_bad_copy(session) -> None:
    before = session.working
    answer = await run(session, "write_template", patch={"beats": {"hook": None}})
    assert answer["error"] == "invalid_patch" and "beat" in answer["detail"]
    assert session.working == before and not session.dirty


async def test_a_package_over_the_size_cap_is_refused(session) -> None:
    for slot in ("heading", "emphasis", "transition"):
        await run(session, "write_slot", slot=slot, source="x" * 20_000)
    answer = await run(session, "write_slot", slot="background", source="y" * 20_000)
    assert answer["error"] == "invalid_arguments" and "style_package_too_large" in answer["detail"]
    assert "background" not in session.working.slots


async def test_critique_needs_a_probe_and_counts_rounds(session, critic, events) -> None:
    assert (await run(session, "critique"))["error"] == "probe_first"
    await run(session, "check")
    await run(session, "probe")
    assert await run(session, "critique", focus="caption") == {"score": 7}
    assert (session.rounds, critic.calls) == (1, [("a neon look", 5, "caption")])
    assert events[-1].kind == "critique"
    await run(session, "write_slot", slot="caption", source="export const C = 1;")
    assert (await run(session, "critique"))["error"] == "probe_first"


async def test_the_fourth_probe_is_over_the_round_limit(session) -> None:
    for _ in range(3):
        await run(session, "check")
        assert (await run(session, "probe"))["ok"]
        await run(session, "critique")
    assert session.rounds == 3
    await run(session, "check")
    assert (await run(session, "probe"))["error"] == "round_limit"


async def test_finish_sets_the_summary(session, events) -> None:
    answer = await run(session, "finish", summary="Done", approximate=["glow"], not_expressible=[])
    assert answer == {"ok": True} and session.finished
    assert session.summary == "Done\nApproximate: glow" and events[-1].kind == "finish"
    assert (await run(session, "finish", summary=3))["error"] == "invalid_arguments"


async def test_save_on_a_clean_copy_is_none(session, service) -> None:
    assert await session.save() is None and service.saved == []
    await run(session, "write_template", patch={"name": "Neon"})
    assert await session.save() == 2 and not session.dirty
    assert service.saved[0].name == "Neon" and service.saved[0].base_revision == 1


class Busy:
    """Raises StyleProbeBusy for the first `times` calls, then answers as the wrapped call."""

    def __init__(self, call, times: int) -> None:
        self.call, self.times, self.calls = call, times, 0

    async def __call__(self, *args):
        from thoth_control_plane.infrastructure.style_sandbox_gateway import StyleProbeBusy

        self.calls += 1
        if self.calls <= self.times:
            raise StyleProbeBusy()
        return await self.call(*args)


@pytest.fixture
def waits() -> list:
    return []


@pytest.fixture
def patient(service, critic, events, waits) -> HarnessSession:
    async def wait(seconds: float) -> None:
        waits.append(seconds)

    working = body(StyleTemplateBody, "export const A = 1;")
    return HarnessSession("ws_a", RUN, service, critic, events.append, working, 1, wait=wait)


async def test_a_busy_check_is_tried_again_with_backoff(patient, service, waits) -> None:
    service.check_slots = Busy(service.check_slots, 2)
    assert (await run(patient, "check"))["ok"] is True
    assert waits == [5, 10] and service.check_slots.calls == 3


async def test_a_busy_probe_uses_one_round(patient, service, waits) -> None:
    await run(patient, "check")
    service.probe_package = Busy(service.probe_package, 1)
    assert (await run(patient, "probe"))["ok"] is True
    assert waits == [5] and patient._probes == 1


async def test_a_sandbox_busy_past_every_try_raises(patient, service, waits) -> None:
    from thoth_control_plane.application.style_harness_tools import BUSY_WAITS
    from thoth_control_plane.infrastructure.style_sandbox_gateway import (
        PROBE_TIMEOUT_SECONDS,
        StyleProbeBusy,
    )

    service.check_slots = Busy(service.check_slots, 99)
    with pytest.raises(StyleProbeBusy):
        await patient.call("check", "{}")
    # At least two probes long (PROBE_TIMEOUT_SECONDS is 200): about 435 s in all.
    assert BUSY_WAITS == (5, 10, 20, 40, 60, 60, 60, 60, 60, 60) and waits == list(BUSY_WAITS)
    assert sum(BUSY_WAITS) >= 2 * PROBE_TIMEOUT_SECONDS
    assert service.check_slots.calls == len(BUSY_WAITS) + 1


async def test_an_unavailable_sandbox_is_not_tried_again(patient, service, waits) -> None:
    from thoth_control_plane.infrastructure.style_sandbox_gateway import StyleProbeUnavailable

    async def down(*args):
        raise StyleProbeUnavailable()

    service.check_slots = down
    with pytest.raises(StyleProbeUnavailable):
        await patient.call("check", "{}")
    assert waits == []


async def test_a_probe_never_adopts_a_revision_a_person_saved_after_the_harness(
    session, service
) -> None:
    # Final review: the harness saves R, a person saves R+1, and the probe must not build R+2.
    await run(session, "write_slot", slot="caption", source="export const C = 1;")
    await run(session, "check")
    update = service.update

    async def then_a_person_saves(ws, template_id, request):
        saved = await update(ws, template_id, request)
        service.revision += 1
        return saved

    service.update = then_a_person_saves
    with pytest.raises(StyleTemplateRefused, match="style_revision_conflict"):
        await session.call("probe", "{}")
    assert service.probed_revisions == [2] and session.revision == 2
