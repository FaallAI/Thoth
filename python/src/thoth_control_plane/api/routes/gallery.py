"""The template and skill gallery, and creator-approved publishing (spec 2026-11-29, 5.3).

Only a platform admin asks to publish or browses private items; only the creator's workspace
decides; the public gallery never names the workspace an item came from.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Request, status

from thoth_control_plane.api.dependencies import current_actor, current_principal, platform_actor
from thoth_control_plane.application.gallery import (
    GalleryCandidate,
    GalleryInstallResult,
    GalleryNotFound,
    GalleryRefused,
    GalleryService,
    GalleryUnavailable,
    PublishDecisionRequest,
    PublishRequestCreate,
)
from thoth_control_plane.application.skills import SkillRefused
from thoth_control_plane.application.styles import StyleTemplateRefused
from thoth_control_plane.auth.models import Principal
from thoth_control_plane.domain import Actor
from thoth_control_plane.domain.gallery import GalleryItem, GalleryKind, GalleryPublishRequest

router = APIRouter()

GalleryId = Annotated[str, Path(pattern=r"^gal_[0-9a-f]{24}$")]
RequestId = Annotated[str, Path(pattern=r"^gpr_[0-9a-f]{24}$")]


def get_gallery_service(request: Request) -> GalleryService:
    state = request.app.state
    return GalleryService(
        getattr(state, "gallery_store", None),
        getattr(state, "skill_store", None),
        state.style_templates,
    )


Service = Annotated[GalleryService, Depends(get_gallery_service)]
Caller = Annotated[Principal, Depends(current_principal)]
Writer = Annotated[Actor, Depends(current_actor)]
Admin = Annotated[Actor, Depends(platform_actor)]


def _coded(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code})


async def _answer(work):  # type: ignore[no-untyped-def]
    try:
        return await work
    except GalleryNotFound as error:
        raise _coded(status.HTTP_404_NOT_FOUND, "gallery_not_found") from error
    except (GalleryRefused, SkillRefused, StyleTemplateRefused) as error:
        raise _coded(error.status, error.code) from error
    except GalleryUnavailable as error:
        raise _coded(status.HTTP_503_SERVICE_UNAVAILABLE, "gallery_unavailable") from error


@router.get("/gallery", response_model=list[GalleryItem])
async def list_gallery(
    _: Caller, service: Service, kind: GalleryKind | None = None
) -> list[GalleryItem]:
    return await _answer(service.list_published(kind))


@router.post(
    "/gallery/{gallery_id}/install",
    response_model=GalleryInstallResult,
    status_code=status.HTTP_201_CREATED,
)
async def install_gallery_item(
    gallery_id: GalleryId, _: Writer, principal: Caller, service: Service
) -> GalleryInstallResult:
    """The frozen snapshot copied into the caller's workspace as its own editable item."""
    return await _answer(service.install(principal.workspace_id, gallery_id))


@router.get("/gallery/publish-requests", response_model=list[GalleryPublishRequest])
async def list_publish_requests(principal: Caller, service: Service) -> list[GalleryPublishRequest]:
    """The caller's workspace's requests; a platform admin sees every one."""
    return await _answer(service.list_requests(principal))


@router.post(
    "/gallery/publish-requests",
    response_model=GalleryPublishRequest,
    status_code=status.HTTP_201_CREATED,
)
async def request_publish(
    body: PublishRequestCreate, _: Admin, principal: Caller, service: Service
) -> GalleryPublishRequest:
    """A platform admin's ask; it waits for the creator, unless the item is the admin's own."""
    return await _answer(service.request_publish(principal, body))


@router.post("/gallery/publish-requests/{request_id}/decide", response_model=GalleryPublishRequest)
async def decide_publish_request(
    request_id: RequestId,
    body: PublishDecisionRequest,
    _: Writer,
    principal: Caller,
    service: Service,
) -> GalleryPublishRequest:
    return await _answer(service.decide(principal, request_id, body))


@router.get("/admin/gallery/candidates", response_model=list[GalleryCandidate])
async def list_gallery_candidates(_: Admin, service: Service) -> list[GalleryCandidate]:
    """Every workspace's private templates and skills, for the operator's review."""
    return await _answer(service.candidates())
