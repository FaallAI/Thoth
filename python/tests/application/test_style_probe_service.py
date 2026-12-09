"""Probe, check and approve a style's slot modules (style harness, phase 1, task 6)."""

from __future__ import annotations

import base64

import pytest

from tests.application.test_style_slot_service import WS, body
from thoth_control_plane.application.styles import (
    StyleNotFound,
    StyleTemplateRefused,
    StyleTemplateService,
)
from thoth_control_plane.domain.style_templates import SlotModule, module_sha256
from thoth_control_plane.infrastructure.media_store import LocalMediaStore
from thoth_control_plane.infrastructure.style_sandbox_gateway import (
    StyleProbeBusy,
    StyleProbeUnavailable,
    UnavailableStyleSandboxGateway,
)
from thoth_control_plane.infrastructure.style_template_repository import (
    MemoryStyleTemplateRepository,
)

SOURCE = "export const A = 1;"
PNG = base64.b64encode(b"png").decode()


class Sandbox:
    def __init__(self, answer=None, error: Exception | None = None) -> None:
        self.answer, self.error, self.calls = answer, error, []

    async def check(self, modules):
        self.calls.append(("check", modules))
        return {
            slot: {"ok": True, "sha256": module_sha256(s), "previewJs": "js"}
            for slot, s in modules.items()
        }

    async def probe(self, modules):
        self.calls.append(("probe", modules))
        if self.error:
            raise self.error
        return self.answer or {
            "ok": True,
            "sha256": {slot: module_sha256(s) for slot, s in modules.items()},
            "clip_mp4_base64": base64.b64encode(b"mp4").decode(),
            "stills_png_base64": [PNG] * 5,
        }


@pytest.fixture
def repo() -> MemoryStyleTemplateRepository:
    return MemoryStyleTemplateRepository()


@pytest.fixture
def media(tmp_path) -> LocalMediaStore:
    return LocalMediaStore(tmp_path)


def make(repo, media, sandbox) -> StyleTemplateService:
    return StyleTemplateService(repo, sandbox, media)


async def created(service) -> str:
    return (await service.create(WS, body())).template_id


async def test_probe_marks_probed_and_stores_evidence(repo, media) -> None:
    sandbox = Sandbox()
    service = make(repo, media, sandbox)
    template_id = await created(service)
    saved = await service.probe_slot(WS, template_id, "caption")
    slot = saved.slots["caption"]
    assert (saved.revision, slot.status) == (2, "probed")
    sha = module_sha256(SOURCE)
    prefix = f"style-probes/{WS}/{sha}/"
    assert slot.probe.clip_location.startswith(prefix) and slot.probe.clip_location.endswith(
        "/clip.mp4"
    )
    assert slot.probe.still_locations[4].endswith("/still-4.png")
    assert media.size(slot.probe.clip_location) == 3
    assert sandbox.calls == [("probe", {"caption": SOURCE})]


async def test_probe_gate_failure_marks_failed_with_errors(repo, media) -> None:
    gate = {
        "caption": {"ok": False, "errors": [{"rule": "no_fetch", "line": 3, "message": "fetch"}]}
    }
    service = make(repo, media, Sandbox({"ok": False, "gate": gate}))
    template_id = await created(service)
    saved = await service.probe_slot(WS, template_id, "caption")
    slot = saved.slots["caption"]
    assert (slot.status, slot.probe) == ("failed", None)
    assert "no_fetch" in slot.gate_errors[0]


@pytest.mark.parametrize("code", ["probe_timeout", "probe_render_failed"])
async def test_probe_render_failure_marks_failed_with_the_code(repo, media, code) -> None:
    service = make(repo, media, Sandbox({"ok": False, "error": code}))
    template_id = await created(service)
    slot = (await service.probe_slot(WS, template_id, "caption")).slots["caption"]
    assert (slot.status, slot.gate_errors) == ("failed", (code,))


