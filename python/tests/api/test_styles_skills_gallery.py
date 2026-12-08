"""Workspace templates, skills and the gallery over HTTP (spec 2026-11-29, 5).

One workspace never reads or changes another's templates or skills; nothing reaches the
gallery without its creator's yes; the public gallery never names a workspace.
"""

from __future__ import annotations

from typing import Any

import httpx
import pytest

from tests.sqlite_support import sqlite_engine
from thoth_control_plane.api import create_app
from thoth_control_plane.auth.models import Principal
from thoth_control_plane.config import Settings
from thoth_control_plane.domain.style_generate import StyleGenerateOutput
from thoth_control_plane.domain.style_templates import BUILT_IN_STYLES
from thoth_control_plane.infrastructure.skills_store import GalleryStore, SkillStore
from thoth_control_plane.infrastructure.source_account_models import Base

pytestmark = pytest.mark.asyncio

STYLES = "/api/v1/styles"
SKILLS = "/api/v1/skills"
GALLERY = "/api/v1/gallery"
REQUESTS = "/api/v1/gallery/publish-requests"
CANDIDATES = "/api/v1/admin/gallery/candidates"

#: Bearer <workspace>:<role>:<scopes>; ws_bootstrap owners are platform admins.
A = {"Authorization": "Bearer ws_a:owner:read,write"}
A_MEMBER = {"Authorization": "Bearer ws_a:member:read,write"}
B = {"Authorization": "Bearer ws_b:owner:read,write"}
ADMIN = {"Authorization": "Bearer ws_bootstrap:owner:read,write,admin"}
READER = {"Authorization": "Bearer ws_a:owner:read"}


def template_body(name: str = "Radio Malam", **changes: Any) -> dict[str, Any]:
    body = BUILT_IN_STYLES["style_a"].model_dump(
        mode="json",
        exclude={"template_id", "revision", "origin", "source_gallery_id", "authored_by"},
    )
    body.pop("source_gallery_version", None)
    body.pop("creator_credit", None)
    return body | {"name": name} | changes


SKILL_MD = """---
name: Calm News
description: Steady delivery
targets: [narration_script, planner]
---
Write firm, short sentences.
"""


class Projects:
    def get(self, project_id: str, workspace_id: str) -> object | None:
        return object() if (project_id, workspace_id) == ("project_001", "ws_a") else None


class Preferences:
    async def get_preference(self, project_id: str, stage_id: str) -> Any:
        return type("P", (), {"provider_id": "novita", "model_id": "m1"})()


class Generate:
    def __init__(self) -> None:
        self.calls = 0

    async def generate(self, request: Any) -> StyleGenerateOutput:
        self.calls += 1
        answer = BUILT_IN_STYLES["style_b"].model_dump(mode="json") | {"name": "Generated"}
        return StyleGenerateOutput(data=answer)


@pytest.fixture
def app(gateway, monkeypatch):
    from thoth_control_plane.api import dependencies

    async def principal(request, authorization):
        workspace, role, scopes = authorization.removeprefix("Bearer ").split(":")
        return Principal(
            "u_" + workspace, workspace, frozenset(scopes.split(",")), "token", role=role
        )

    monkeypatch.setattr(dependencies, "resolve_principal", principal)
    built = create_app(Settings(THOTH_CONTROL_PLANE_API_KEY="test-key"), gateway)
    engine = sqlite_engine()
    Base.metadata.create_all(engine)
    built.state.skill_store = SkillStore(engine)
    built.state.gallery_store = GalleryStore(engine)
    built.state.project_store = Projects()
    built.state.prompt_proposal_service = Preferences()
    built.state.style_generate_gateway = Generate()
    return built


@pytest.fixture
def api(app) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


def code(response: httpx.Response) -> Any:
    detail = response.json().get("detail")
    return detail.get("code") if isinstance(detail, dict) else detail


# --- workspace templates ----------------------------------------------------------------------


