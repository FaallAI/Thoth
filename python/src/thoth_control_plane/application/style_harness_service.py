"""The style harness API's service (phase 2, task 8): estimate, start, read and cancel a run."""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable, Mapping
from datetime import UTC, datetime
from typing import Annotated, Any
from uuid import uuid4

from pydantic import Field, StringConstraints, model_validator

from thoth_control_plane.application.style_harness import (
    SYSTEM_PROMPT,
    StyleHarnessUnavailable,
    StyleHarnessWorkflowGone,
    user_message,
)
from thoth_control_plane.application.style_skills import read_skill_file
from thoth_control_plane.application.styles import (
    CreateStyleTemplateRequest,
    StyleTemplateBody,
    StyleTemplateRefused,
    StyleTemplateService,
    working_body,
)
from thoth_control_plane.domain.models import StrictModel
from thoth_control_plane.domain.style_harness import (
    DEFAULT_CAP_USD,
    MAX_CAP_USD,
    MIN_CAP_USD,
    PROMPT_LIMIT,
    HarnessPrices,
    RunKind,
    StyleHarnessRun,
    estimate_run_usd,
    prices_for,
)
from thoth_control_plane.domain.style_templates import BUILT_IN_STYLES
from thoth_control_plane.infrastructure.style_harness_repository import StyleHarnessBusy
from thoth_control_plane.infrastructure.style_sandbox_gateway import UnavailableStyleSandboxGateway

logger = logging.getLogger(__name__)

#: A confirmed estimate may differ from the server's by this much (one cent).
ESTIMATE_TOLERANCE_USD = 0.01
NAME_LIMIT = 60
LIST_LIMIT = 20

Prompt = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=PROMPT_LIMIT)
]


class HarnessModel(StrictModel):
    provider_id: str
    model_id: str
    label: str


class HarnessEstimateRequest(StrictModel):
    kind: RunKind
    prompt: Prompt
    template_id: str | None = None
    base_template_id: str | None = None
    provider_id: str
    model_id: str

    @model_validator(mode="after")
    def _edit_names_its_template(self) -> HarnessEstimateRequest:
        if self.kind == "edit" and not self.template_id:
            raise ValueError("an edit run names its template_id")
        return self


class HarnessRunRequest(HarnessEstimateRequest):
    cap_usd: Annotated[float, Field(ge=MIN_CAP_USD, le=MAX_CAP_USD)] = DEFAULT_CAP_USD
    confirmed_estimate_usd: Annotated[float, Field(ge=0)]


class HarnessEstimate(StrictModel):
    estimate_usd: float
    default_cap_usd: float = DEFAULT_CAP_USD
    min_cap_usd: float = MIN_CAP_USD
    max_cap_usd: float = MAX_CAP_USD


class StyleHarnessEstimateChanged(StyleTemplateRefused):
    def __init__(self, estimate_usd: float) -> None:
        super().__init__("style_harness_estimate_changed", 409)
        self.estimate_usd = estimate_usd