async def test_busy_and_unavailable_map_to_their_errors(repo, media) -> None:
    service = make(repo, media, Sandbox(error=StyleProbeBusy()))
    template_id = await created(service)
    with pytest.raises(StyleProbeBusy):
        await service.probe_slot(WS, template_id, "caption")
    with pytest.raises(StyleProbeUnavailable):
        await make(repo, media, UnavailableStyleSandboxGateway()).probe_slot(
            WS, template_id, "caption"
        )


async def test_approve_requires_probed(repo, media) -> None:
    service = make(repo, media, Sandbox())
    template_id = await created(service)
    with pytest.raises(StyleTemplateRefused) as refused:
        await service.approve_slot(WS, template_id, "caption")
    assert (refused.value.code, refused.value.status) == ("slot_not_probed", 409)
    await service.probe_slot(WS, template_id, "caption")
    approved = await service.approve_slot(WS, template_id, "caption")
    assert (approved.revision, approved.slots["caption"].status) == (3, "approved")


async def test_approve_refuses_evidence_of_another_source(repo, media) -> None:
    service = make(repo, media, Sandbox())
    template_id = await created(service)
    await service.probe_slot(WS, template_id, "caption")
    latest = await repo.get(template_id, WS)
    slot = latest.slots["caption"]
    stale = slot.probe.model_copy(
        update={"clip_location": f"style-probes/{WS}/{'0' * 64}/clip.mp4"}
    )
    forged = slot.model_copy(update={"probe": stale})
    await repo.save(WS, latest.model_copy(update={"slots": {"caption": forged}}), latest.revision)
    with pytest.raises(StyleTemplateRefused, match="slot_not_probed"):
        await service.approve_slot(WS, template_id, "caption")


async def test_approve_is_per_workspace(repo, media) -> None:
    service = make(repo, media, Sandbox())
    template_id = await created(service)
    await service.probe_slot(WS, template_id, "caption")
    with pytest.raises(StyleNotFound):
        await service.approve_slot("ws_b", template_id, "caption")
    with pytest.raises(StyleNotFound):
        await service.probe_slot("ws_b", template_id, "caption")


async def test_built_in_and_missing_slot_are_refused(repo, media) -> None:
    service = make(repo, media, Sandbox())
    with pytest.raises(StyleTemplateRefused, match="built_in_style"):
        await service.probe_slot(WS, "style_a", "caption")
    template_id = await created(service)
    with pytest.raises(StyleTemplateRefused, match="slot_not_found"):
        await service.probe_slot(WS, template_id, "heading")


async def test_check_sends_the_given_modules_and_saves_nothing(repo, media) -> None:
    sandbox = Sandbox()
    service = make(repo, media, sandbox)
    template_id = await created(service)
    answer = await service.check_slots(WS, template_id, {"caption": "export const Z = 2;"})
    assert answer["caption"].ok and answer["caption"].preview_js == "js"
    assert (await repo.get(template_id, WS)).revision == 1


async def test_check_answers_only_the_requested_slots(repo, media) -> None:
    class Chatty(Sandbox):
        async def check(self, modules):
            return await super().check(modules) | {"bogus": {"ok": True, "previewJs": "x"}}

    service = make(repo, media, Chatty())
    template_id = await created(service)
    answer = await service.check_slots(WS, template_id, {"caption": "export const Z = 2;"})
    assert list(answer) == ["caption"]


async def test_check_names_the_size_codes(repo, media) -> None:
    service = make(repo, media, Sandbox())
    template_id = await created(service)
    with pytest.raises(StyleTemplateRefused, match="slot_too_large"):
        await service.check_slots(WS, template_id, {"caption": "x" * 20_001})
    big = {s: "x" * 20_000 for s in ("caption", "heading", "emphasis", "transition", "background")}
    with pytest.raises(StyleTemplateRefused, match="style_package_too_large"):
        await service.check_slots(WS, template_id, big)


