"""Prompt to template (spec 2026-11-29, 4.2): one JSON call, validated as a StyleTemplate,
returned unsaved for the person to look at and save."""

from __future__ import annotations

from collections.abc import AsyncIterator
from types import SimpleNamespace
from typing import Any

import pytest
import pytest_asyncio
from temporalio import activity
from temporalio.contrib.pydantic import pydantic_data_converter
from temporalio.testing import WorkflowEnvironment
from temporalio.worker import Worker

from thoth_control_plane.activities.style_generate import StyleGenerateActivity
from thoth_control_plane.application.prompt_proposal_ports import (
    ProviderInvalidOutput,
    ProviderUnavailable,
)
from thoth_control_plane.application.style_generator import (
    GenerateProjectNotFound,
    StyleGenerateInvalidOutput,
    StyleGenerateNotConfigured,
    StyleGenerateUnavailable,
    StyleGeneratorService,
)
from thoth_control_plane.application.styles import StyleNotFound
from thoth_control_plane.config import Settings
from thoth_control_plane.domain.style_generate import (
    StyleGenerateInput,
    StyleGenerateOutput,
    StyleGenerateRequest,
)
from thoth_control_plane.domain.style_templates import BUILT_IN_STYLES
from thoth_control_plane.infrastructure.style_template_repository import (
    MemoryStyleTemplateRepository,
)

pytestmark = pytest.mark.asyncio


def proposed(**changes: Any) -> dict[str, Any]:
    """A model's answer: Style B's shape renamed, as JSON."""
    body = BUILT_IN_STYLES["style_b"].model_dump(mode="json") | {
        "name": "Berita Malam",
        "description": "Calm late-night news",
    }
    return body | changes


class Provider:
    def __init__(self, answer: Any) -> None:
        self.answer = answer
        self.requests: list[dict[str, Any]] = []

    async def complete_json(self, **request: Any) -> Any:
        self.requests.append(request)
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


GENERATE_INPUT = StyleGenerateInput(
    project_id="project_001", provider_id="novita", model_id="m1", system="s", user="u"
)


# --- the activity -----------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def no_meter_scope(monkeypatch: pytest.MonkeyPatch) -> None:
    from thoth_control_plane import metering

    monkeypatch.setattr(metering, "project_scope", lambda _project: None)


async def test_the_activity_returns_the_models_json_object() -> None:
    provider = Provider(proposed())

    output = await StyleGenerateActivity(provider=provider).run(GENERATE_INPUT)

    assert output == StyleGenerateOutput(data=proposed())
    assert provider.requests == [
        {"provider_id": "novita", "model_id": "m1", "system": "s", "user": "u"}
    ]


@pytest.mark.parametrize(
    ("answer", "code"),
    [
        (["not", "an", "object"], "invalid_provider_output"),
        (ProviderInvalidOutput(), "invalid_provider_output"),
        (ProviderUnavailable(), "provider_unavailable"),
    ],
)
async def test_the_activity_turns_a_bad_answer_into_a_safe_code(answer: Any, code: str) -> None:
    output = await StyleGenerateActivity(provider=Provider(answer)).run(GENERATE_INPUT)
    assert output == StyleGenerateOutput(code=code)  # type: ignore[arg-type]


# --- the workflow ------------------------------------------------------------------------------


@pytest_asyncio.fixture
async def env() -> AsyncIterator[WorkflowEnvironment]:
    environment = await WorkflowEnvironment.start_time_skipping(
        data_converter=pydantic_data_converter
    )
    try:
        yield environment
    finally:
        await environment.shutdown()