async def test_a_template_is_made_edited_and_archived_in_its_workspace(api) -> None:
    async with api:
        listed = (await api.get(STYLES, headers=A)).json()
        assert [(s["template_id"], s["editable"]) for s in listed] == [
            ("style_a", False),
            ("style_b", False),
        ]
        made = await api.post(STYLES, json=template_body(), headers=A)
        assert made.status_code == 201, made.text
        mine = made.json()
        assert (mine["origin"], mine["revision"], mine["editable"]) == ("custom", 1, True)
        assert mine["template_id"].startswith("tpl_")
        path = f"{STYLES}/{mine['template_id']}"

        assert (await api.get(path, headers=B)).status_code == 404
        saved = await api.put(
            path, json=template_body("Radio Pagi") | {"base_revision": 1}, headers=A
        )
        assert (saved.status_code, saved.json()["revision"]) == (200, 2)
        stale = await api.put(path, json=template_body() | {"base_revision": 1}, headers=A)
        assert (stale.status_code, code(stale)) == (409, "style_revision_conflict")
        theirs = await api.put(path, json=template_body() | {"base_revision": 2}, headers=B)
        assert theirs.status_code == 404

        assert (await api.delete(path, headers=B)).status_code == 404
        gone = await api.delete(path, headers=A)
        assert gone.status_code == 204 and gone.content == b""
        assert [s["template_id"] for s in (await api.get(STYLES, headers=A)).json()] == [
            "style_a",
            "style_b",
        ]


async def test_a_built_in_template_is_only_duplicated(api) -> None:
    async with api:
        copy = await api.post(f"{STYLES}/style_b/duplicate", headers=A)
        assert copy.status_code == 201
        body = copy.json()
        assert (body["origin"], body["name"], body["editable"]) == ("custom", "Style B copy", True)
        assert body["narration"] == BUILT_IN_STYLES["style_b"].model_dump(mode="json")["narration"]
        edit = await api.put(
            f"{STYLES}/style_b", json=template_body() | {"base_revision": 2}, headers=A
        )
        assert (edit.status_code, code(edit)) == (422, "built_in_style")
        delete = await api.delete(f"{STYLES}/style_a", headers=A)
        assert (delete.status_code, code(delete)) == (422, "built_in_style")
        assert (await api.get(f"{STYLES}/style_a", headers=B)).json()["name"] == "Style A"


async def test_an_invalid_template_is_refused(api) -> None:
    async with api:
        incomplete = template_body()
        incomplete["beats"].pop("outro")
        refused = await api.post(STYLES, json=incomplete, headers=A)
    assert refused.status_code == 422


async def test_a_prompt_generates_an_unsaved_template_for_the_callers_project(app, api) -> None:
    async with api:
        made = await api.post(
            f"{STYLES}/generate",
            json={"project_id": "project_001", "prompt": "Berita malam yang tenang"},
            headers=A,
        )
        foreign = await api.post(
            f"{STYLES}/generate", json={"project_id": "project_001", "prompt": "x"}, headers=B
        )
        listed = (await api.get(STYLES, headers=A)).json()
    assert made.status_code == 200, made.text
    assert made.json()["template"]["origin"] == "prompt"
    assert made.json()["template"]["name"] == "Generated"
    assert len(listed) == 2  # unsaved until POST /styles
    assert (foreign.status_code, code(foreign)) == (404, "project_not_found")
    assert app.state.style_generate_gateway.calls == 1


async def test_a_read_only_token_never_writes_a_template(api) -> None:
    async with api:
        assert (await api.get(STYLES, headers=READER)).status_code == 200
        assert (await api.post(STYLES, json=template_body(), headers=READER)).status_code == 403


# --- skills -----------------------------------------------------------------------------------


async def test_a_skill_round_trip_stays_in_its_workspace(api) -> None:
    async with api:
        made = await api.post(
            SKILLS,
            json={
                "name": "Hook Rules",
                "instructions": "Open with the claim.",
                "targets": ["planner"],
            },
            headers=A,
        )
        assert made.status_code == 201, made.text
        skill = made.json()
        assert (skill["slug"], skill["enabled"], skill["revision"]) == ("hook-rules", True, 1)
        path = f"{SKILLS}/{skill['skill_id']}"

        again = await api.post(
            SKILLS, json={"name": "Hook Rules", "instructions": "Again."}, headers=A
        )
        assert (again.status_code, code(again)) == (409, "skill_duplicate")
        bad = await api.post(
            SKILLS, json={"name": "X", "instructions": "y", "targets": ["run_shell"]}, headers=A
        )
        assert bad.status_code == 422

        read = (await api.get(path, headers=A)).json()
        assert read["markdown"].startswith("---\nname: Hook Rules\n")
        assert (await api.get(path, headers=B)).status_code == 404
        assert (await api.get(SKILLS, headers=B)).json() == []

        off = await api.patch(path, json={"enabled": False}, headers=A)
        assert (off.status_code, off.json()["enabled"], off.json()["revision"]) == (200, False, 2)
        assert (await api.get(SKILLS, params={"target": "planner"}, headers=A)).json()[0][
            "enabled"
        ] is False
        assert (await api.patch(path, json={"enabled": True}, headers=B)).status_code == 404

        assert (await api.delete(path, headers=B)).status_code == 404
        gone = await api.delete(path, headers=A)
        assert gone.status_code == 204 and gone.content == b""
        assert (await api.get(SKILLS, headers=A)).json() == []