async def test_evidence_location_is_workspace_scoped_and_fixed(repo, media) -> None:
    service = make(repo, media, Sandbox())
    template_id = await created(service)
    await service.probe_slot(WS, template_id, "caption")
    sha = module_sha256(SOURCE)
    found = await service.evidence_location(WS, template_id, "caption", "still-2.png")
    assert found.startswith(f"style-probes/{WS}/{sha}/") and found.endswith("/still-2.png")
    with pytest.raises(StyleNotFound):
        await service.evidence_location("ws_b", template_id, "caption", "still-2.png")
    with pytest.raises(StyleNotFound):
        await service.evidence_location(WS, template_id, "caption", "../../etc/passwd")


@pytest.mark.parametrize(
    ("status", "error"),
    [(429, StyleProbeBusy), (500, StyleProbeUnavailable), (404, StyleProbeUnavailable)],
)
async def test_http_gateway_maps_failures(status, error) -> None:
    import httpx

    from thoth_control_plane.infrastructure.style_sandbox_gateway import HttpStyleSandboxGateway

    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.headers["authorization"])
        return httpx.Response(status, json={"code": "x"})

    gateway = HttpStyleSandboxGateway(
        base_url="http://sandbox:1", credential="s3cret", transport=httpx.MockTransport(handler)
    )
    with pytest.raises(error):
        await gateway.probe({"caption": SOURCE})
    assert seen == ["Bearer s3cret"]


async def test_http_gateway_returns_the_probe_answer() -> None:
    import httpx

    from thoth_control_plane.infrastructure.style_sandbox_gateway import HttpStyleSandboxGateway

    transport = httpx.MockTransport(
        lambda r: httpx.Response(200, json={"ok": False, "error": "probe_timeout"})
    )
    gateway = HttpStyleSandboxGateway(
        base_url="http://sandbox:1", credential="k", transport=transport
    )
    assert await gateway.probe({"caption": SOURCE}) == {"ok": False, "error": "probe_timeout"}


async def test_reprobe_after_another_slot_changes_keeps_the_first_evidence(repo, media) -> None:
    from thoth_control_plane.application.styles import UpdateStyleTemplateRequest

    service = make(repo, media, Sandbox())
    template_id = await created(service)
    first = (await service.probe_slot(WS, template_id, "caption")).slots["caption"].probe
    original = media.size(first.clip_location)
    sandbox = Sandbox(
        {
            "ok": True,
            "clip_mp4_base64": base64.b64encode(b"other-mp4").decode(),
            "stills_png_base64": [base64.b64encode(b"other").decode()] * 5,
        }
    )
    service = make(repo, media, sandbox)
    update = body(UpdateStyleTemplateRequest, base_revision=2).model_copy(
        update={
            "slots": {
                "caption": {"source": SOURCE},
                "heading": {"source": "export const H = 1;"},
            }
        }
    )
    await service.update(
        WS,
        template_id,
        UpdateStyleTemplateRequest.model_validate(
            update.model_dump() | {"base_revision": 2}, strict=False
        ),
    )
    second = (await service.probe_slot(WS, template_id, "caption")).slots["caption"].probe
    assert second.clip_location != first.clip_location
    assert set(second.still_locations).isdisjoint(first.still_locations)
    assert media.size(first.clip_location) == original == 3


async def test_probe_package_probes_once_and_each_slot_is_approvable(repo, media) -> None:
    sandbox = Sandbox()
    service = make(repo, media, sandbox)
    template_id = await created(service)
    stored = await repo.get(template_id, WS)
    slots = {
        n: SlotModule(
            source=f"export const {n} = 1;", sha256=module_sha256(f"export const {n} = 1;")
        )
        for n in ("caption", "heading", "emphasis")
    }
    await repo.save(WS, stored.model_copy(update={"slots": slots}), stored.revision)
    saved = await service.probe_package(WS, template_id)
    assert [c[0] for c in sandbox.calls] == ["probe"] and len(sandbox.calls[0][1]) == 3
    assert {m.status for m in saved.slots.values()} == {"probed"}
    assert len({m.probe.clip_location for m in saved.slots.values()}) == 1
    assert len(await service.probe_stills(WS, template_id)) == 5
    for name in slots:
        assert (await service.approve_slot(WS, template_id, name)).slots[name].status == "approved"


