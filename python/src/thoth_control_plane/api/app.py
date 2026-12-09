"""FastAPI application factory."""

import asyncio
import contextlib
import functools
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Request, Response, status
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.sessions import SessionMiddleware
from temporalio.service import RPCError

from thoth_control_plane import metering
from thoth_control_plane.acquisition.accounts.profiles import AccountProfiles
from thoth_control_plane.acquisition.accounts.vault import Vault
from thoth_control_plane.api.routes.auth import router as auth_router
from thoth_control_plane.api.routes.billing import router as billing_router
from thoth_control_plane.api.routes.billing_webhooks import router as billing_webhook_router
from thoth_control_plane.api.routes.edit_documents import router as edit_document_router
from thoth_control_plane.api.routes.editor_assets import router as editor_asset_router
from thoth_control_plane.api.routes.gallery import router as gallery_router
from thoth_control_plane.api.routes.health import router as health_router
from thoth_control_plane.api.routes.inbox import router as inbox_router
from thoth_control_plane.api.routes.internal_render_jobs import router as internal_render_router
from thoth_control_plane.api.routes.me import router as me_router
from thoth_control_plane.api.routes.narrations import router as narration_router
from thoth_control_plane.api.routes.projects import router as project_router
from thoth_control_plane.api.routes.prompt_lab import router as prompt_lab_router
from thoth_control_plane.api.routes.prompt_proposals import router as prompt_proposal_router
from thoth_control_plane.api.routes.render_jobs import router as render_job_router
from thoth_control_plane.api.routes.skills import router as skill_router
from thoth_control_plane.api.routes.source_accounts import router as source_account_router
from thoth_control_plane.api.routes.studio_imports import router as studio_import_router
from thoth_control_plane.api.routes.studio_review import router as studio_review_router
from thoth_control_plane.api.routes.styles import router as style_router
from thoth_control_plane.api.routes.usage import router as usage_router
from thoth_control_plane.api.routes.workflow_runs import router as workflow_run_router
from thoth_control_plane.api.routes.workflow_studio_imports import router as workflow_studio_router
from thoth_control_plane.api.routes.workflows import router as workflow_router
from thoth_control_plane.api.routes.workspace_library import router as workspace_library_router
from thoth_control_plane.application import (
    ApprovalNotAllowed,
    ArtifactNotFound,
    IdempotencyConflict,
    UnavailableWorkflowGateway,
    UnsupportedPlatform,
    WorkflowGateway,
    WorkflowNotFound,
    WorkflowNotReady,
    WorkflowService,
)
from thoth_control_plane.application.edit_documents import EditDocumentNotFound, EditDocumentService
from thoth_control_plane.application.editor_asset_ports import EditorAssetRepository
from thoth_control_plane.application.editor_asset_uploads import (
    EditorAssetUploadService,
    sweep_unregistered_uploads,
)
from thoth_control_plane.application.editor_assets import EditorAssetService
from thoth_control_plane.application.narrations import NarrationService
from thoth_control_plane.application.ports import (
    EditDocumentRepository,
    PromptLabRepository,
    StudioImportRepository,
)
from thoth_control_plane.application.prompt_lab import PromptLabService
from thoth_control_plane.application.prompt_proposal_ports import (
    PromptProposalRepository as C2ProposalRepository,
)
from thoth_control_plane.application.prompt_proposal_ports import (
    PromptProposalWorkflowGateway as C2ProposalGateway,
)
from thoth_control_plane.application.prompt_proposals import PromptProposalService
from thoth_control_plane.application.render_bundles import RenderPresetSettings
from thoth_control_plane.application.render_jobs import RenderJobService
from thoth_control_plane.application.sfx_library import SfxAssets
from thoth_control_plane.application.story_assist import StoryAssistService
from thoth_control_plane.application.studio_imports import StudioImportService
from thoth_control_plane.application.studio_review import StudioReviewService
from thoth_control_plane.application.studio_review_ports import StudioReviewRepository
from thoth_control_plane.application.workflow_runs import ProjectNotFound, RunNotFailed
from thoth_control_plane.application.workflow_studio_imports import WorkflowStudioImportService
from thoth_control_plane.application.workspace_library import WorkspaceLibraryService
from thoth_control_plane.auth.mailer import Mailer, mailer_from
from thoth_control_plane.auth.providers import IdentityProvider, build_providers
from thoth_control_plane.auth.service import SignInService
from thoth_control_plane.billing import BillingUnavailable, PlanLimitReached
from thoth_control_plane.config import Settings
from thoth_control_plane.domain.cursors import InvalidCursor
from thoth_control_plane.domain.prompt_proposals import PromptProviderDefinition
from thoth_control_plane.infrastructure.account_store import AccountStore
from thoth_control_plane.infrastructure.artifact_root import LocalArtifactRoot
from thoth_control_plane.infrastructure.billing_store import BillingStore
from thoth_control_plane.infrastructure.editor_asset_repository import (
    PostgresEditorAssetRepository,
)
from thoth_control_plane.infrastructure.editor_preview import EditorPreviewSigner
from thoth_control_plane.infrastructure.editor_repository import PostgresEditDocumentRepository
from thoth_control_plane.infrastructure.media_probe import probe_media
from thoth_control_plane.infrastructure.media_store import (
    MediaStore,
    MeteredMediaStore,
    build_media_store,
)
from thoth_control_plane.infrastructure.narration_gateway import TemporalNarrationGateway
from thoth_control_plane.infrastructure.narration_store import NarrationStore
from thoth_control_plane.infrastructure.project_store import ProjectStore, ProjectStoreUnavailable
from thoth_control_plane.infrastructure.prompt_proposal_gateway import (
    TemporalPromptProposalGateway,
)
from thoth_control_plane.infrastructure.prompt_proposal_repository import (
    PostgresPromptProposalRepository,
)
from thoth_control_plane.infrastructure.prompt_provider import (
    public_prompt_provider_catalog,
)
from thoth_control_plane.infrastructure.prompt_repository import PostgresPromptLabRepository
from thoth_control_plane.infrastructure.render_job_repository import PostgresRenderJobRepository
from thoth_control_plane.infrastructure.renderer_gateway import (
    HttpRendererGateway,
    UnavailableRendererGateway,
)
from thoth_control_plane.infrastructure.report_store import Reports, ReportStore
from thoth_control_plane.infrastructure.source_account_store import SourceAccountStore
from thoth_control_plane.infrastructure.step_store import StepStore
from thoth_control_plane.infrastructure.story_assist_gateway import TemporalStoryAssistGateway
from thoth_control_plane.infrastructure.studio_import_repository import (
    PostgresStudioImportRepository,
)
from thoth_control_plane.infrastructure.studio_review_repository import (
    PostgresStudioReviewRepository,
)
from thoth_control_plane.infrastructure.style_generate_gateway import (
    TemporalStyleGenerateGateway,
)
from thoth_control_plane.infrastructure.style_harness_gateway import TemporalStyleHarnessGateway
from thoth_control_plane.infrastructure.style_sandbox_gateway import build_style_sandbox_gateway
from thoth_control_plane.infrastructure.temporal_gateway import TemporalWorkflowGateway
from thoth_control_plane.infrastructure.usage_store import UsageStore
from thoth_control_plane.infrastructure.workflow_run_store import (
    WorkflowRunStore,
    WorkflowRunsUnavailable,
)
from thoth_control_plane.infrastructure.workspace_asset_repository import (
    PostgresWorkspaceAssetRepository,
)
from thoth_control_plane.infrastructure.xendit import XenditInvoices
from thoth_control_plane.observability import configure_provider_logging

