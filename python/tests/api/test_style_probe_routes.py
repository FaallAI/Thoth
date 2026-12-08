"""Check, probe, approve and evidence routes for a style's slots (task 6)."""

from __future__ import annotations

import httpx
import pytest

from tests.api.test_styles_skills_gallery import READER, STYLES, A, B, code, template_body
from tests.application.test_style_probe_service import Sandbox
from thoth_control_plane.api import create_app
from thoth_control_plane.auth.models import Principal
from thoth_control_plane.config import Settings
from thoth_control_plane.infrastructure.media_store import LocalMediaStore
from thoth_control_plane.infrastructure.style_sandbox_gateway import (
    StyleProbeBusy,
    UnavailableStyleSandboxGateway,
)

pytestmark = pytest.mark.asyncio


def build(monkeypatch, tmp_path, gateway, sandbox):
    from thoth_control_plane.api import dependencies

    async def principal(request, authorization):
        workspace, role, scopes = authorization.removeprefix("Bearer ").split(":")
        return Principal(
            "u_" + workspace, workspace, frozenset(scopes.split(",")), "token", role=role
        )

    monkeypatch.setattr(dependencies, "resolve_principal", principal)
    app = create_app(Settings(THOTH_CONTROL_PLANE_API_KEY="test-key"), gateway)
    app.state.style_sandbox_gateway = sandbox
    app.state.media_store = LocalMediaStore(tmp_path)
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


async def made(api) -> str:
    body = template_body(slots={"caption": {"source": "export const A = 1;"}})
    return f"{STYLES}/{(await api.post(STYLES, json=body, headers=A)).json()['template_id']}"


async def test_probe_approve_and_serve_evidence(gateway, monkeypatch, tmp_path) -> None:
    async with build(monkeypatch, tmp_path, gateway, Sandbox()) as api:
        path = await made(api)
        probed = await api.post(f"{path}/slots/caption/probe", headers=A)
        assert probed.status_code == 200, probed.text
        assert probed.json()["slots"]["caption"]["status"] == "probed"
        still = await api.get(f"{path}/slots/caption/probe/still-1.png", headers=READER)
        assert (still.status_code, still.content) == (200, b"png")
        clip = await api.get(f"{path}/slots/caption/probe/clip.mp4", headers=READER)
        assert clip.content == b"mp4"
        approved = await api.post(f"{path}/slots/caption/approve", headers=A)
        assert approved.json()["slots"]["caption"]["status"] == "approved"


async def test_approve_unprobed_is_409(gateway, monkeypatch, tmp_path) -> None:
    async with build(monkeypatch, tmp_path, gateway, Sandbox()) as api:
        answer = await api.post(f"{await made(api)}/slots/caption/approve", headers=A)
    assert (answer.status_code, code(answer)) == (409, "slot_not_probed")


async def test_read_scope_cannot_probe_check_or_approve(gateway, monkeypatch, tmp_path) -> None:
    async with build(monkeypatch, tmp_path, gateway, Sandbox()) as api:
        path = await made(api)
        for url, body in (
            (f"{path}/slots/caption/probe", None),
            (f"{path}/slots/caption/approve", None),
            (f"{path}/check", {"modules": {"caption": "x"}}),
        ):
            assert (await api.post(url, json=body, headers=READER)).status_code == 403


async def test_no_sandbox_answers_503(gateway, monkeypatch, tmp_path) -> None:
    async with build(monkeypatch, tmp_path, gateway, UnavailableStyleSandboxGateway()) as api:
        path = await made(api)
        probe = await api.post(f"{path}/slots/caption/probe", headers=A)
        check = await api.post(f"{path}/check", json={"modules": {"caption": "x"}}, headers=A)
    assert [(r.status_code, code(r)) for r in (probe, check)] == [
        (503, "style_probe_unavailable")
    ] * 2


async def test_busy_sandbox_is_429(gateway, monkeypatch, tmp_path) -> None:
    async with build(monkeypatch, tmp_path, gateway, Sandbox(error=StyleProbeBusy())) as api:
        answer = await api.post(f"{await made(api)}/slots/caption/probe", headers=A)
    assert (answer.status_code, code(answer)) == (429, "style_probe_busy")


