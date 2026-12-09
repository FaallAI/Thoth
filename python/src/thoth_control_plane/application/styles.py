"""Applying a style to a draft (spec 2026-11-10, 6): one revision, then a new narration.

The look and cuts go in as one patch of typed operations, so one undo restores the draft. The
narration that follows writes a script in the style and waits for approval before any voice is
paid for; a refusal to start it leaves the look applied and says why.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import logging
import tempfile
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any, Literal, Protocol
from uuid import uuid4

from pydantic import Field

from thoth_control_plane.application.edit_documents import (
    EditDocumentRefused,
    EditDocumentService,
    RestoreRevisionRequest,
)
from thoth_control_plane.application.narrations import (
    NarrationNotFound,
    NarrationRefused,
    NarrationService,
    NarrationUnavailable,
)
from thoth_control_plane.domain import EditDocument
from thoth_control_plane.domain.edit_document_operations import EditDocumentPatch
from thoth_control_plane.domain.edit_document_v2 import EditDocumentV2
from thoth_control_plane.domain.models import OpaqueId, StrictModel
from thoth_control_plane.domain.narration import BeatId, NarrationState
from thoth_control_plane.domain.style_apply import style_operations
from thoth_control_plane.domain.style_templates import (
    BUILT_IN_STYLES,
    MAX_PACKAGE_BYTES,
    MAX_SLOT_BYTES,
    BeatLook,
    CaptionRules,
    CutRules,
    NarrationRules,
    ProbeEvidence,
    SlotModule,
    SlotName,
    StyleOrigin,
    StyleTemplate,
    approved_modules,
    module_sha256,
)

logger = logging.getLogger(__name__)

#: A style's narration its undo may stop: only while its script waits, when no step runs that
#: could write over the narration the undo brings back (final review, 2026-11-10).
UNDOABLE = frozenset({"awaiting_approval"})
#: A narration whose steps are running: the undo waits for it.
RUNNING = frozenset({"transcribing", "scripting", "voicing", "writing"})


class StyleTemplates(Protocol):
    async def list_for(self, workspace_id: str) -> list[StyleTemplate]: ...
    async def get(self, template_id: str, workspace_id: str) -> StyleTemplate | None: ...


class StyleNotFound(LookupError):
    """No such style template for this workspace."""


class StyleRefused(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class StyleSummary(StrictModel):
    template_id: OpaqueId
    name: Annotated[str, Field(min_length=1, max_length=120)]
    revision: Annotated[int, Field(gt=0)]
    origin: StyleOrigin = "built_in"
    description: str = ""
    #: A workspace's own template can be edited; a built-in one only duplicated.
    editable: bool = False


class ApplyStyleRequest(StrictModel):
    template_id: OpaqueId
    base_revision: Annotated[int, Field(gt=0)]


class AppliedStyleResult(StrictModel):
    document: EditDocument
    previous_revision: Annotated[int, Field(gt=0)]
    narration: NarrationState | None = None
    #: Why the narration did not start; the look is applied all the same.
    narration_refused: str | None = None


class StyleService:
    def __init__(
        self,
        templates: StyleTemplates,
        documents: EditDocumentService,
        narrations: NarrationService | None,
        roles: Callable[[str, str], Awaitable[dict[str, str]]],
    ) -> None:
        self._templates = templates
        self._documents = documents
        self._narrations = narrations
        self._roles = roles

    async def list(self, workspace_id: str) -> list[StyleSummary]:
        return [
            StyleSummary(
                template_id=t.template_id,
                name=t.name,
                revision=t.revision,
                origin=t.origin,
                description=t.description,
                editable=t.origin != "built_in",
            )
            for t in await self._templates.list_for(workspace_id)
        ]

    async def _narration(self, project_id: str, document_id: str) -> NarrationState | None:
        if self._narrations is None:
            return None
        try:
            return await self._narrations.get(project_id, document_id)
        except (NarrationNotFound, NarrationUnavailable):
            return None

    async def apply(
        self, workspace_id: str, project_id: str, document_id: str, request: ApplyStyleRequest
    ) -> AppliedStyleResult:
        if self._narrations is not None and await self._narrations.is_locked(
            project_id, document_id
        ):
            raise StyleRefused("narration_in_progress")
        template = await self._templates.get(request.template_id, workspace_id)
        if template is None:
            raise StyleNotFound()
        document = await self._documents.get_latest(project_id, document_id)
        if not isinstance(document, EditDocumentV2):
            raise EditDocumentRefused()
        operations = style_operations(
            document, template, await self._roles(project_id, document_id)
        )
        updated = await self._documents.apply_patch(
            project_id,
            document_id,
            EditDocumentPatch(base_revision=request.base_revision, operations=operations),
        )
        logger.info(
            "style applied document=%s style=%s operations=%d",
            document_id,
            template.template_id,
            len(operations),
        )
        narration, refused = None, None
        if self._narrations is None:
            refused = "narration_unavailable"
        else:
            previous = await self._narration(project_id, document_id)
            try:
                narration = await self._narrations.start(
                    project_id,
                    document_id,
                    restart=previous is not None and previous.status == "completed",
                )
            except NarrationRefused as error:
                refused = error.code
            except Exception:  # the look is saved whatever stops the narration (final review)
                refused = "narration_unavailable"
        if refused:
            logger.warning("style narration not started document=%s code=%s", document_id, refused)
        return AppliedStyleResult(
            document=updated,
            previous_revision=document.revision,
            narration=narration,
            narration_refused=refused,
        )

    async def undo(
        self, project_id: str, document_id: str, request: RestoreRevisionRequest
    ) -> EditDocument:
        """Undo a style: stop its waiting narration, restore the draft, then bring back the
        narration the style replaced. While a narration step runs, the undo waits."""
        state = await self._narration(project_id, document_id)
        if state is not None and self._narrations is not None:
            if state.status in RUNNING:
                raise StyleRefused("narration_in_progress")
            if state.status in UNDOABLE:
                try:
                    await self._narrations.cancel(project_id, document_id)
                except (NarrationRefused, NarrationUnavailable) as error:
                    logger.warning("style undo could not stop the narration: %s", error)
        document = await self._documents.restore_revision(project_id, document_id, request)
        if self._narrations is not None:
            try:
                await self._narrations.restore_previous(project_id, document_id)
            except Exception as error:  # the draft is back; its old narration may not be
                logger.warning("style undo kept the narration as it was: %s", error)
        return document


# Workspace templates (spec 2026-11-29, 2.1 and 5.1): built-in ones are read and duplicated, a
# workspace's own ones are edited revision by revision and archived.

#: The fields a person edits; the id, revision, origin and gallery source are the server's.
TEMPLATE_FIELDS = ("name", "description", "beats", "cuts", "captions", "narration", "rules")


class StyleTemplateView(StyleTemplate):
    #: A workspace's own template can be edited; a built-in one only duplicated.
    editable: bool = False


class SlotSource(StrictModel):
    """A slot in a request: the source only. Status and probe belong to the service."""

    source: str


class StyleTemplateBody(StrictModel):
    name: Annotated[str, Field(min_length=1, max_length=120)]
    description: Annotated[str, Field(max_length=400)] = ""
    rules: Annotated[str, Field(max_length=12_000)] = ""
    slots: dict[SlotName, SlotSource] = Field(default_factory=dict)
    beats: dict[BeatId, BeatLook]
    cuts: CutRules
    captions: CaptionRules
    narration: NarrationRules


def working_body(
    template: Any, *, slots: bool = True, name: str | None = None
) -> StyleTemplateBody:
    """The editable body of a stored template: what a harness run works on and is estimated from."""
    fields = {f: getattr(template, f) for f in StyleTemplateBody.model_fields if f != "slots"}
    if name is not None:
        fields["name"] = name
    kept = {n: SlotSource(source=m.source) for n, m in template.slots.items()} if slots else {}
    return StyleTemplateBody.model_validate({**fields, "slots": kept}, strict=False)


class CreateStyleTemplateRequest(StyleTemplateBody):
    #: "prompt" when the person saves a generated template.
    origin: Literal["custom", "prompt"] = "custom"


class UpdateStyleTemplateRequest(StyleTemplateBody):
    base_revision: Annotated[int, Field(gt=0)]


class StyleTemplateRefused(Exception):
    def __init__(self, code: str, status: int = 422) -> None:
        super().__init__(code)
        self.code = code
        self.status = status


def new_template_id() -> str:
    return f"tpl_{uuid4().hex[:24]}"


def view(template: StyleTemplate) -> StyleTemplateView:
    return StyleTemplateView(**dict(template), editable=template.origin != "built_in")


def build_template(
    template_id: str,
    revision: int,
    origin: str,
    body: Any,
    base_slots: dict[SlotName, SlotModule] | None = None,
    **extra: Any,
) -> Any:
    """A template from a person's fields; ValidationError when it is not a whole template.

    A slot whose source is the base revision's keeps that approval; any other is a draft.
    """
    fields = {name: getattr(body, name) for name in TEMPLATE_FIELDS}
    base_slots = base_slots or {}
    slots: dict[SlotName, SlotModule] = {}
    for name, slot in body.slots.items():
        sha = module_sha256(slot.source)
        kept = base_slots.get(name)
        if kept is None or kept.sha256 != sha:
            kept = SlotModule(source=slot.source, sha256=sha)
        slots[name] = kept
    return StyleTemplate(
        template_id=template_id, revision=revision, origin=origin, slots=slots, **fields, **extra
    )


class CheckSlotsRequest(StrictModel):
    #: Empty when the check names a revision: the server then gates that revision's own slots.
    modules: dict[SlotName, str] = Field(default_factory=dict)


class GateError(StrictModel):
    rule: str
    line: int = 0
    message: str = ""


class SlotCheck(StrictModel):
    ok: bool
    errors: list[GateError] | None = None
    preview_js: str | None = None


MAX_CLIP_BYTES = 8 * 1024 * 1024
MAX_STILL_BYTES = 2 * 1024 * 1024
#: The only evidence names a route may serve: the clip and the five stills a probe stores.
PROBE_STILLS = 5
EvidenceName = Literal[
    "clip.mp4", "still-0.png", "still-1.png", "still-2.png", "still-3.png", "still-4.png"
]


def _package_hash(template: StyleTemplate) -> str:
    package = "\n".join(f"{n}:{m.sha256}" for n, m in sorted(template.slots.items()))
    return hashlib.sha256(package.encode()).hexdigest()


def _gate_errors(result: Any) -> tuple[str, ...]:
    return tuple(
        f"{e.get('rule', 'gate')} (line {e.get('line', 0)}): {e.get('message', '')}"
        for e in result.get("errors", [])
    )


class StyleTemplateService:
    def __init__(self, templates: Any, sandbox: Any = None, media: Any = None) -> None:
        from thoth_control_plane.infrastructure.style_sandbox_gateway import (
            UnavailableStyleSandboxGateway,
        )

        self._templates = templates
        self._sandbox = sandbox or UnavailableStyleSandboxGateway()
        self._media = media

    async def list(self, workspace_id: str) -> list[StyleTemplateView]:
        return [view(t) for t in await self._templates.list_for(workspace_id)]

    async def get(self, workspace_id: str, template_id: str) -> StyleTemplateView:
        template = await self._templates.get(template_id, workspace_id)
        if template is None:
            raise StyleNotFound()
        return view(template)

    async def _save(
        self, workspace_id: str, template: StyleTemplate, base: int | None
    ) -> StyleTemplateView:
        from thoth_control_plane.infrastructure.style_template_repository import (
            StyleRevisionConflict,
        )

        try:
            saved = await self._templates.save(workspace_id, template, base_revision=base)
        except StyleRevisionConflict as error:
            raise StyleTemplateRefused("style_revision_conflict", 409) from error
        logger.info(
            "style template saved template=%s revision=%d", saved.template_id, saved.revision
        )
        return view(saved)

    async def create(
        self, workspace_id: str, body: CreateStyleTemplateRequest, **extra: Any
    ) -> StyleTemplateView:
        template = build_template(new_template_id(), 1, body.origin, body, **extra)
        return await self._save(workspace_id, template, None)

    async def install(self, workspace_id: str, template: StyleTemplate, **extra: Any) -> Any:
        """A gallery snapshot as the workspace's own new template."""
        copy = build_template(new_template_id(), 1, "gallery", template, **extra)
        return await self._save(workspace_id, copy, None)

    async def duplicate(self, workspace_id: str, template_id: str) -> StyleTemplateView:
        source = await self.get(workspace_id, template_id)
        copy = source.model_copy(update={"name": f"{source.name[:115]} copy"})
        return await self._save(
            workspace_id, build_template(new_template_id(), 1, "custom", copy), None
        )

    async def _own(self, workspace_id: str, template_id: str) -> StyleTemplate:
        if template_id in BUILT_IN_STYLES:
            raise StyleTemplateRefused("built_in_style")
        template = await self._templates.get(template_id, workspace_id)
        if template is None:
            raise StyleNotFound()
        return template

    async def update(
        self, workspace_id: str, template_id: str, body: UpdateStyleTemplateRequest
    ) -> StyleTemplateView:
        current = await self._own(workspace_id, template_id)
        template = build_template(
            template_id,
            body.base_revision + 1,
            current.origin,
            body,
            source_gallery_id=current.source_gallery_id,
            source_gallery_version=current.source_gallery_version,
            creator_credit=current.creator_credit,
            authored_by=current.authored_by,
            base_slots=current.slots,
        )
        return await self._save(workspace_id, template, body.base_revision)

    async def archive(self, workspace_id: str, template_id: str) -> None:
        await self._own(workspace_id, template_id)
        await self._templates.archive(workspace_id, template_id)
        logger.info("style template archived template=%s", template_id)

    # The probe, check and approval of slot modules (style harness, phase 1, task 6).

    async def _with_slot(
        self, workspace_id: str, template_id: str, slot: SlotName
    ) -> tuple[StyleTemplate, SlotModule]:
        template = await self._own(workspace_id, template_id)
        if slot not in template.slots:
            raise StyleTemplateRefused("slot_not_found", 404)
        return template, template.slots[slot]

    async def _save_slots(
        self, workspace_id: str, template: StyleTemplate, changes: dict[SlotName, SlotModule]
    ) -> StyleTemplateView:
        slots = {**template.slots, **changes}
        revised = template.model_copy(update={"slots": slots, "revision": template.revision + 1})
        return await self._save(workspace_id, revised, template.revision)

    async def check_slots(
        self,
        workspace_id: str,
        template_id: str,
        modules: dict[SlotName, str],
        revision: int | None = None,
    ) -> dict[str, SlotCheck]:
        """The gate over the given sources; nothing is saved.

        With a revision, the gate runs over that revision's approved slots instead: the modules a
        render of a draft that applied it carries, so Studio's preview draws what the render draws.
        """
        if revision is None:
            await self._own(workspace_id, template_id)
        else:
            if modules:
                raise StyleTemplateRefused("check_revision_takes_no_modules")
            if template_id in BUILT_IN_STYLES:
                raise StyleTemplateRefused("built_in_style")
            pinned = await self._templates.get_revision(template_id, workspace_id, revision)
            if pinned is None:
                raise StyleNotFound()
            modules = {name: slot.source for name, slot in approved_modules(pinned).items()}
            if not modules:
                return {}
        sizes = [len(source.encode("utf-8")) for source in modules.values()]
        if any(size > MAX_SLOT_BYTES for size in sizes):
            raise StyleTemplateRefused("slot_too_large")
        if sum(sizes) > MAX_PACKAGE_BYTES:
            raise StyleTemplateRefused("style_package_too_large")
        try:
            answer = await self._sandbox.check(dict(modules))
        except Exception as error:
            logger.warning("style check %s template=%s", type(error).__name__, template_id)
            raise
        return {
            name: SlotCheck(
                ok=bool(result.get("ok")),
                errors=result.get("errors"),
                preview_js=result.get("previewJs"),
            )
            for name, result in answer.items()
            # Only the slots asked about: another key would fail the route's response model.
            if name in modules
        }

    async def probe_slot(
        self, workspace_id: str, template_id: str, slot: SlotName
    ) -> StyleTemplateView:
        """Render the revision's modules together in the sandbox and record the outcome."""
        template, module = await self._with_slot(workspace_id, template_id, slot)
        logger.info("style probe start template=%s slot=%s", template_id, slot)
        try:
            answer = await self._sandbox.probe({n: m.source for n, m in template.slots.items()})
        except Exception as error:
            logger.warning("style probe %s template=%s", type(error).__name__, template_id)
            raise
        changes: dict[SlotName, SlotModule] = {}
        if answer.get("ok"):
            package = "\n".join(f"{n}:{m.sha256}" for n, m in sorted(template.slots.items()))
            evidence = await self._store_evidence(
                workspace_id,
                f"{module.sha256}/{hashlib.sha256(package.encode()).hexdigest()}",
                answer,
            )
            changes[slot] = module.model_copy(
                update={"status": "probed", "probe": evidence, "gate_errors": ()}
            )
        elif "gate" in answer:
            for name, result in answer["gate"].items():
                if name in template.slots and not result.get("ok"):
                    logger.warning("style probe gate failed template=%s slot=%s", template_id, name)
                    changes[name] = template.slots[name].model_copy(
                        update={
                            "status": "failed",
                            "probe": None,
                            "gate_errors": _gate_errors(result),
                        }
                    )
        else:  # probe_timeout, probe_render_failed
            code = str(answer.get("error", "probe_render_failed"))
            logger.warning("style probe failed template=%s code=%s", template_id, code)
            changes[slot] = module.model_copy(
                update={"status": "failed", "probe": None, "gate_errors": (code,)}
            )
        logger.info(
            "style probe end template=%s slot=%s outcome=%s",
            template_id,
            slot,
            changes[slot].status if slot in changes else "unchanged",
        )
        return await self._save_slots(workspace_id, template, changes)

    async def probe_package(
        self, workspace_id: str, template_id: str, revision: int | None = None
    ) -> StyleTemplateView:
        """One sandbox probe over every slot; the evidence is stored once for the whole package.

        The evidence key is `pkg-<package hash>`, which holds every slot hash, so `approve_slot`
        recomputes it from the template instead of storing one clip per slot.

        With a revision, the probe runs only over that revision: a newer one, saved by someone
        else, refuses it with `style_revision_conflict` instead of being probed and saved over.
        The save after the probe checks the same revision again.
        """
        template = await self._own(workspace_id, template_id)
        if revision is not None and template.revision != revision:
            raise StyleTemplateRefused("style_revision_conflict", 409)
        if not template.slots:
            raise StyleTemplateRefused("slot_not_found", 404)
        logger.info("style package probe start template=%s", template_id)
        try:
            answer = await self._sandbox.probe({n: m.source for n, m in template.slots.items()})
        except Exception as error:
            logger.warning("style probe %s template=%s", type(error).__name__, template_id)
            raise
        changes: dict[SlotName, SlotModule] = {}
        if answer.get("ok"):
            evidence = await self._store_evidence(
                workspace_id, f"pkg-{_package_hash(template)}", answer
            )
            changes = {
                n: m.model_copy(update={"status": "probed", "probe": evidence, "gate_errors": ()})
                for n, m in template.slots.items()
            }
        else:
            gate = answer.get("gate")
            code = str(answer.get("error", "probe_render_failed"))
            for name, module in template.slots.items():
                result = gate.get(name, {}) if gate else {}
                if gate and result.get("ok", True):
                    continue
                errors = _gate_errors(result) if gate else (code,)
                changes[name] = module.model_copy(
                    update={"status": "failed", "probe": None, "gate_errors": errors}
                )
            logger.warning("style package probe failed template=%s", template_id)
        return await self._save_slots(workspace_id, template, changes)

    async def probe_stills(self, workspace_id: str, template_id: str) -> list[bytes]:
        """The five stills of the template's latest probe; empty when no slot holds evidence."""
        template = await self._own(workspace_id, template_id)
        probe = next((m.probe for m in template.slots.values() if m.probe), None)
        if probe is None:
            return []

        def read() -> list[bytes]:
            return [b"".join(self._media.open_range(loc)) for loc in probe.still_locations]

        return await asyncio.to_thread(read)

    async def _store_evidence(
        self, workspace_id: str, sha256: str, answer: dict[str, Any]
    ) -> ProbeEvidence:
        from thoth_control_plane.infrastructure.style_sandbox_gateway import StyleProbeUnavailable

        # `sha256` is the slot hash and the package hash: a later probe never reuses these keys.
        prefix = f"style-probes/{workspace_id}/{sha256}"
        try:
            files = {"clip.mp4": base64.b64decode(answer["clip_mp4_base64"], validate=True)}
            stills = answer["stills_png_base64"]
            if len(stills) != PROBE_STILLS:
                raise ValueError("stills")
            for n, still in enumerate(stills):
                files[f"still-{n}.png"] = base64.b64decode(still, validate=True)
            if any(
                len(content) > (MAX_CLIP_BYTES if name == "clip.mp4" else MAX_STILL_BYTES)
                for name, content in files.items()
            ):
                raise ValueError("too_large")
        except (KeyError, TypeError, ValueError) as error:
            logger.warning("style probe answer refused: %s", type(error).__name__)
            raise StyleProbeUnavailable() from error

        def store() -> None:
            with tempfile.TemporaryDirectory() as directory:
                for name, content in files.items():
                    path = Path(directory) / name
                    path.write_bytes(content)
                    self._media.put_file(f"{prefix}/{name}", path)

        await asyncio.to_thread(store)
        return ProbeEvidence(
            clip_location=f"{prefix}/clip.mp4",
            still_locations=tuple(f"{prefix}/still-{n}.png" for n in range(PROBE_STILLS)),
            rendered_at=datetime.now(UTC),
        )

    async def approve_slot(
        self, workspace_id: str, template_id: str, slot: SlotName
    ) -> StyleTemplateView:
        template, module = await self._with_slot(workspace_id, template_id, slot)
        # The evidence lives under the module's own hash, so another source's evidence fails here.
        # A package probe's evidence is keyed by the hash of every slot, so another source fails.
        prefixes = (
            f"style-probes/{workspace_id}/{module.sha256}/",
            f"style-probes/{workspace_id}/pkg-{_package_hash(template)}/",
        )
        if (
            module.status != "probed"
            or module.probe is None
            or not module.probe.clip_location.startswith(prefixes)
        ):
            raise StyleTemplateRefused("slot_not_probed", 409)
        logger.info("style slot approved template=%s slot=%s", template_id, slot)
        return await self._save_slots(
            workspace_id, template, {slot: module.model_copy(update={"status": "approved"})}
        )

    async def evidence_location(
        self, workspace_id: str, template_id: str, slot: SlotName, name: str
    ) -> str:
        _, module = await self._with_slot(workspace_id, template_id, slot)
        probe = module.probe
        if probe is None:
            raise StyleNotFound()
        known = {
            "clip.mp4": probe.clip_location,
            **{f"still-{n}.png": loc for n, loc in enumerate(probe.still_locations)},
        }
        if name not in known:
            raise StyleNotFound()
        return known[name]