CONTRACT_VERSION = "1"

#: One staged clip is bounded well below this; the renderer never streams.
RENDER_ASSET_MAX_BYTES = 1024 * 1024 * 1024
#: How often the deadline scan runs. It is a bounded sweep, never a queue.
RENDER_RECONCILE_INTERVAL_SECONDS = 60
#: How often uploads a killed process left unregistered are removed.
UPLOAD_SWEEP_INTERVAL_SECONDS = 3600


def _preview_signer(settings: Settings) -> EditorPreviewSigner | None:
    """Build the preview signer only when an operator supplied a signing key."""
    if settings.THOTH_EDITOR_PREVIEW_SIGNING_KEY is None:
        return None
    return EditorPreviewSigner(
        key=settings.THOTH_EDITOR_PREVIEW_SIGNING_KEY.get_secret_value(),
        ttl_seconds=settings.THOTH_EDITOR_PREVIEW_TTL_SECONDS,
    )


def _render_job_service(
    settings: Settings,
    editor_repository: EditDocumentRepository | None,
    editor_asset_repository: EditorAssetRepository | None,
    studio_import_repository: StudioImportRepository | None,
    media: MediaStore,
    billing: BillingStore | None = None,
    styles: Any = None,
) -> RenderJobService:
    """Compose the render service from settings, degrading instead of failing.

    A missing database or renderer only makes render unavailable: every other
    part of the control plane must still start and serve.
    """
    database_url = settings.THOTH_EDITOR_DATABASE_URL
    renderer = (
        HttpRendererGateway(
            base_url=str(settings.THOTH_RENDERER_INTERNAL_URL),
            credential=settings.THOTH_RENDERER_INTERNAL_CREDENTIAL,  # type: ignore[arg-type]
        )
        if settings.renderer_enabled
        else UnavailableRendererGateway()
    )
    return RenderJobService(
        jobs=(
            PostgresRenderJobRepository(database_url.get_secret_value())
            if database_url is not None
            else None
        ),
        documents=editor_repository,
        assets=editor_asset_repository,
        artifacts=LocalArtifactRoot(settings.THOTH_CONTROL_PLANE_ARTIFACT_ROOT, media),
        renderer=renderer,
        settings=RenderPresetSettings(
            preset_id=settings.THOTH_RENDER_PRESET_ID,
            renderer_version=settings.THOTH_RENDERER_VERSION,
            max_asset_bytes=RENDER_ASSET_MAX_BYTES,
        ),
        max_render_seconds=settings.THOTH_RENDER_MAX_SECONDS,
        imports=studio_import_repository,
        billing=billing,
        styles=styles,
    )


