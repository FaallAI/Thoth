"""Custom templates and installed skills at every AI seam (spec 2026-11-29, 4.1 and 4.3).

A workspace's own `tpl_*` template, archived or not, narrates, voices, plans, previews and
starts Prompt Lab like a built-in one; enabled skills reach the script, planner and Story Assist
prompts before the fact rules and answer contracts, within their budgets.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import httpx
import pytest

from tests.activities.test_narration_activities import (
    STEP,
    _stabilities,
    narrate_once,
    run,
    styled_ports,
)
from tests.api.open_projects import OPEN_PROJECTS
from tests.api.test_edit_documents import MemoryEditDocumentRepository
from tests.api.test_narrations import Gateway as NarrationGateway
from tests.api.test_narrations import Preferences as NarrationPreferences
from tests.api.test_narrations import Store as NarrationStore
from tests.domain.edit_document_v2_fixtures import document_with_every_clip_kind
from thoth_control_plane.activities.narration import NarrationActivities
from thoth_control_plane.api import create_app
from thoth_control_plane.application.narration_script import ANSWER_CONTRACT, SOURCE_RULES
from thoth_control_plane.application.narrations import NarrationService
from thoth_control_plane.application.prompt_lab import (
    PromptLabService,
    PromptLabStoreUnavailable,
    PromptStageNotRegistered,
)
from thoth_control_plane.application.story_assist import ANSWER_CONTRACT as ASSIST_CONTRACT
from thoth_control_plane.application.story_assist import StoryAssistService
from thoth_control_plane.config import Settings
from thoth_control_plane.domain.edit_document_v2 import AppliedStyle, EditDocumentV2
from thoth_control_plane.domain.narration import (
    NarrationScript,
    NarrationScriptInput,
    NarrationState,
    ScriptBeat,
)
from thoth_control_plane.domain.skills import WorkspaceSkill
from thoth_control_plane.domain.style_templates import BUILT_IN_STYLES, DeliveryRules
from thoth_control_plane.infrastructure.style_template_repository import (
    MemoryStyleTemplateRepository,
)

NOW = datetime(2026, 11, 29, 12, 0, tzinfo=UTC)
TPL = "tpl_" + "c" * 24
STARTER = "CUSTOM STARTER: tulis seperti penyiar radio malam."
AUTH = {"Authorization": "Bearer test-key"}
DOC = "/api/v1/projects/project_001/edit-documents/edoc_abc123"


def custom_template() -> Any:
    base = BUILT_IN_STYLES["style_a"]
    return base.model_copy(
        update={
            "template_id": TPL,
            "name": "Radio Malam",
            "revision": 1,
            "origin": "custom",
            "narration": base.narration.model_copy(
                update={
                    "starter": STARTER,
                    "target_seconds": 40,
                    "delivery": DeliveryRules(stability=0.31),
                }
            ),
        }
    )


def styles(workspace: str = "ws_one", archived: bool = False) -> MemoryStyleTemplateRepository:
    repository = MemoryStyleTemplateRepository()
    run(repository.save(workspace, custom_template(), base_revision=None))
    if archived:
        run(repository.archive(workspace, TPL))
    return repository


def skill(slug: str, target: str, text: str) -> WorkspaceSkill:
    return WorkspaceSkill(
        skill_id=f"skl_{slug:0<24}",
        slug=slug,
        name=slug.title(),
        targets=[target],  # type: ignore[list-item]
        instructions=text,
        revision=1,
        created_at=NOW,
        updated_at=NOW,
    )


class Skills:
    """The SkillStore read the AI stages make; `down` raises like an unreachable database."""

    def __init__(self, *skills: WorkspaceSkill, down: bool = False) -> None:
        self.skills = skills
        self.down = down
        self.asked: list[tuple[str, str]] = []

    def list_active_for_target(self, workspace_id: str, target: str) -> list[WorkspaceSkill]:
        self.asked.append((workspace_id, target))
        if self.down:
            raise RuntimeError("database down")
        return [s for s in self.skills if target in s.targets]


def script_system(built: Any, seen: dict[str, Any]) -> str:
    run(NarrationActivities(built).write_script(NarrationScriptInput(**STEP.model_dump())))
    return seen["provider_requests"][-1]["system"]


# --- custom templates in the narration activities --------------------------------------------


@pytest.mark.parametrize("archived", [False, True])
def test_a_custom_template_writes_the_script_in_its_own_voice(archived: bool) -> None:
    built, seen = styled_ports(TPL)
    built.style_templates = styles(archived=archived)

    system = script_system(built, seen)

    assert STARTER in system
    assert seen["store"].script is not None


def test_a_custom_template_is_resolved_in_its_own_workspace_only() -> None:
    built, seen = styled_ports(TPL, workspace="ws_two")
    built.style_templates = styles("ws_one")

    assert STARTER not in script_system(built, seen)  # ws_two narrates unstyled


def test_a_custom_template_voices_with_its_own_stability() -> None:
    built, seen = styled_ports(TPL)
    built.style_templates = styles(archived=True)

    assert set(_stabilities(built, seen)) == {0.31}


class Planner:
    def __init__(self) -> None:
        self.kwargs: list[dict[str, Any]] = []

    async def plan(self, project_id, document_id, document, materials, voices, band=None, **kw):  # type: ignore[no-untyped-def]
        self.kwargs.append(kw)
        return None


def test_a_custom_planned_template_asks_the_planner_with_its_skills() -> None:
    built, seen = styled_ports(TPL)
    built.style_templates = styles()
    built.planner = Planner()
    built.skills = Skills(skill("cutaways", "planner", "Cut to the crowd on every number."))

    narrate_once(built, seen)

    (kwargs,) = built.planner.kwargs
    assert kwargs == {"skill_notes": "### Skill: Cutaways\nCut to the crowd on every number."}


def test_a_planner_without_skills_is_asked_as_before() -> None:
    built, seen = styled_ports(TPL)
    built.style_templates = styles()
    built.planner = Planner()

    narrate_once(built, seen)

    assert built.planner.kwargs == [{}]


# --- skills in the script prompt --------------------------------------------------------------


def test_active_script_skills_sit_before_the_fact_rules_and_the_contract() -> None:
    built, seen = styled_ports()
    built.skills = Skills(
        skill("radio-tone", "narration_script", "Sapa pendengar di awal."),
        skill("planner-only", "planner", "Never in the script."),
    )

    system = script_system(built, seen)

    block = "## Installed Workspace Skills\n### Skill: Radio-Tone\nSapa pendengar di awal."
    assert block in system and "Never in the script." not in system
    assert system.index(block) < system.index(SOURCE_RULES) < system.index(ANSWER_CONTRACT)
    assert built.skills.asked == [("ws_one", "narration_script")]


def test_no_skill_leaves_the_script_prompt_byte_identical() -> None:
    plain, plain_seen = styled_ports()
    empty, empty_seen = styled_ports()
    empty.skills = Skills()

    assert script_system(empty, empty_seen) == script_system(plain, plain_seen)


def test_a_skill_store_outage_still_writes_the_script(caplog: pytest.LogCaptureFixture) -> None:
    built, seen = styled_ports()
    built.skills = Skills(down=True)

    with caplog.at_level("WARNING"):
        system = script_system(built, seen)

    assert "Installed Workspace Skills" not in system and seen["store"].script is not None
    assert any("skills unavailable" in record.message for record in caplog.records)


# --- the planner model ------------------------------------------------------------------------


async def test_the_planner_reads_skill_notes_between_its_rules_and_its_answer_shape() -> None:
    # Codex review (2026-11-29): the skills sit between the rules and "Return JSON only:".
    from tests.assembly.test_planner_model import GOOD, Recorder, answer, model
    from tests.assembly.test_planner_model import ask as ask_model
    from thoth_control_plane.assembly.adapters.planner_model import (
        ANSWER_CONTRACT,
        PLANNER_RULES,
        SYSTEM_PROMPT,
    )

    assert f"{PLANNER_RULES}\n\n{ANSWER_CONTRACT}" == SYSTEM_PROMPT
    assert "Return JSON only:" in ANSWER_CONTRACT and "Return JSON only:" not in PLANNER_RULES
    plain = Recorder([answer(GOOD)])
    await ask_model(model(plain))
    assert plain.bodies[0]["messages"][0]["content"] == SYSTEM_PROMPT

    noted = Recorder([answer(GOOD)])
    planner = model(noted)
    await planner.ask(*_ask_args(), skill_notes="### Skill: Crowd\nCut to the crowd.")
    system = noted.bodies[0]["messages"][0]["content"]
    assert system == (
        f"{PLANNER_RULES}\n\n## Installed Workspace Skills\n### Skill: Crowd\n"
        f"Cut to the crowd.\n\n{ANSWER_CONTRACT}"
    )
    assert system.index("### Skill: Crowd") < system.index("Return JSON only:")


def _ask_args() -> tuple[Any, ...]:
    from tests.assembly.test_planner_model import CARD_IDS, PHRASES, SHEETS, SHOT_IDS

    return ("SOURCES: ...", SHEETS, b"cards", "[main] ...", PHRASES, SHOT_IDS, CARD_IDS)


async def test_the_planner_forwards_skill_notes_to_its_model_only_when_given() -> None:
    from tests.assembly.test_planner_service import Model, Store, planner, voice
    from tests.assembly.test_planner_service import make as plan_with
    from thoth_control_plane.assembly.adapters.planner_model import PhraseAnswer

    class Noting(Model):
        async def ask(self, *args, skill_notes: str = ""):  # type: ignore[no-untyped-def]
            self.notes = skill_notes
            return await super().ask(*args)

    voices = [voice("main", "Rocky kena semprot warga hari ini")]
    noting = Noting([PhraseAnswer("P1", ["S3"], "C1", "terlihat")])
    from tests.assembly.test_planner_service import DOC as PLAN_DOC
    from tests.assembly.test_planner_service import MATERIALS, draft

    await planner(Store(), noting).plan(
        "project_001", PLAN_DOC, draft(), MATERIALS, voices, skill_notes="### Skill: X\nY"
    )
    assert noting.notes == "### Skill: X\nY"
    assert await plan_with(Store(), Model(), voices) is not None  # an old model, no notes


# --- Story Assist -----------------------------------------------------------------------------


def assist(prompt: str | None, skills: Skills | None) -> tuple[StoryAssistService, Any]:
    from tests.application.test_story_assist import (
        Documents,
        Gateway,
        Preferences,
        Prompts,
        answer,
        context,
    )

    gateway = Gateway(answer("Asap Kalteng makin parah"))
    service = StoryAssistService(
        documents=Documents(),
        preferences=Preferences(),
        prompts=Prompts(prompt),
        context=context,
        gateway=gateway,
        skills=skills,
    )
    return service, gateway


async def _propose(service: StoryAssistService, workspace_id: str | None) -> None:
    from tests.application.test_story_assist import ask

    await service.propose("project_001", "edoc_abc123", ask("clip_hook"), workspace_id)


async def test_story_assist_reads_the_workspace_skills_before_its_contract() -> None:
    skills = Skills(skill("short-hooks", "story_assist", "Pakai kata kerja aktif."))
    service, gateway = assist(None, skills)

    await _propose(service, "ws_one")

    system = gateway.inputs[0].system
    assert "### Skill: Short-Hooks\nPakai kata kerja aktif." in system
    assert system.endswith(ASSIST_CONTRACT)
    assert skills.asked == [("ws_one", "story_assist")]


async def test_story_assist_keeps_its_system_prompt_within_twelve_thousand() -> None:
    skills = Skills(skill("long-rules", "story_assist", "z" * 6_000))
    service, gateway = assist("p" * 11_500, skills)

    await _propose(service, "ws_one")

    system = gateway.inputs[0].system
    assert len(system) <= 12_000
    assert system.startswith("p" * 11_500) and system.endswith(ASSIST_CONTRACT)


async def test_story_assist_without_a_workspace_reads_no_skills() -> None:
    skills = Skills(skill("short-hooks", "story_assist", "Pakai kata kerja aktif."))
    service, gateway = assist(None, skills)

    await _propose(service, None)

    assert "Skill" not in gateway.inputs[0].system and skills.asked == []


# --- Cut Preview, Prompt Lab and the style starter --------------------------------------------


async def test_cut_preview_works_on_a_draft_with_an_archived_custom_template() -> None:
    repository = MemoryEditDocumentRepository()
    repository.documents[("project_001", "edoc_abc123")] = EditDocumentV2.model_validate(
        document_with_every_clip_kind()
    ).model_copy(update={"style": AppliedStyle(template_id=TPL, revision=1)})
    app = create_app(
        Settings(THOTH_CONTROL_PLANE_API_KEY="test-key"),
        None,
        repository,
        project_store=OPEN_PROJECTS,
    )
    templates = app.state.style_templates
    await templates.save("ws_bootstrap", custom_template(), base_revision=None)
    await templates.archive("ws_bootstrap", TPL)
    store = NarrationStore()
    store.state = NarrationState(
        document_id="edoc_abc123",
        workflow_id="wf_n",
        status="awaiting_approval",
        script=NarrationScript(beats=[ScriptBeat(beat="main", text="Rocky kena semprot.")]),
    )

    async def source_run(_p: str, _d: str) -> str | None:
        return "wf_run_1"

    app.state.narration_service = NarrationService(
        store=store,
        documents=app.state.edit_document_service,
        source_run=source_run,
        preferences=NarrationPreferences(),
        gateway=NarrationGateway(),
        styles=templates,
    )
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as api:
        preview = await api.get(f"{DOC}/narration/preview", headers=AUTH)

    assert preview.status_code == 200, preview.text
    assert preview.json()["style"]["template_id"] == TPL


async def test_prompt_lab_binds_a_custom_style_variant_only_on_the_style_stage() -> None:
    lab = PromptLabService(None)

    with pytest.raises(PromptLabStoreUnavailable):  # past the variant check, no store
        await lab.get_binding("project_001", "style_script", variant=TPL)
    refused = [("style_script", ""), ("style_script", "style_z"), ("narration_script", TPL)]
    for stage, variant in refused:
        with pytest.raises(PromptStageNotRegistered):
            await lab.get_binding("project_001", stage, variant=variant)


async def test_the_style_starter_of_a_custom_template_is_its_own() -> None:
    app = create_app(Settings(THOTH_CONTROL_PLANE_API_KEY="test-key"), None)
    await app.state.style_templates.save("ws_bootstrap", custom_template(), base_revision=None)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as api:
        mine = await api.get(
            "/api/v1/prompt-stages/style_script/starter", params={"variant": TPL}, headers=AUTH
        )
        built_in = await api.get(
            "/api/v1/prompt-stages/style_script/starter",
            params={"variant": "style_b"},
            headers=AUTH,
        )
        missing = await api.get(
            "/api/v1/prompt-stages/style_script/starter",
            params={"variant": "tpl_" + "f" * 24},
            headers=AUTH,
        )

    assert mine.status_code == 200 and mine.json()["body"] == STARTER
    assert built_in.json()["body"] == BUILT_IN_STYLES["style_b"].narration.starter
    assert missing.status_code == 404