async def test_the_workflow_runs_the_activity_once_on_the_prompt_queue(
    env: WorkflowEnvironment,
) -> None:
    from thoth_control_plane.activities.prompt_proposal import PROMPT_PROPOSAL_TASK_QUEUE
    from thoth_control_plane.workflows.style_generate import StyleGenerateWorkflow

    calls: list[StyleGenerateInput] = []

    @activity.defn(name="run_style_generate")
    async def fake(request: StyleGenerateInput) -> StyleGenerateOutput:
        calls.append(request)
        return StyleGenerateOutput(data={"name": "x"})

    async with Worker(
        env.client,
        task_queue=PROMPT_PROPOSAL_TASK_QUEUE,
        workflows=[StyleGenerateWorkflow],
        activities=[fake],
    ):
        out = await env.client.execute_workflow(
            StyleGenerateWorkflow.run,
            GENERATE_INPUT,
            id="style-generate/1",
            task_queue=PROMPT_PROPOSAL_TASK_QUEUE,
        )
    assert out == StyleGenerateOutput(data={"name": "x"}) and calls == [GENERATE_INPUT]


def test_the_prompt_worker_also_generates_styles(monkeypatch: pytest.MonkeyPatch) -> None:
    import thoth_control_plane.worker as worker
    from thoth_control_plane.workflows.style_generate import StyleGenerateWorkflow

    built: dict[str, Any] = {}
    monkeypatch.setattr(worker, "Worker", lambda client, **options: built.update(options))

    worker.build_prompt_proposal_worker(
        client=None, settings=Settings(THOTH_CONTROL_PLANE_API_KEY="k")
    )

    assert StyleGenerateWorkflow in built["workflows"]
    assert "run_style_generate" in {
        a.__temporal_activity_definition.name for a in built["activities"]
    }


# --- the service -------------------------------------------------------------------------------


class Projects:
    def get(self, project_id: str, workspace_id: str) -> object | None:
        return object() if (project_id, workspace_id) == ("project_001", "ws_a") else None


class Preferences:
    def __init__(self, stages: dict[str, tuple[str, ...]], max_input: int = 20_000) -> None:
        self.stages = stages  # stage -> the chosen model's capabilities
        self.max_input = max_input

    def list_providers(self) -> Any:
        models = tuple(
            SimpleNamespace(model_id=stage, capabilities=caps, max_input_chars=self.max_input)
            for stage, caps in self.stages.items()
        )
        return (SimpleNamespace(provider_id="novita", models=models),)

    async def get_preference(self, project_id: str, stage_id: str) -> Any:
        if stage_id not in self.stages:
            return None
        return SimpleNamespace(provider_id="novita", model_id=stage_id)


class Gateway:
    def __init__(self, output: StyleGenerateOutput) -> None:
        self.output = output
        self.inputs: list[StyleGenerateInput] = []

    async def generate(self, request: StyleGenerateInput) -> StyleGenerateOutput:
        self.inputs.append(request)
        return self.output


def service(
    output: StyleGenerateOutput | None = None,
    stages: dict[str, tuple[str, ...]] | None = None,
    templates: MemoryStyleTemplateRepository | None = None,
) -> tuple[StyleGeneratorService, Gateway, MemoryStyleTemplateRepository]:
    gateway = Gateway(output or StyleGenerateOutput(data=proposed()))
    templates = templates or MemoryStyleTemplateRepository()
    built = StyleGeneratorService(
        projects=Projects(),
        preferences=Preferences(stages if stages is not None else {"story_assist": ("improve",)}),
        templates=templates,
        gateway=gateway,
    )
    return built, gateway, templates


def ask(**changes: Any) -> StyleGenerateRequest:
    fields = {"project_id": "project_001", "prompt": "Berita malam yang tenang"} | changes
    return StyleGenerateRequest.model_validate(fields)


async def test_a_prompt_becomes_an_unsaved_validated_template() -> None:
    generator, gateway, templates = service()

    result = await generator.generate("ws_a", ask(base_template_id="style_b"))

    template = result.template
    assert (template.name, template.origin, template.revision) == ("Berita Malam", "prompt", 1)
    assert template.template_id.startswith("tpl_") and len(template.template_id) == 28
    assert result.summary.template_id == template.template_id and result.summary.editable
    assert await templates.list_for("ws_a") == list(BUILT_IN_STYLES.values())  # unsaved
    (sent,) = gateway.inputs
    assert (sent.project_id, sent.model_id, sent.user) == (
        "project_001",
        "story_assist",
        "Berita malam yang tenang",
    )
    assert BUILT_IN_STYLES["style_b"].narration.starter[:40] in sent.system
    assert "kinetic" in sent.system and "word_highlight" in sent.system  # the enum guide
    assert len(sent.system) <= 16_000


