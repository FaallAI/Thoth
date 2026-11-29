"""The caller's workspace skills (spec 2026-11-29, 5.2).

The workspace is always the caller's own; another workspace's skill answers exactly like a
missing one.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response, status

from thoth_control_plane.api.dependencies import current_actor, current_principal
from thoth_control_plane.application.skills import (
    SkillCreate,
    SkillImport,
    SkillNotFound,
    SkillPatch,
    SkillRefused,
    SkillService,
    SkillsUnavailable,
    SkillView,
)
from thoth_control_plane.auth.models import Principal
from thoth_control_plane.domain import Actor
from thoth_control_plane.domain.skills import SkillTarget, WorkspaceSkill

router = APIRouter(prefix="/skills")

SkillId = Annotated[str, Path(pattern=r"^skl_[0-9a-f]{24}$")]


def get_skill_service(request: Request) -> SkillService:
    return SkillService(getattr(request.app.state, "skill_store", None))


Service = Annotated[SkillService, Depends(get_skill_service)]
Caller = Annotated[Principal, Depends(current_principal)]
Writer = Annotated[Actor, Depends(current_actor)]


def _coded(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code})


async def _answer(work):  # type: ignore[no-untyped-def]
    try:
        return await work
    except SkillNotFound as error:
        raise _coded(status.HTTP_404_NOT_FOUND, "skill_not_found") from error
    except SkillRefused as error:
        raise _coded(error.status, error.code) from error
    except SkillsUnavailable as error:
        raise _coded(status.HTTP_503_SERVICE_UNAVAILABLE, "skills_unavailable") from error


@router.get("", response_model=list[WorkspaceSkill])
async def list_skills(
    principal: Caller, service: Service, target: SkillTarget | None = None
) -> list[WorkspaceSkill]:
    return await _answer(service.list(principal.workspace_id, target))


@router.post("", response_model=WorkspaceSkill, status_code=status.HTTP_201_CREATED)
async def create_skill(
    body: SkillCreate, _: Writer, principal: Caller, service: Service
) -> WorkspaceSkill:
    return await _answer(service.create_from(principal.workspace_id, body))


@router.post("/import", response_model=WorkspaceSkill, status_code=status.HTTP_201_CREATED)
async def import_skill(
    body: SkillImport, _: Writer, principal: Caller, service: Service
) -> WorkspaceSkill:
    """A pasted or uploaded `SKILL.md`: frontmatter between `---` lines, then the instructions."""
    return await _answer(service.import_markdown(principal.workspace_id, body))


@router.get("/{skill_id}", response_model=SkillView)
async def get_skill(skill_id: SkillId, principal: Caller, service: Service) -> SkillView:
    return await _answer(service.get(principal.workspace_id, skill_id))


@router.patch("/{skill_id}", response_model=WorkspaceSkill)
async def patch_skill(
    skill_id: SkillId, body: SkillPatch, _: Writer, principal: Caller, service: Service
) -> WorkspaceSkill:
    return await _answer(service.patch(principal.workspace_id, skill_id, body))


@router.delete("/{skill_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
async def delete_skill(
    skill_id: SkillId, _: Writer, principal: Caller, service: Service
) -> Response:
    await _answer(service.delete(principal.workspace_id, skill_id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