class StyleHarnessService:
    def __init__(
        self,
        *,
        templates: StyleTemplateService,
        runs: Any,
        gateway: Any | None,
        sandbox: Any,
        providers: Callable[[], Any],
        prices: Callable[[], Awaitable[Mapping[tuple[str, str, str], float]]],
    ) -> None:
        self._templates = templates
        self._runs = runs
        self._gateway = gateway
        self._sandbox = sandbox
        self._providers = providers
        self._prices = prices

    def models(self) -> list[HarnessModel]:
        return [
            HarnessModel(provider_id=p.provider_id, model_id=m.model_id, label=m.label)
            for p in self._providers()
            if p.enabled
            for m in p.models
            if "style_harness" in m.capabilities
        ]

    async def _prices_for(self, req: HarnessEstimateRequest) -> HarnessPrices:
        chosen = {(m.provider_id, m.model_id) for m in self.models()}
        if (req.provider_id, req.model_id) not in chosen:
            raise StyleTemplateRefused("style_harness_not_configured", 409)
        prices = prices_for(req.model_id, await self._prices())
        if prices is None:
            raise StyleTemplateRefused("style_harness_unpriced", 409)
        return prices

    async def _working(
        self, workspace_id: str, req: HarnessEstimateRequest
    ) -> tuple[StyleTemplateBody, int]:
        """What the loop's first message is built from, and the revision the run starts on."""
        if req.kind == "edit":
            if req.template_id in BUILT_IN_STYLES:
                raise StyleTemplateRefused("built_in_style")
            stored = await self._templates.get(workspace_id, req.template_id or "")
            return working_body(stored), stored.revision
        base = await self._templates.get(workspace_id, req.base_template_id or "style_a")
        return working_body(base, slots=False, name=req.prompt[:NAME_LIMIT]), 1

    def _estimate(self, req: HarnessEstimateRequest, working: StyleTemplateBody, prices) -> float:
        chars = (
            len(SYSTEM_PROMPT)
            + len(user_message(req.kind, req.prompt, working))
            + len(read_skill_file("style-sdk-guide.md"))
        )
        return round(estimate_run_usd(chars, prices), 4)

    async def estimate(self, workspace_id: str, req: HarnessEstimateRequest) -> HarnessEstimate:
        prices = await self._prices_for(req)
        working, _ = await self._working(workspace_id, req)
        return HarnessEstimate(estimate_usd=self._estimate(req, working, prices))

    async def start(self, workspace_id: str, req: HarnessRunRequest) -> StyleHarnessRun:
        if self._gateway is None:
            raise StyleHarnessUnavailable()
        if isinstance(self._sandbox, UnavailableStyleSandboxGateway):
            raise StyleTemplateRefused("style_probe_unavailable", 503)
        prices = await self._prices_for(req)
        working, revision = await self._working(workspace_id, req)
        if req.kind == "edit" and await self._runs.running_for(workspace_id, req.template_id):
            raise StyleTemplateRefused("style_harness_busy", 409)
        estimate = self._estimate(req, working, prices)
        # Rounded: a difference of exactly one cent is not "more than" one cent.
        if round(abs(estimate - req.confirmed_estimate_usd), 6) > ESTIMATE_TOLERANCE_USD:
            raise StyleHarnessEstimateChanged(estimate)
        template_id = req.template_id
        if req.kind == "create":
            created = await self._templates.create(
                workspace_id,
                CreateStyleTemplateRequest(**working.model_dump(), origin="prompt"),
                authored_by="harness",
            )
            template_id, revision = created.template_id, created.revision
        now = datetime.now(UTC)
        run = StyleHarnessRun(
            run_id=f"shr_{uuid4().hex[:24]}",
            workspace_id=workspace_id,
            template_id=template_id or "",
            kind=req.kind,
            prompt=req.prompt,
            base_revision=revision,
            provider_id=req.provider_id,
            model_id=req.model_id,
            cap_usd=req.cap_usd,
            estimate_usd=estimate,
            created_at=now,
            updated_at=now,
        )
        try:
            await self._runs.create(run)
        except StyleHarnessBusy as error:  # two starts passed the check above together
            raise StyleTemplateRefused("style_harness_busy", 409) from error
        try:
            await self._gateway.start(run)
        except StyleHarnessUnavailable:
            await self._runs.update(
                run.run_id, status="failed", failure_code="style_harness_unavailable"
            )
            raise
        logger.info("style harness run=%s started kind=%s", run.run_id, run.kind)
        return run

    async def get(self, workspace_id: str, run_id: str) -> StyleHarnessRun:
        run = await self._runs.get(workspace_id, run_id)
        if run is None:
            raise StyleTemplateRefused("style_harness_run_not_found", 404)
        return run

    async def cancel(self, workspace_id: str, run_id: str) -> StyleHarnessRun:
        run = await self.get(workspace_id, run_id)
        if run.status != "running":
            raise StyleTemplateRefused("style_harness_not_running", 409)
        if self._gateway is None:
            raise StyleHarnessUnavailable()
        try:
            await self._gateway.cancel(run_id)
        except StyleHarnessWorkflowGone:
            # The API died between the row and the workflow: no one else will close the row.
            await self._runs.update(run_id, status="cancelled")
            logger.warning("style harness run=%s had no workflow; closed as cancelled", run_id)
        return run

    async def list_for_template(self, workspace_id: str, template_id: str) -> list[StyleHarnessRun]:
        return list(await self._runs.list_for_template(workspace_id, template_id, LIST_LIMIT))