async def test_the_model_cannot_set_who_the_template_belongs_to() -> None:
    answer = proposed(
        template_id="style_a", revision=9, origin="built_in", creator_credit="@someone"
    )
    generator, _, _ = service(StyleGenerateOutput(data=answer))

    template = (await generator.generate("ws_a", ask())).template

    assert template.template_id != "style_a"
    assert (template.revision, template.origin, template.creator_credit) == (1, "prompt", None)


async def test_a_foreign_project_is_not_found_before_any_call() -> None:
    generator, gateway, _ = service()
    with pytest.raises(GenerateProjectNotFound):
        await generator.generate("ws_b", ask())
    assert gateway.inputs == []


async def test_an_unknown_base_template_is_not_found() -> None:
    generator, gateway, _ = service()
    with pytest.raises(StyleNotFound):
        await generator.generate("ws_a", ask(base_template_id="tpl_" + "9" * 24))
    assert gateway.inputs == []


async def test_the_script_model_stands_in_when_assist_has_none() -> None:
    generator, gateway, _ = service(
        stages={"story_assist": ("propose",), "narration_script": ("improve",)}
    )
    await generator.generate("ws_a", ask())
    assert gateway.inputs[0].model_id == "narration_script"


async def test_without_a_usable_model_generation_is_not_configured() -> None:
    generator, gateway, _ = service(stages={})
    with pytest.raises(StyleGenerateNotConfigured):
        await generator.generate("ws_a", ask())
    assert gateway.inputs == []


@pytest.mark.parametrize(
    "answer",
    [
        proposed(captions={"style": "neon", "words_per_caption": 3}),
        proposed(beats={"hook": {}}),
        {"name": "No shape at all"},
    ],
)
async def test_an_answer_that_is_not_a_valid_template_is_refused(answer: dict) -> None:
    generator, _, _ = service(StyleGenerateOutput(data=answer))
    with pytest.raises(StyleGenerateInvalidOutput):
        await generator.generate("ws_a", ask())


@pytest.mark.parametrize(
    ("code", "error"),
    [
        ("invalid_provider_output", StyleGenerateInvalidOutput),
        ("provider_timeout", StyleGenerateUnavailable),
    ],
)
async def test_a_failed_call_says_why(code: str, error: type[Exception]) -> None:
    generator, _, _ = service(StyleGenerateOutput(code=code))  # type: ignore[arg-type]
    with pytest.raises(error):
        await generator.generate("ws_a", ask())


async def test_without_a_workflow_runtime_generation_is_unavailable() -> None:
    generator = StyleGeneratorService(
        projects=Projects(),
        preferences=Preferences({"story_assist": ("improve",)}),
        templates=MemoryStyleTemplateRepository(),
        gateway=None,
    )
    with pytest.raises(StyleGenerateUnavailable):
        await generator.generate("ws_a", ask())


async def test_a_custom_base_with_the_longest_starter_still_reaches_the_model() -> None:
    # Codex review (2026-11-29): a valid 12,000-character starter must not fail the input cap.
    style_a = BUILT_IN_STYLES["style_a"]
    base = style_a.model_copy(
        update={
            "template_id": "tpl_" + "1" * 24,
            "origin": "custom",
            "narration": style_a.narration.model_copy(update={"starter": "x" * 12_000}),
        }
    )
    templates = MemoryStyleTemplateRepository({"ws_a": [base]})
    generator, gateway, _ = service(templates=templates)

    await generator.generate("ws_a", ask(base_template_id=base.template_id))

    (sent,) = gateway.inputs
    assert "x" * 12_000 in sent.system