async def _reconcile_render_deadlines(service: RenderJobService, interval: float) -> None:
    """Close jobs that outlived their deadline; nothing here starts a render."""
    while True:
        await asyncio.sleep(interval)
        with contextlib.suppress(Exception):
            await service.reconcile_expired(datetime.now(UTC))


async def _sweep_uploads(
    media: MediaStore, assets: EditorAssetRepository, interval: float, *, delete: bool
) -> None:
    """Sweep at startup, then on an interval; a failed pass deletes nothing and waits."""
    while True:
        with contextlib.suppress(Exception):
            await sweep_unregistered_uploads(media, assets, datetime.now(UTC), delete=delete)
        await asyncio.sleep(interval)


def _source_account_store(settings: Settings) -> SourceAccountStore | None:
    """The source-account store, when the vault key and the editor database are configured."""
    vault = Vault.from_key(settings.account_vault_key)
    if vault is None or settings.THOTH_EDITOR_DATABASE_URL is None:
        return None
    return SourceAccountStore.connect(settings.THOTH_EDITOR_DATABASE_URL.get_secret_value(), vault)


def _account_profiles(settings: Settings) -> AccountProfiles | None:
    """Sealed browser profiles, removed with their account (spec 2026-10-13, 3.2)."""
    vault = Vault.from_key(settings.account_vault_key)
    return None if vault is None else AccountProfiles(vault, settings.THOTH_ACCOUNT_PROFILE_DIR)


def _story_assist_service(app: FastAPI, gateway: Any) -> StoryAssistService:
    return StoryAssistService(
        documents=app.state.edit_document_service,
        preferences=app.state.prompt_proposal_service,
        prompts=app.state.prompt_lab_service,
        context=app.state.workflow_studio_service.story_context,
        gateway=gateway,
        skills=getattr(app.state, "skill_store", None),
    )


