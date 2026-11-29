"""Style templates and applying one to a draft (spec 2026-11-10); a workspace's own templates
and prompt to template (spec 2026-11-29)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from thoth_control_plane.api.dependencies import current_actor, current_principal
from thoth_control_plane.api.routes.edit_documents import _refused, _revision_conflict
from thoth_control_plane.application.edit_documents import (
    EditDocumentNotFound,
    EditDocumentRefused,
    EditorUnavailable,
    RestoreRevisionRequest,
)
from thoth_control_plane.application.ports import EditDocumentRevisionConflict
from thoth_control_plane.application.style_generator import (
    GenerateProjectNotFound,
    StyleGenerateInvalidOutput,
    StyleGenerateNotConfigured,
    StyleGenerateResult,
    StyleGenerateUnavailable,
    StyleGeneratorService,
)
from thoth_control_plane.application.styles import (
    AppliedStyleResult,
    ApplyStyleRequest,
    CreateStyleTemplateRequest,
    StyleNotFound,
    StyleRefused,
    StyleService,
    StyleSummary,
    StyleTemplateRefused,
    StyleTemplateService,
    StyleTemplateView,
    UpdateStyleTemplateRequest,
)
from thoth_control_plane.auth.models import Principal
from thoth_control_plane.domain import Actor, EditDocument
from thoth_control_plane.domain.edit_document_v2 import DocumentRevisionConflictBody
from thoth_control_plane.domain.style_generate import StyleGenerateRequest

router = APIRouter()


def get_style_service(request: Request) -> StyleService:
    state = request.app.state

    async def roles(project_id: str, document_id: str) -> dict[str, str]:
        # A draft made in Studio has no import: its clips name their beats themselves.
        try:
            inventory = await state.studio_import_service.get_inventory(project_id, document_id)
        except Exception:
            return {}
        return {item.item_id: item.role for item in inventory.items if item.role}

    return StyleService(
        templates=state.style_templates,
        documents=state.edit_document_service,
        narrations=getattr(state, "narration_service", None),
        roles=roles,
    )


Service = Annotated[StyleService, Depends(get_style_service)]
Caller = Annotated[Principal, Depends(current_principal)]

CONFLICT = {status.HTTP_409_CONFLICT: {"model": DocumentRevisionConflictBody}}


def _style_refused(error: StyleRefused) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail={"code": error.code})


@router.get("/projects/{project_id}/styles", response_model=list[StyleSummary])
async def list_styles(
    project_id: str,
    _: Annotated[Actor, Depends(current_actor)],
    principal: Caller,
    service: Service,
) -> list[StyleSummary]:
    return await service.list(principal.workspace_id)


@router.post(
    "/projects/{project_id}/edit-documents/{document_id}/style",
    response_model=AppliedStyleResult,
    responses=CONFLICT,
)
async def apply_style(
    project_id: str,
    document_id: str,
    payload: ApplyStyleRequest,
    _: Annotated[Actor, Depends(current_actor)],
    principal: Caller,
    service: Service,
) -> AppliedStyleResult | JSONResponse:
    try:
        return await service.apply(principal.workspace_id, project_id, document_id, payload)
    except StyleRefused as error:
        raise _style_refused(error) from error
    except (StyleNotFound, EditDocumentNotFound) as error:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from error
    except EditDocumentRevisionConflict as error:
        return _revision_conflict(error)
    except EditDocumentRefused as error:
        raise _refused() from error
    except EditorUnavailable as error:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from error


@router.post(
    "/projects/{project_id}/edit-documents/{document_id}/style/undo",
    response_model=EditDocument,
    responses=CONFLICT,
)
async def undo_style(
    project_id: str,
    document_id: str,
    payload: RestoreRevisionRequest,
    _: Annotated[Actor, Depends(current_actor)],
    service: Service,
) -> EditDocument | JSONResponse:
    try:
        return await service.undo(project_id, document_id, payload)
    except StyleRefused as error:
        raise _style_refused(error) from error
    except EditDocumentNotFound as error:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from error
    except EditDocumentRevisionConflict as error:
        return _revision_conflict(error)
    except EditDocumentRefused as error:
        raise _refused() from error
    except EditorUnavailable as error:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE) from error


# Workspace templates (spec 2026-11-29, 5.1). Another workspace's template answers exactly like a
# missing one; a built-in one is read and duplicated, never edited.

TemplateId = Annotated[str, Path(pattern=r"^[A-Za-z][A-Za-z0-9_-]{0,127}$")]
Writer = Annotated[Actor, Depends(current_actor)]


def get_template_service(request: Request) -> StyleTemplateService:
    return StyleTemplateService(request.app.state.style_templates)


def get_style_generator(request: Request) -> StyleGeneratorService:
    state = request.app.state
    if getattr(state, "project_store", None) is None:
        raise _coded(status.HTTP_503_SERVICE_UNAVAILABLE, "style_generate_unavailable")
    return StyleGeneratorService(
        projects=state.project_store,
        preferences=state.prompt_proposal_service,
        templates=state.style_templates,
        gateway=getattr(state, "style_generate_gateway", None),
    )


Templates = Annotated[StyleTemplateService, Depends(get_template_service)]
Generator = Annotated[StyleGeneratorService, Depends(get_style_generator)]

TEMPLATE_ERRORS: tuple[tuple[type[Exception], int, str], ...] = (
    (StyleNotFound, status.HTTP_404_NOT_FOUND, "style_not_found"),
    (GenerateProjectNotFound, status.HTTP_404_NOT_FOUND, "project_not_found"),
    (ValidationError, status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_style"),
    (
        StyleGenerateNotConfigured,
        status.HTTP_422_UNPROCESSABLE_ENTITY,
        "style_generate_not_configured",
    ),
    (StyleGenerateInvalidOutput, status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_provider_output"),
    (StyleGenerateUnavailable, status.HTTP_503_SERVICE_UNAVAILABLE, "style_generate_unavailable"),
)


def _coded(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code})


async def _template_answer(work):  # type: ignore[no-untyped-def]
    try:
        return await work
    except StyleTemplateRefused as error:
        raise _coded(error.status, error.code) from error
    except Exception as error:
        for kind, status_code, code in TEMPLATE_ERRORS:
            if isinstance(error, kind):
                raise _coded(status_code, code) from error
        raise


@router.get("/styles", response_model=list[StyleTemplateView])
async def list_templates(principal: Caller, templates: Templates) -> list[StyleTemplateView]:
    return await templates.list(principal.workspace_id)


@router.post("/styles", response_model=StyleTemplateView, status_code=status.HTTP_201_CREATED)
async def create_template(
    body: CreateStyleTemplateRequest, _: Writer, principal: Caller, templates: Templates
) -> StyleTemplateView:
    return await _template_answer(templates.create(principal.workspace_id, body))


@router.post("/styles/generate", response_model=StyleGenerateResult)
async def generate_template(
    body: StyleGenerateRequest, _: Writer, principal: Caller, generator: Generator
) -> StyleGenerateResult:
    """Prompt to template: an unsaved proposal; POST /styles saves it (spec 2026-11-29, 4.2)."""
    return await _template_answer(generator.generate(principal.workspace_id, body))


@router.get("/styles/{template_id}", response_model=StyleTemplateView)
async def get_template(
    template_id: TemplateId, principal: Caller, templates: Templates
) -> StyleTemplateView:
    return await _template_answer(templates.get(principal.workspace_id, template_id))


@router.post(
    "/styles/{template_id}/duplicate",
    response_model=StyleTemplateView,
    status_code=status.HTTP_201_CREATED,
)
async def duplicate_template(
    template_id: TemplateId, _: Writer, principal: Caller, templates: Templates
) -> StyleTemplateView:
    return await _template_answer(templates.duplicate(principal.workspace_id, template_id))


@router.put("/styles/{template_id}", response_model=StyleTemplateView)
async def update_template(
    template_id: TemplateId,
    body: UpdateStyleTemplateRequest,
    _: Writer,
    principal: Caller,
    templates: Templates,
) -> StyleTemplateView:
    return await _template_answer(templates.update(principal.workspace_id, template_id, body))


@router.delete(
    "/styles/{template_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response
)
async def archive_template(
    template_id: TemplateId, _: Writer, principal: Caller, templates: Templates
) -> Response:
    """Archive every revision; drafts that use the template keep narrating with it."""
    await _template_answer(templates.archive(principal.workspace_id, template_id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