async def test_an_edited_slot_is_no_longer_approvable_after_a_package_probe(repo, media) -> None:
    service = make(repo, media, Sandbox())
    template_id = await created(service)
    await service.probe_package(WS, template_id)
    latest = await repo.get(template_id, WS)
    edited = SlotModule(source="export const B = 2;", sha256=module_sha256("export const B = 2;"))
    await repo.save(WS, latest.model_copy(update={"slots": {"caption": edited}}), latest.revision)
    with pytest.raises(StyleTemplateRefused, match="slot_not_probed"):
        await service.approve_slot(WS, template_id, "caption")
    # Evidence copied onto a slot whose source differs does not pass either.
    forged = edited.model_copy(update={"status": "probed", "probe": latest.slots["caption"].probe})
    latest = await repo.get(template_id, WS)
    await repo.save(WS, latest.model_copy(update={"slots": {"caption": forged}}), latest.revision)
    with pytest.raises(StyleTemplateRefused, match="slot_not_probed"):
        await service.approve_slot(WS, template_id, "caption")


async def test_package_probe_failures_follow_the_slot_rules(repo, media) -> None:
    gate = {"caption": {"ok": False, "errors": [{"rule": "no_fetch", "line": 1, "message": "x"}]}}
    service = make(repo, media, Sandbox({"ok": False, "gate": gate}))
    template_id = await created(service)
    slot = (await service.probe_package(WS, template_id)).slots["caption"]
    assert slot.status == "failed" and "no_fetch" in slot.gate_errors[0]
    service = make(repo, media, Sandbox({"ok": False, "error": "probe_timeout"}))
    slot = (await service.probe_package(WS, template_id)).slots["caption"]
    assert (slot.status, slot.gate_errors) == ("failed", ("probe_timeout",))


async def _person_saves(repo, template_id: str) -> int:
    latest = await repo.get(template_id, WS)
    edited = SlotModule(source="export const P = 1;", sha256=module_sha256("export const P = 1;"))
    saved = await repo.save(
        WS, latest.model_copy(update={"slots": {"caption": edited}}), latest.revision
    )
    return saved.revision


async def test_a_package_probe_refuses_a_revision_someone_else_saved(repo, media) -> None:
    # Final review: the harness saved R, a person saved R+1, then the harness probed R.
    sandbox = Sandbox()
    service = make(repo, media, sandbox)
    template_id = await created(service)
    harness = (await repo.get(template_id, WS)).revision
    person = await _person_saves(repo, template_id)
    with pytest.raises(StyleTemplateRefused, match="style_revision_conflict"):
        await service.probe_package(WS, template_id, harness)
    stored = await repo.get(template_id, WS)
    assert stored.revision == person and stored.slots["caption"].source == "export const P = 1;"
    assert stored.slots["caption"].status == "draft" and sandbox.calls == []


async def test_a_save_during_the_package_probe_is_not_overwritten(repo, media) -> None:
    sandbox = Sandbox()
    service = make(repo, media, sandbox)
    template_id = await created(service)
    harness = (await repo.get(template_id, WS)).revision
    probe = sandbox.probe

    async def person_saves_meanwhile(modules):
        answer = await probe(modules)
        await _person_saves(repo, template_id)
        return answer

    sandbox.probe = person_saves_meanwhile
    with pytest.raises(StyleTemplateRefused, match="style_revision_conflict"):
        await service.probe_package(WS, template_id, harness)
    stored = await repo.get(template_id, WS)
    assert stored.revision == harness + 1 and stored.slots["caption"].status == "draft"


async def test_a_package_probe_without_a_revision_probes_the_latest(repo, media) -> None:
    service = make(repo, media, Sandbox())
    template_id = await created(service)
    person = await _person_saves(repo, template_id)
    saved = await service.probe_package(WS, template_id)
    assert saved.revision == person + 1 and saved.slots["caption"].status == "probed"