async def test_a_skill_md_is_imported(api) -> None:
    async with api:
        made = await api.post(f"{SKILLS}/import", json={"markdown": SKILL_MD}, headers=A)
        broken = await api.post(f"{SKILLS}/import", json={"markdown": "no frontmatter"}, headers=A)
    assert made.status_code == 201
    assert (made.json()["slug"], made.json()["targets"]) == (
        "calm-news",
        ["narration_script", "planner"],
    )
    assert (broken.status_code, code(broken)) == (422, "invalid_skill")


async def test_a_full_workspace_refuses_the_fifty_first_skill(app, api) -> None:
    from thoth_control_plane.domain.skills import SkillDraft

    for n in range(50):
        app.state.skill_store.create(
            "ws_a", SkillDraft(name=f"S {n}", slug=f"s-{n}", instructions="x")
        )
    async with api:
        full = await api.post(SKILLS, json={"name": "One more", "instructions": "x"}, headers=A)
    assert (full.status_code, code(full)) == (422, "skill_limit")


# --- gallery and creator approval -------------------------------------------------------------


async def _skill(api: httpx.AsyncClient, headers: dict[str, str]) -> dict[str, Any]:
    made = await api.post(f"{SKILLS}/import", json={"markdown": SKILL_MD}, headers=headers)
    return made.json()


def _request(skill: dict[str, Any], workspace: str = "ws_a") -> dict[str, Any]:
    return {
        "kind": "skill",
        "source_workspace_id": workspace,
        "source_item_id": skill["skill_id"],
        "proposed_credit": "@kreator",
        "note": "Lovely tone",
    }


async def test_a_customer_skill_reaches_the_gallery_only_after_its_creator_approves(api) -> None:
    async with api:
        skill = await _skill(api, A)
        refused = await api.post(REQUESTS, json=_request(skill), headers=A)
        assert refused.status_code == 403  # only a platform admin asks

        asked = await api.post(REQUESTS, json=_request(skill), headers=ADMIN)
        assert asked.status_code == 201, asked.text
        pending = asked.json()
        assert pending["status"] == "pending"
        assert (await api.get(GALLERY, headers=B)).json() == []
        assert [r["request_id"] for r in (await api.get(REQUESTS, headers=A)).json()] == [
            pending["request_id"]
        ]
        assert (await api.get(REQUESTS, headers=B)).json() == []

        decide = f"{REQUESTS}/{pending['request_id']}/decide"
        assert (await api.post(decide, json={"decision": "approve"}, headers=B)).status_code == 404
        member = await api.post(decide, json={"decision": "approve"}, headers=A_MEMBER)
        assert member.status_code == 403
        approved = await api.post(
            decide, json={"decision": "approve", "creator_credit": "@Kreator ID"}, headers=A
        )
        assert approved.status_code == 200, approved.text
        assert approved.json()["status"] == "approved"
        twice = await api.post(decide, json={"decision": "decline"}, headers=A)
        assert (twice.status_code, code(twice)) == (409, "publish_request_decided")

        (item,) = (await api.get(GALLERY, headers=B)).json()
        assert "source_workspace_id" not in item and "workspace_id" not in item
        assert (item["kind"], item["creator_credit"], item["version"]) == (
            "skill",
            "@Kreator ID",
            1,
        )

        installed = await api.post(f"{GALLERY}/{item['gallery_id']}/install", headers=B)
        assert installed.status_code == 201
        skill_b = installed.json()["skill"]
        assert (skill_b["origin"], skill_b["creator_credit"], skill_b["source_gallery_id"]) == (
            "gallery",
            "@Kreator ID",
            item["gallery_id"],
        )
        assert [s["slug"] for s in (await api.get(SKILLS, headers=B)).json()] == ["calm-news"]


async def test_a_declined_request_publishes_nothing(api) -> None:
    async with api:
        skill = await _skill(api, A)
        pending = (await api.post(REQUESTS, json=_request(skill), headers=ADMIN)).json()
        declined = await api.post(
            f"{REQUESTS}/{pending['request_id']}/decide", json={"decision": "decline"}, headers=A
        )
        assert declined.json()["status"] == "declined"
        assert (await api.get(GALLERY, headers=A)).json() == []