def _style_templates(settings: Settings) -> Any:
    """Style templates (spec 2026-11-10): the built-in ones even without the editor database."""
    from thoth_control_plane.infrastructure.style_template_repository import (
        MemoryStyleTemplateRepository,
        PostgresStyleTemplateRepository,
    )

    database = settings.THOTH_EDITOR_DATABASE_URL
    if database is None:
        return MemoryStyleTemplateRepository()
    return PostgresStyleTemplateRepository(database.get_secret_value())


def _style_harness_runs(settings: Settings) -> Any:
    """Harness runs live in the editor database; in memory without one."""
    from thoth_control_plane.infrastructure.style_harness_repository import (
        InMemoryStyleHarnessRunRepository,
        StyleHarnessRunRepository,
    )

    database = settings.THOTH_EDITOR_DATABASE_URL
    if database is None:
        return InMemoryStyleHarnessRunRepository()
    return StyleHarnessRunRepository(database.get_secret_value())


def _skill_store(settings: Settings) -> Any:
    """Workspace skills (spec 2026-11-29): none without the editor database."""
    from thoth_control_plane.infrastructure.skills_store import SkillStore

    database = settings.THOTH_EDITOR_DATABASE_URL
    return SkillStore.connect(database.get_secret_value()) if database is not None else None


def _gallery_store(settings: Settings) -> Any:
    """The template and skill gallery (spec 2026-11-29): none without the editor database."""
    from thoth_control_plane.infrastructure.skills_store import GalleryStore

    database = settings.THOTH_EDITOR_DATABASE_URL
    return GalleryStore.connect(database.get_secret_value()) if database is not None else None


def _narration_service(app: FastAPI, settings: Settings, gateway: Any) -> NarrationService:
    """Narration (spec 2026-10-31): unavailable without the editor database or Temporal."""
    database = settings.THOTH_EDITOR_DATABASE_URL

    async def source_run(project_id: str, document_id: str) -> str | None:
        try:
            inventory = await app.state.studio_import_service.get_inventory(project_id, document_id)
        except EditDocumentNotFound:  # a draft made in Studio has no import, so no run
            return None
        return inventory.source_workflow_id

    async def roles(project_id: str, document_id: str) -> dict[str, str]:
        try:
            inventory = await app.state.studio_import_service.get_inventory(project_id, document_id)
        except Exception:  # a draft made in Studio names its beats itself
            return {}
        return {item.item_id: item.role for item in inventory.items if item.role}

    return NarrationService(
        store=NarrationStore(database.get_secret_value()) if database is not None else None,
        documents=app.state.edit_document_service,
        source_run=source_run,
        roles=roles,
        preferences=app.state.prompt_proposal_service,
        gateway=gateway,
        styles=getattr(app.state, "style_templates", None),
    )