async def test_other_workspace_gets_404_everywhere(gateway, monkeypatch, tmp_path) -> None:
    async with build(monkeypatch, tmp_path, gateway, Sandbox()) as api:
        path = await made(api)
        await api.post(f"{path}/slots/caption/probe", headers=A)
        B_W = {"Authorization": "Bearer ws_b:owner:read,write"}
        for method, url in (
            ("POST", f"{path}/slots/caption/probe"),
            ("POST", f"{path}/slots/caption/approve"),
            ("GET", f"{path}/slots/caption/probe/still-0.png"),
        ):
            assert (await api.request(method, url, headers=B_W)).status_code == 404
        assert (
            await api.post(f"{path}/check", json={"modules": {"caption": "x"}}, headers=B)
        ).status_code == 404


async def test_evidence_name_is_a_fixed_set(gateway, monkeypatch, tmp_path) -> None:
    async with build(monkeypatch, tmp_path, gateway, Sandbox()) as api:
        path = await made(api)
        await api.post(f"{path}/slots/caption/probe", headers=A)
        answer = await api.get(f"{path}/slots/caption/probe/..%2F..%2Fsecret", headers=READER)
        other = await api.get(f"{path}/slots/caption/probe/still-9.png", headers=READER)
    assert answer.status_code in (404, 422) and other.status_code == 422


async def test_check_answers_snake_case(gateway, monkeypatch, tmp_path) -> None:
    async with build(monkeypatch, tmp_path, gateway, Sandbox()) as api:
        answer = await api.post(
            f"{await made(api)}/check",
            json={"modules": {"caption": "export const Z = 1;"}},
            headers=A,
        )
    assert answer.status_code == 200
    assert answer.json()["caption"]["preview_js"] == "js"


async def test_check_on_a_revision_gates_that_revisions_approved_slots(
    gateway, monkeypatch, tmp_path
) -> None:
    """Task 8, Ruling N: Studio previews the revision a draft applied, as the render draws it."""
    sandbox = Sandbox()
    async with build(monkeypatch, tmp_path, gateway, sandbox) as api:
        path = await made(api)
        await api.post(f"{path}/slots/caption/probe", headers=A)
        pinned = (await api.post(f"{path}/slots/caption/approve", headers=A)).json()["revision"]
        # A later edit changes the caption, so revision N+1 holds a different, unapproved slot.
        edit = template_body(
            slots={"caption": {"source": "export const B = 2;"}}, base_revision=pinned
        )
        edited = await api.put(path, json=edit, headers=A)
        assert edited.json()["revision"] == pinned + 1, edited.text
        sandbox.calls.clear()

        def check(revision: int, url: str = path, headers=A, body=None):  # type: ignore[no-untyped-def]
            return api.post(
                f"{url}/check", params={"revision": revision}, json=body or {}, headers=headers
            )

        on_pinned = await check(pinned)
        on_latest = await check(pinned + 1)
        unknown = await check(99)
        built_in = await check(1, url=f"{STYLES}/style_a")
        other = await check(pinned, headers=B)
        mixed = await check(pinned, body={"modules": {"caption": "x"}})
        reader = await check(pinned, headers=READER)
    assert on_pinned.status_code == 200, on_pinned.text
    assert on_pinned.json()["caption"]["preview_js"] == "js"
    # The pinned revision's approved source, never the later edit's.
    assert sandbox.calls == [("check", {"caption": "export const A = 1;"})]
    assert (on_latest.status_code, on_latest.json()) == (200, {})  # nothing approved: no gate run
    assert (unknown.status_code, code(unknown)) == (404, "style_not_found")
    assert (built_in.status_code, code(built_in)) == (422, "built_in_style")
    assert other.status_code == 404
    assert (mixed.status_code, code(mixed)) == (422, "check_revision_takes_no_modules")
    assert reader.status_code == 403