async def test_an_admin_publishes_their_own_template_at_once(api) -> None:
    async with api:
        mine = (await api.post(STYLES, json=template_body("Admin News"), headers=ADMIN)).json()
        published = await api.post(
            REQUESTS,
            json={
                "kind": "style_template",
                "source_workspace_id": "ws_bootstrap",
                "source_item_id": mine["template_id"],
                "proposed_credit": "Thoth",
            },
            headers=ADMIN,
        )
        assert (published.status_code, published.json()["status"]) == (201, "approved")
        (item,) = (await api.get(GALLERY, params={"kind": "style_template"}, headers=A)).json()
        assert item["name"] == "Admin News"
        assert (await api.get(GALLERY, params={"kind": "skill"}, headers=A)).json() == []

        installed = await api.post(f"{GALLERY}/{item['gallery_id']}/install", headers=A)
        template = installed.json()["template"]
        assert (template["origin"], template["creator_credit"], template["editable"]) == (
            "gallery",
            "Thoth",
            True,
        )
        assert template["template_id"] != mine["template_id"]


async def test_a_built_in_template_cannot_be_requested(api) -> None:
    async with api:
        refused = await api.post(
            REQUESTS,
            json={
                "kind": "style_template",
                "source_workspace_id": "ws_a",
                "source_item_id": "style_a",
                "proposed_credit": "x",
            },
            headers=ADMIN,
        )
    assert refused.status_code == 404


async def test_only_a_platform_admin_browses_the_candidates(api) -> None:
    async with api:
        await _skill(api, A)
        await api.post(STYLES, json=template_body("B's Own"), headers=B)
        assert (await api.get(CANDIDATES, headers=A)).status_code == 403
        listed = (await api.get(CANDIDATES, headers=ADMIN)).json()
    assert sorted((c["kind"], c["source_workspace_id"], c["name"]) for c in listed) == [
        ("skill", "ws_a", "Calm News"),
        ("style_template", "ws_b", "B's Own"),
    ]


# --- Codex review of master..5ccfcd4f ---------------------------------------------------------

#: A bootstrap owner whose token lacks the admin scope.
BOOTSTRAP_READER = {"Authorization": "Bearer ws_bootstrap:owner:read"}


async def test_a_bootstrap_owner_without_the_admin_scope_sees_only_its_own_requests(api) -> None:
    async with api:
        theirs = await _skill(api, A)
        mine = await _skill(api, ADMIN)
        asked = await api.post(REQUESTS, json=_request(theirs), headers=ADMIN)
        assert asked.status_code == 201
        own = await api.post(REQUESTS, json=_request(mine, "ws_bootstrap"), headers=ADMIN)
        assert own.status_code == 201

        listed = (await api.get(REQUESTS, headers=BOOTSTRAP_READER)).json()
        everything = (await api.get(REQUESTS, headers=ADMIN)).json()
    assert [r["source_workspace_id"] for r in listed] == ["ws_bootstrap"]
    assert sorted(r["source_workspace_id"] for r in everything) == ["ws_a", "ws_bootstrap"]


async def test_a_blank_proposed_credit_is_refused_not_a_server_error(api) -> None:
    async with api:
        skill = await _skill(api, A)
        blank = await api.post(
            REQUESTS, json=_request(skill) | {"proposed_credit": "   "}, headers=ADMIN
        )
    assert blank.status_code == 422


async def test_a_blank_creator_credit_falls_back_to_the_proposed_one(api) -> None:
    async with api:
        skill = await _skill(api, A)
        pending = (await api.post(REQUESTS, json=_request(skill), headers=ADMIN)).json()
        approved = await api.post(
            f"{REQUESTS}/{pending['request_id']}/decide",
            json={"decision": "approve", "creator_credit": "   "},
            headers=A,
        )
        assert approved.status_code == 200, approved.text
        (item,) = (await api.get(GALLERY, headers=B)).json()
    assert item["creator_credit"] == "@kreator"


async def test_a_published_skill_drops_a_private_template_but_keeps_a_built_in(api) -> None:
    async with api:
        names = {"tpl_" + "a" * 24: "Private Tie", "style_b": "Built In Tie"}
        for template_id, name in names.items():
            made = await api.post(
                SKILLS,
                json={"name": name, "instructions": "x", "template_id": template_id},
                headers=ADMIN,
            )
            assert made.status_code == 201, made.text
            published = await api.post(
                REQUESTS,
                json=_request(made.json(), "ws_bootstrap"),
                headers=ADMIN,
            )
            assert published.json()["status"] == "approved"
        items = (await api.get(GALLERY, params={"kind": "skill"}, headers=B)).json()
    assert {i["name"]: i["payload"]["template_id"] for i in items} == {
        "Private Tie": None,
        "Built In Tie": "style_b",
    }