def create_app(
    settings: Settings | None = None,
    gateway: WorkflowGateway | None = None,
    editor_repository: EditDocumentRepository | None = None,
    prompt_repository: PromptLabRepository | None = None,
    prompt_proposal_repository: C2ProposalRepository | None = None,
    prompt_proposal_gateway: C2ProposalGateway | None = None,
    prompt_provider_catalog: tuple[PromptProviderDefinition, ...] | None = None,
    editor_asset_repository: EditorAssetRepository | None = None,
    render_job_service: RenderJobService | None = None,
    studio_review_repository: StudioReviewRepository | None = None,
    studio_import_repository: StudioImportRepository | None = None,
    source_account_store: SourceAccountStore | None = None,
    account_profiles: AccountProfiles | None = None,
    report_store: Reports | None = None,
    project_store: ProjectStore | None = None,
    workflow_run_store: WorkflowRunStore | None = None,
    account_store: AccountStore | None = None,
    mailer: Mailer | None = None,
    identity_providers: dict[str, IdentityProvider] | None = None,
    usage_store: UsageStore | None = None,
    step_store: StepStore | None = None,
    billing_store: BillingStore | None = None,
) -> FastAPI:
    """Create an isolated v1 API application for the supplied workflow gateway."""
    settings = settings or Settings()  # type: ignore[call-arg]
    # The session check runs Scrapling in this process, so its log records are redacted too.
    configure_provider_logging()
    if editor_repository is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        editor_repository = PostgresEditDocumentRepository(
            settings.THOTH_EDITOR_DATABASE_URL.get_secret_value()
        )
    if editor_asset_repository is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        editor_asset_repository = PostgresEditorAssetRepository(
            settings.THOTH_EDITOR_DATABASE_URL.get_secret_value()
        )
    if prompt_repository is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        prompt_repository = PostgresPromptLabRepository(
            settings.THOTH_EDITOR_DATABASE_URL.get_secret_value()
        )
    if prompt_proposal_repository is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        prompt_proposal_repository = PostgresPromptProposalRepository(
            settings.THOTH_EDITOR_DATABASE_URL.get_secret_value()
        )
    if studio_review_repository is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        studio_review_repository = PostgresStudioReviewRepository(
            settings.THOTH_EDITOR_DATABASE_URL.get_secret_value()
        )
    if studio_import_repository is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        studio_import_repository = PostgresStudioImportRepository(
            settings.THOTH_EDITOR_DATABASE_URL.get_secret_value()
        )
    effective_catalog = (
        prompt_provider_catalog
        if prompt_provider_catalog is not None
        else public_prompt_provider_catalog(settings)
    )
    prompt_proposal_service = PromptProposalService(
        prompt_repository=prompt_repository,
        proposal_repository=prompt_proposal_repository,
        catalog=effective_catalog,
        gateway=prompt_proposal_gateway,
    )

    # One store for every route; building it does no I/O, so the API still starts with the
    # store down and only the media routes answer 503 (spec 2026-10-17, render storage).
    media = MeteredMediaStore(build_media_store(settings))
    if billing_store is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        billing_store = BillingStore.connect(settings.THOTH_EDITOR_DATABASE_URL.get_secret_value())
    style_templates = _style_templates(settings)
    render_service = render_job_service or _render_job_service(
        settings,
        editor_repository,
        editor_asset_repository,
        studio_import_repository,
        media,
        billing_store,
        style_templates,
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        resolved_gateway = gateway
        try:
            if resolved_gateway is None:
                resolved_gateway = await TemporalWorkflowGateway.connect(settings)
            checker: Any = getattr(resolved_gateway, "check_connection", None)
            if checker is not None and not await checker():
                raise WorkflowNotReady
        except (OSError, RPCError, WorkflowNotReady):
            app.state.workflow_ready = False
            app.state.workflow_gateway = UnavailableWorkflowGateway()
            app.state.workflow_service = WorkflowService(UnavailableWorkflowGateway())
        else:
            app.state.workflow_ready = True
            app.state.workflow_gateway = resolved_gateway
            app.state.workflow_service = WorkflowService(resolved_gateway)
        effective_gateway = prompt_proposal_gateway
        if effective_gateway is None and isinstance(resolved_gateway, TemporalWorkflowGateway):
            effective_gateway = TemporalPromptProposalGateway(resolved_gateway.client)
        app.state.prompt_proposal_service = PromptProposalService(
            prompt_repository=prompt_repository,
            proposal_repository=prompt_proposal_repository,
            catalog=effective_catalog,
            gateway=effective_gateway,
        )
        app.state.story_assist_service = _story_assist_service(
            app,
            TemporalStoryAssistGateway(resolved_gateway.client)
            if isinstance(resolved_gateway, TemporalWorkflowGateway)
            else None,
        )
        app.state.narration_service = _narration_service(
            app,
            settings,
            TemporalNarrationGateway(resolved_gateway.client)
            if isinstance(resolved_gateway, TemporalWorkflowGateway)
            else None,
        )
        if isinstance(resolved_gateway, TemporalWorkflowGateway):
            app.state.style_generate_gateway = TemporalStyleGenerateGateway(resolved_gateway.client)
            app.state.style_harness_gateway = TemporalStyleHarnessGateway(resolved_gateway.client)
        # One bounded pass first, so a job left active by a restart is closed
        # rather than resumed, then the same pass on a cancellable interval.
        with contextlib.suppress(Exception):
            await render_service.reconcile_expired(datetime.now(UTC))
        tasks = [
            asyncio.create_task(
                _reconcile_render_deadlines(render_service, RENDER_RECONCILE_INTERVAL_SECONDS)
            )
        ]
        if editor_asset_repository is not None:
            tasks.append(
                asyncio.create_task(
                    _sweep_uploads(
                        media,
                        editor_asset_repository,
                        UPLOAD_SWEEP_INTERVAL_SECONDS,
                        delete=settings.THOTH_UPLOAD_SWEEP_DELETE,
                    )
                )
            )
        try:
            yield
        finally:
            for task in tasks:
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task

    app = FastAPI(
        title="Thoth Control Plane",
        version=CONTRACT_VERSION,
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.workflow_ready = gateway is not None
    app.state.workflow_gateway = gateway or UnavailableWorkflowGateway()
    app.state.workflow_service = WorkflowService(gateway or UnavailableWorkflowGateway())
    app.state.edit_document_service = EditDocumentService(editor_repository)
    app.state.editor_asset_service = EditorAssetService(editor_asset_repository)
    app.state.editor_asset_upload_service = EditorAssetUploadService(
        editor_asset_repository,
        LocalArtifactRoot(settings.THOTH_CONTROL_PLANE_ARTIFACT_ROOT, media),
        functools.partial(probe_media, settings.THOTH_FFPROBE),
    )
    app.state.editor_preview_signer = _preview_signer(settings)
    app.state.prompt_lab_service = PromptLabService(prompt_repository)
    app.state.prompt_proposal_service = prompt_proposal_service
    app.state.render_job_service = render_service
    app.state.studio_review_service = StudioReviewService(studio_review_repository)
    app.state.studio_import_service = StudioImportService(studio_import_repository)
    app.state.style_templates = style_templates
    app.state.style_sandbox_gateway = build_style_sandbox_gateway(settings)
    app.state.style_harness_runs = _style_harness_runs(settings)
    app.state.style_harness_gateway = None  # the lifespan's Temporal client sets it
    app.state.skill_store = _skill_store(settings)
    app.state.gallery_store = _gallery_store(settings)
    # Prompt to template waits for the lifespan's Temporal client (spec 2026-11-29, 4.2).
    app.state.style_generate_gateway = None
    app.state.source_account_store = source_account_store or _source_account_store(settings)
    app.state.account_profiles = account_profiles or _account_profiles(settings)
    # A missing database only makes report downloads answer 503; the rest still serves.
    if report_store is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        report_store = ReportStore.connect(settings.THOTH_EDITOR_DATABASE_URL.get_secret_value())
    app.state.report_store = report_store
    if project_store is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        project_store = ProjectStore.connect(settings.THOTH_EDITOR_DATABASE_URL.get_secret_value())
    app.state.project_store = project_store
    if workflow_run_store is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        workflow_run_store = WorkflowRunStore.connect(
            settings.THOTH_EDITOR_DATABASE_URL.get_secret_value()
        )
    app.state.workflow_run_store = workflow_run_store
    app.state.workflow_studio_service = WorkflowStudioImportService(
        runs=workflow_run_store,
        reports=report_store,
        media=media,
        assets=editor_asset_repository,
        imports=app.state.studio_import_service,
        probe=functools.partial(probe_media, settings.THOTH_FFPROBE),
    )
    # Unavailable until the lifespan reaches Temporal; the worker holds the provider credentials.
    app.state.story_assist_service = _story_assist_service(app, None)
    app.state.sfx_assets = (
        SfxAssets(
            assets=editor_asset_repository,
            media=media,
            probe=functools.partial(probe_media, settings.THOTH_FFPROBE),
        )
        if editor_asset_repository is not None
        else None
    )
    app.state.workspace_library_service = (
        WorkspaceLibraryService(
            PostgresWorkspaceAssetRepository(settings.THOTH_EDITOR_DATABASE_URL.get_secret_value()),
            LocalArtifactRoot(settings.THOTH_CONTROL_PLANE_ARTIFACT_ROOT, media),
            functools.partial(probe_media, settings.THOTH_FFPROBE),
            media,
            app.state.sfx_assets,
            Path(settings.THOTH_FFMPEG),
        )
        if settings.THOTH_EDITOR_DATABASE_URL is not None and app.state.sfx_assets is not None
        else None
    )
    app.state.narration_service = _narration_service(app, settings, None)
    if usage_store is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        usage_store = UsageStore.connect(settings.THOTH_EDITOR_DATABASE_URL.get_secret_value())
    app.state.usage_store = usage_store
    # The step store reads the same editor database; building it does no I/O, so the steps
    # endpoint degrades to an empty page when the database is unconfigured.
    if step_store is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        step_store = StepStore.connect(settings.THOTH_EDITOR_DATABASE_URL.get_secret_value())
    app.state.step_store = step_store
    app.state.billing_store = billing_store
    app.state.payments = (
        XenditInvoices(settings.THOTH_XENDIT_SECRET_KEY.get_secret_value())  # type: ignore[union-attr]
        if settings.billing_enabled
        else None
    )
    if usage_store is not None:
        metering.install(usage_store)
    if account_store is None and settings.THOTH_EDITOR_DATABASE_URL is not None:
        account_store = AccountStore.connect(settings.THOTH_EDITOR_DATABASE_URL.get_secret_value())
    auth_secret = (
        settings.THOTH_AUTH_SECRET.get_secret_value() if settings.THOTH_AUTH_SECRET else None
    )
    app.state.sign_in = (
        None
        if account_store is None
        else SignInService(account_store, mailer or mailer_from(settings), auth_secret)
    )
    app.state.auth_providers = (
        identity_providers if identity_providers is not None else build_providers(settings)
    )
    if app.state.sign_in is not None and settings.password_sign_in_enabled:
        logging.getLogger(__name__).warning(
            "the env username and password sign-in is on: for development only"
        )
    if auth_secret is not None:
        # Authlib keeps the OAuth state and PKCE verifier here, only on /auth, for 10 minutes.
        app.add_middleware(
            SessionMiddleware,
            secret_key=auth_secret,
            session_cookie="thoth_oauth",
            max_age=600,
            path="/auth",
            same_site="lax",
            https_only=settings.cookie_secure,
        )
    app.state.media_store = media

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.THOTH_CONTROL_PLANE_CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["GET", "PATCH", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "Idempotency-Key",
            "Last-Event-ID",
        ],
        expose_headers=["X-Thoth-Contract-Version"],
    )

    exception_statuses = {
        ArtifactNotFound: status.HTTP_404_NOT_FOUND,
        IdempotencyConflict: status.HTTP_409_CONFLICT,
        ApprovalNotAllowed: status.HTTP_409_CONFLICT,
        RunNotFailed: status.HTTP_409_CONFLICT,
        WorkflowNotFound: status.HTTP_404_NOT_FOUND,
        WorkflowNotReady: status.HTTP_503_SERVICE_UNAVAILABLE,
        ProjectNotFound: status.HTTP_404_NOT_FOUND,
    }

    for exception_type, status_code in exception_statuses.items():

        @app.exception_handler(exception_type)
        async def workflow_error_handler(
            request: Request,
            exc: Exception,
            mapped_status: int = status_code,
        ) -> JSONResponse:
            return JSONResponse(status_code=mapped_status, content={"detail": str(exc)})

    @app.exception_handler(InvalidCursor)
    async def invalid_cursor_handler(request: Request, exc: Exception) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, content={"detail": "invalid_cursor"}
        )

    @app.exception_handler(PlanLimitReached)
    async def plan_limit_handler(request: Request, exc: Exception) -> JSONResponse:
        assert isinstance(exc, PlanLimitReached)
        return JSONResponse(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            content={
                "detail": {
                    "code": "plan_limit_reached",
                    "kind": exc.kind,
                    "used": exc.used,
                    "allowance": exc.allowance,
                    "period_end": exc.period_end.isoformat() if exc.period_end else None,
                }
            },
        )

    @app.exception_handler(BillingUnavailable)
    async def billing_unavailable_handler(request: Request, exc: Exception) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"detail": "billing_unavailable"},
        )

    @app.exception_handler(WorkflowRunsUnavailable)
    async def workflow_runs_unavailable_handler(request: Request, exc: Exception) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"detail": "workflow_runs_unavailable"},
        )

    @app.exception_handler(ProjectStoreUnavailable)
    async def project_store_unavailable_handler(request: Request, exc: Exception) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"detail": "project_store_unavailable"},
        )

    @app.exception_handler(UnsupportedPlatform)
    async def unsupported_platform_handler(request: Request, exc: Exception) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={"detail": {"code": "unsupported_platform"}},
        )

    # A required Idempotency-Key header is part of the OpenAPI contract (so
    # generated clients cannot omit it), but FastAPI's own missing-header error
    # exposes raw pydantic loc/msg detail. The same applies to an asset page
    # token, which would otherwise be reflected verbatim into the error body.
    # Rewrite only those cases to a stable safe code; every other validation
    # error keeps FastAPI's default handling untouched.
    idempotent_suffixes = (
        "/prompt-lab/proposals",
        "/upgrade-timeline",
        "/render-jobs",
        "/retry",
        "/studio-imports",
    )

    @app.exception_handler(RequestValidationError)
    async def safe_validation_error_handler(
        request: Request, exc: RequestValidationError
    ) -> Response:
        path = request.url.path
        if request.method == "POST" and path.endswith(idempotent_suffixes):
            for error in exc.errors():
                loc = tuple(str(part).lower() for part in error.get("loc", ()))
                if loc == ("header", "idempotency-key"):
                    return JSONResponse(
                        status_code=422, content={"detail": {"code": "missing_idempotency_key"}}
                    )
        if "/source-accounts" in path or "/source-proxies" in path:
            # These bodies hold cookies and proxy credentials: name the field, never echo it.
            errors = [
                {"field": str(error.get("loc", ("",))[-1]), "code": str(error.get("type", ""))}
                for error in exc.errors()
            ]
            # An oversized import is a file problem, named as the parser would name it.
            oversized = {"cookies": "invalid_cookie_file", "text": "invalid_proxy_file"}
            code = "invalid_request"
            if len(errors) == 1 and errors[0]["code"] == "string_too_long":
                code = oversized.get(errors[0]["field"], code)
            return JSONResponse(
                status_code=422, content={"detail": {"code": code, "errors": errors}}
            )
        if request.method == "GET" and path.endswith("/editor-assets"):
            return JSONResponse(
                status_code=422, content={"detail": {"code": "invalid_asset_query"}}
            )
        return await request_validation_exception_handler(request, exc)

    @app.middleware("http")
    async def add_contract_version(request: Request, call_next) -> Response:
        response = await call_next(request)
        response.headers["X-Thoth-Contract-Version"] = CONTRACT_VERSION
        return response

    app.include_router(auth_router)
    app.include_router(health_router)
    app.include_router(project_router, prefix="/api/v1")
    app.include_router(me_router, prefix="/api/v1")
    app.include_router(workflow_run_router, prefix="/api/v1")
    app.include_router(inbox_router, prefix="/api/v1")
    app.include_router(workflow_router, prefix="/api/v1")
    app.include_router(edit_document_router, prefix="/api/v1")
    app.include_router(narration_router, prefix="/api/v1")
    app.include_router(style_router, prefix="/api/v1")
    app.include_router(skill_router, prefix="/api/v1")
    app.include_router(gallery_router, prefix="/api/v1")
    app.include_router(workspace_library_router, prefix="/api/v1")
    app.include_router(editor_asset_router, prefix="/api/v1")
    app.include_router(prompt_lab_router, prefix="/api/v1")
    app.include_router(prompt_proposal_router, prefix="/api/v1")
    app.include_router(render_job_router, prefix="/api/v1")
    app.include_router(studio_review_router, prefix="/api/v1")
    app.include_router(studio_import_router, prefix="/api/v1")
    app.include_router(workflow_studio_router, prefix="/api/v1")
    app.include_router(source_account_router, prefix="/api/v1")
    app.include_router(usage_router, prefix="/api/v1")
    app.include_router(billing_router, prefix="/api/v1")
    app.include_router(billing_webhook_router)
    # Unversioned and unpublished: only the private renderer ever calls these.
    app.include_router(internal_render_router)
    return app
