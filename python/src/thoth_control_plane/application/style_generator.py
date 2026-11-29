"""Prompt to template (spec 2026-11-29, 4.2): a person describes a style, a model drafts it.

The answer must be a whole, valid `StyleTemplate`; it comes back unsaved, with a fresh `tpl_*`
id, for the person to look at, edit and save. The model never picks who owns the template.
"""

from __future__ import annotations

import asyncio
import json
import logging
from functools import cache
from typing import Any, Protocol
from uuid import uuid4

from pydantic import ValidationError

from thoth_control_plane.application.styles import StyleNotFound, StyleSummary
from thoth_control_plane.domain.models import StrictModel
from thoth_control_plane.domain.style_generate import (
    StyleGenerateInput,
    StyleGenerateOutput,
    StyleGenerateRequest,
)
from thoth_control_plane.domain.style_templates import StyleTemplate

logger = logging.getLogger(__name__)

#: The stages whose chosen model may draft a template, in order of preference.
STAGES = ("story_assist", "narration_script")
#: What the control plane sets, whatever the model answers.
OWNED = frozenset(
    {
        "template_id",
        "revision",
        "origin",
        "source_gallery_id",
        "source_gallery_version",
        "creator_credit",
    }
)
GUIDE = (
    "You design a style template for short vertical news and story videos. Answer with one "
    "JSON object: a complete template in the JSON schema below, with a look for every Story "
    "beat, the cut rules, the caption rules and the narration rules. Start from the base "
    "template and change only what the request asks for. Use only the values and ranges the "
    "schema allows. The narration starter is the instruction a script writer follows; write it "
    "in Indonesian, and keep its rule to use only the given facts."
)


class GenerateProjectNotFound(LookupError):
    """No such project in the caller's workspace."""


class StyleGenerateNotConfigured(LookupError):
    """Neither the story_assist nor the narration_script stage has a model that may draft."""


class StyleGenerateUnavailable(RuntimeError):
    """No workflow runtime, or the provider timed out or failed."""


class StyleGenerateInvalidOutput(ValueError):
    """The answer is not a valid style template."""


class StyleGenerateGateway(Protocol):
    async def generate(self, request: StyleGenerateInput) -> StyleGenerateOutput: ...


class StyleGenerateResult(StrictModel):
    template: StyleTemplate
    summary: StyleSummary


@cache
def _schema() -> str:
    """The template's JSON schema less the fields the control plane owns: the enum guide."""
    schema = StyleTemplate.model_json_schema()
    schema["properties"] = {k: v for k, v in schema["properties"].items() if k not in OWNED}
    schema["required"] = [k for k in schema.get("required", []) if k not in OWNED]
    return json.dumps(schema, separators=(",", ":"))


def _system(base: StyleTemplate) -> str:
    body = base.model_dump(mode="json", exclude=set(OWNED))
    return (
        f"{GUIDE}\n\nJSON schema:\n{_schema()}\n\n"
        f"Base template:\n{json.dumps(body, ensure_ascii=False, separators=(',', ':'))}"
    )


class StyleGeneratorService:
    def __init__(
        self,
        *,
        projects: Any,
        preferences: Any,
        templates: Any,
        gateway: StyleGenerateGateway | None,
    ) -> None:
        self._projects = projects
        self._preferences = preferences
        self._templates = templates
        self._gateway = gateway

    def _usable(self, preference: Any, user: str) -> bool:
        """The chosen model offers `improve` and takes the request, as the provider demands."""
        providers = getattr(self._preferences, "list_providers", None)
        if providers is None:
            return True
        return any(
            provider.provider_id == preference.provider_id
            and any(
                model.model_id == preference.model_id
                and "improve" in model.capabilities
                and len(user) <= model.max_input_chars
                for model in provider.models
            )
            for provider in providers()
        )

    async def _preference(self, project_id: str, user: str) -> Any:
        for stage in STAGES:
            preference = await self._preferences.get_preference(project_id, stage)
            if preference is not None and self._usable(preference, user):
                return preference
        return None

    async def generate(
        self, workspace_id: str, request: StyleGenerateRequest
    ) -> StyleGenerateResult:
        # The project is in the body, not the path, so its owner is checked here.
        if await asyncio.to_thread(self._projects.get, request.project_id, workspace_id) is None:
            raise GenerateProjectNotFound()
        base = await self._templates.get(request.base_template_id or "style_a", workspace_id)
        if base is None:
            raise StyleNotFound()
        preference = await self._preference(request.project_id, request.prompt)
        if preference is None:
            raise StyleGenerateNotConfigured()
        if self._gateway is None:
            raise StyleGenerateUnavailable()
        output = await self._gateway.generate(
            StyleGenerateInput(
                project_id=request.project_id,
                provider_id=preference.provider_id,
                model_id=preference.model_id,
                system=_system(base),
                user=request.prompt,
            )
        )
        if output.code == "invalid_provider_output":
            raise StyleGenerateInvalidOutput()
        if output.code is not None:
            raise StyleGenerateUnavailable()
        answer = {
            key: value
            for key, value in (output.data or {}).items()
            # A stray top-level key is dropped; everything inside a field is checked as is.
            if key in StyleTemplate.model_fields and key not in OWNED
        }
        try:
            template = StyleTemplate.model_validate_json(
                json.dumps(
                    answer
                    | {"template_id": f"tpl_{uuid4().hex[:24]}", "revision": 1, "origin": "prompt"}
                )
            )
        except ValidationError as error:
            logger.warning("generated style refused errors=%d", error.error_count())
            raise StyleGenerateInvalidOutput() from error
        logger.info("style generated template=%s base=%s", template.template_id, base.template_id)
        return StyleGenerateResult(
            template=template,
            summary=StyleSummary(
                template_id=template.template_id,
                name=template.name,
                revision=template.revision,
                origin=template.origin,
                description=template.description,
                editable=True,
            ),
        )
