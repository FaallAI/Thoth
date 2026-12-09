"""The style harness routes (phase 2, task 8): a fake gateway, repository and catalog."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import httpx
import pytest

from tests.api.test_styles_skills_gallery import READER, STYLES, A, B, code, template_body
from tests.application.test_style_probe_service import Sandbox
from thoth_control_plane.api import create_app
from thoth_control_plane.application.style_harness import StyleHarnessUnavailable
from thoth_control_plane.auth.models import Principal
from thoth_control_plane.config import Settings
from thoth_control_plane.infrastructure.style_harness_repository import (
    InMemoryStyleHarnessRunRepository,
)
from thoth_control_plane.infrastructure.style_sandbox_gateway import UnavailableStyleSandboxGateway

pytestmark = pytest.mark.asyncio

HARNESS = f"{STYLES}/harness"
PROVIDER = SimpleNamespace(
    provider_id="novita",
    label="Novita",
    enabled=True,
    models=(
        SimpleNamespace(model_id="m1", label="M1", capabilities=("improve", "style_harness")),
        SimpleNamespace(model_id="plain", label="Plain", capabilities=("improve",)),
    ),
)
DISABLED = SimpleNamespace(
    provider_id="off",
    label="Off",
    enabled=False,
    models=(SimpleNamespace(model_id="m9", label="M9", capabilities=("style_harness",)),),
)
PRICES = [
    SimpleNamespace(kind="provider_call", key="m1", unit="token_in", usd_per_unit=1e-6),
    SimpleNamespace(kind="provider_call", key="m1", unit="token_out", usd_per_unit=4e-6),
]


class Gateway:
    def __init__(self) -> None:
        self.started: list[Any] = []
        self.cancelled: list[str] = []
        self.error: Exception | None = None

    async def start(self, run: Any) -> None:
        if self.error:
            raise self.error
        self.started.append(run)

    async def cancel(self, run_id: str) -> None:
        self.cancelled.append(run_id)


@pytest.fixture
def made(gateway, monkeypatch):
    from thoth_control_plane.api import dependencies

    async def principal(request, authorization):
        workspace, role, scopes = authorization.removeprefix("Bearer ").split(":")
        return Principal(
            "u_" + workspace, workspace, frozenset(scopes.split(",")), "token", role=role
        )

    monkeypatch.setattr(dependencies, "resolve_principal", principal)
    app = create_app(Settings(THOTH_CONTROL_PLANE_API_KEY="test-key"), gateway)
    harness = Gateway()
    app.state.style_harness_gateway = harness
    app.state.style_harness_runs = InMemoryStyleHarnessRunRepository()
    app.state.style_sandbox_gateway = Sandbox()
    app.state.prompt_proposal_service = SimpleNamespace(list_providers=lambda: (PROVIDER, DISABLED))
    app.state.usage_store = SimpleNamespace(prices=lambda: PRICES)
    client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
    return app, harness, client


def request(**changes: Any) -> dict[str, Any]:
    return {
        "kind": "create",
        "prompt": "Neon news look",
        "provider_id": "novita",
        "model_id": "m1",
    } | changes


async def estimate(api, **changes: Any) -> float:
    answer = await api.post(f"{HARNESS}/estimate", json=request(**changes), headers=A)
    assert answer.status_code == 200, answer.text
    return answer.json()["estimate_usd"]


async def start(api, **changes: Any) -> httpx.Response:
    body = request(**changes)
    if "confirmed_estimate_usd" not in body:
        probe = {k: v for k, v in body.items() if k not in ("cap_usd",)}
        body["confirmed_estimate_usd"] = await estimate(api, **probe)
    return await api.post(f"{HARNESS}/runs", json=body, headers=A)


async def own_template(api) -> str:
    return (await api.post(STYLES, json=template_body(), headers=A)).json()["template_id"]


async def test_models_lists_enabled_style_harness_models(made) -> None:
    _, _, api = made
    answer = await api.get(f"{HARNESS}/models", headers=READER)
    assert answer.json() == [{"provider_id": "novita", "model_id": "m1", "label": "M1"}]


async def test_estimate_answers_with_the_bounds(made) -> None:
    _, _, api = made
    answer = await api.post(f"{HARNESS}/estimate", json=request(), headers=A)
    body = answer.json()
    assert body["estimate_usd"] > 0
    assert (body["default_cap_usd"], body["min_cap_usd"], body["max_cap_usd"]) == (5.0, 0.5, 50.0)


async def test_create_run_makes_one_harness_template_and_starts_it(made) -> None:
    _, harness, api = made
    before = len((await api.get(STYLES, headers=A)).json())
    answer = await start(api, prompt="N" * 100)
    assert answer.status_code == 201, answer.text
    run = answer.json()
    assert (run["kind"], run["status"], run["base_revision"]) == ("create", "running", 1)
    assert run["cap_usd"] == 5.0 and run["estimate_usd"] > 0
    templates = (await api.get(STYLES, headers=A)).json()
    assert len(templates) == before + 1
    made_one = next(t for t in templates if t["template_id"] == run["template_id"])
    assert made_one["authored_by"] == "harness"
    assert made_one["origin"] == "prompt" and not made_one.get("slots")
    assert made_one["name"] == "N" * 60
    assert [r.run_id for r in harness.started] == [run["run_id"]]


async def test_create_run_copies_the_named_base(made) -> None:
    _, _, api = made
    run = (await start(api, base_template_id="style_b")).json()
    templates = (await api.get(STYLES, headers=A)).json()
    copy = next(t for t in templates if t["template_id"] == run["template_id"])
    assert copy["beats"] == next(t for t in templates if t["template_id"] == "style_b")["beats"]


async def test_edit_run_starts_on_the_latest_revision_then_a_second_is_busy(made) -> None:
    _, harness, api = made
    template_id = await own_template(api)
    first = await start(api, kind="edit", template_id=template_id)
    assert (first.status_code, first.json()["base_revision"]) == (201, 1)
    second = await start(api, kind="edit", template_id=template_id)
    assert (second.status_code, code(second)) == (409, "style_harness_busy")
    assert len(harness.started) == 1


async def test_edit_run_on_a_built_in_style_is_422(made) -> None:
    _, _, api = made
    answer = await api.post(
        f"{HARNESS}/estimate", json=request(kind="edit", template_id="style_a"), headers=A
    )
    assert (answer.status_code, code(answer)) == (422, "built_in_style")


async def test_edit_run_on_a_foreign_or_missing_template_is_404(made) -> None:
    _, _, api = made
    foreign = await own_template(api)
    answer = await api.post(
        f"{HARNESS}/estimate", json=request(kind="edit", template_id=foreign), headers=B
    )
    assert answer.status_code == 404


async def test_a_changed_estimate_is_409_with_the_new_one(made) -> None:
    _, harness, api = made
    answer = await api.post(f"{HARNESS}/runs", json=request(confirmed_estimate_usd=0.0), headers=A)
    assert (answer.status_code, code(answer)) == (409, "style_harness_estimate_changed")
    assert answer.json()["detail"]["estimate_usd"] == await estimate(api)
    assert harness.started == []
    assert len((await api.get(STYLES, headers=A)).json()) == 2  # nothing was created


async def test_estimate_is_stable_between_estimate_and_start(made) -> None:
    _, _, api = made
    run = (await start(api)).json()
    assert run["estimate_usd"] == await estimate(api)


@pytest.mark.parametrize("cap", [0.49, 50.01])
async def test_cap_outside_the_bounds_is_422(made, cap) -> None:
    _, _, api = made
    answer = await start(api, cap_usd=cap, confirmed_estimate_usd=1.0)
    assert answer.status_code == 422


@pytest.mark.parametrize("prompt", ["", "   ", "x" * 4001])
async def test_empty_or_long_prompt_is_422(made, prompt) -> None:
    _, _, api = made
    answer = await api.post(f"{HARNESS}/estimate", json=request(prompt=prompt), headers=A)
    assert answer.status_code == 422


async def test_edit_without_a_template_is_422(made) -> None:
    _, _, api = made
    answer = await api.post(f"{HARNESS}/estimate", json=request(kind="edit"), headers=A)
    assert answer.status_code == 422


async def test_no_temporal_is_503(made) -> None:
    app, _, api = made
    app.state.style_harness_gateway = None
    answer = await start(api, confirmed_estimate_usd=1.0)
    assert (answer.status_code, code(answer)) == (503, "style_harness_unavailable")


async def test_a_gateway_that_cannot_start_fails_the_run_with_503(made) -> None:
    app, harness, api = made
    harness.error = StyleHarnessUnavailable()
    answer = await start(api)
    assert (answer.status_code, code(answer)) == (503, "style_harness_unavailable")
    (run,) = app.state.style_harness_runs._runs.values()
    assert (run.status, run.failure_code) == ("failed", "style_harness_unavailable")


async def test_no_sandbox_is_503(made) -> None:
    app, _, api = made
    app.state.style_sandbox_gateway = UnavailableStyleSandboxGateway()
    answer = await start(api, confirmed_estimate_usd=1.0)
    assert (answer.status_code, code(answer)) == (503, "style_probe_unavailable")


@pytest.mark.parametrize(
    "model", [{"model_id": "plain"}, {"provider_id": "off", "model_id": "m9"}, {"model_id": "zz"}]
)
async def test_a_model_without_the_capability_is_409(made, model) -> None:
    _, _, api = made
    answer = await api.post(f"{HARNESS}/estimate", json=request(**model), headers=A)
    assert (answer.status_code, code(answer)) == (409, "style_harness_not_configured")


async def test_no_capable_model_is_409(made) -> None:
    app, _, api = made
    app.state.prompt_proposal_service = SimpleNamespace(list_providers=lambda: ())
    answer = await start(api, confirmed_estimate_usd=1.0)
    assert (answer.status_code, code(answer)) == (409, "style_harness_not_configured")


async def test_a_model_without_a_price_is_409(made) -> None:
    app, _, api = made
    app.state.usage_store = SimpleNamespace(prices=lambda: [])
    answer = await start(api, confirmed_estimate_usd=1.0)
    assert (answer.status_code, code(answer)) == (409, "style_harness_unpriced")


async def test_get_run_and_the_template_history(made) -> None:
    _, _, api = made
    template_id = await own_template(api)
    first = (await start(api, kind="edit", template_id=template_id)).json()
    got = await api.get(f"{HARNESS}/runs/{first['run_id']}", headers=READER)
    assert got.json()["run_id"] == first["run_id"]
    assert (await api.get(f"{HARNESS}/runs/{first['run_id']}", headers=B)).status_code == 404
    assert (await api.get(f"{HARNESS}/runs/shr_none", headers=A)).status_code == 404
    runs = (await api.get(f"{STYLES}/{template_id}/harness/runs", headers=READER)).json()
    assert [r["run_id"] for r in runs] == [first["run_id"]]


async def test_cancel_goes_through_the_gateway_and_a_finished_run_is_409(made) -> None:
    app, harness, api = made
    template_id = await own_template(api)
    run = (await start(api, kind="edit", template_id=template_id)).json()
    assert (await api.post(f"{HARNESS}/runs/{run['run_id']}/cancel", headers=B)).status_code == 404
    answer = await api.post(f"{HARNESS}/runs/{run['run_id']}/cancel", headers=A)
    assert answer.status_code == 202
    assert harness.cancelled == [run["run_id"]]
    await app.state.style_harness_runs.update(run["run_id"], status="finished")
    again = await api.post(f"{HARNESS}/runs/{run['run_id']}/cancel", headers=A)
    assert (again.status_code, code(again)) == (409, "style_harness_not_running")


async def test_read_scope_cannot_post(made) -> None:
    _, _, api = made
    for path in ("estimate", "runs", "runs/shr_x/cancel"):
        answer = await api.post(f"{HARNESS}/{path}", json=request(), headers=READER)
        assert answer.status_code == 403, path


async def test_a_race_past_the_busy_check_is_409(made) -> None:
    app, harness, api = made
    template_id = await own_template(api)
    body = request(kind="edit", template_id=template_id)
    body["confirmed_estimate_usd"] = await estimate(api, kind="edit", template_id=template_id)
    runs = app.state.style_harness_runs
    real = runs.running_for

    async def blind(*args: Any) -> None:  # both starts read "nothing running"
        return None

    runs.running_for = blind
    first = await api.post(f"{HARNESS}/runs", json=body, headers=A)
    second = await api.post(f"{HARNESS}/runs", json=body, headers=A)
    runs.running_for = real
    assert (first.status_code, second.status_code) == (201, 409)
    assert code(second) == "style_harness_busy"
    assert len(harness.started) == 1


async def test_an_estimate_off_by_exactly_one_cent_is_accepted(made) -> None:
    _, _, api = made
    exact = await estimate(api)
    answer = await api.post(
        f"{HARNESS}/runs", json=request(confirmed_estimate_usd=exact - 0.01), headers=A
    )
    assert answer.status_code == 201
    over = await api.post(
        f"{HARNESS}/runs", json=request(confirmed_estimate_usd=exact + 0.02), headers=A
    )
    assert code(over) == "style_harness_estimate_changed"


async def test_cancel_of_a_run_without_a_workflow_closes_the_row(made) -> None:
    from thoth_control_plane.application.style_harness import StyleHarnessWorkflowGone

    _, harness, api = made
    template_id = await own_template(api)
    run = (await start(api, kind="edit", template_id=template_id)).json()

    async def gone(run_id: str) -> None:
        raise StyleHarnessWorkflowGone()

    harness.cancel = gone
    answer = await api.post(f"{HARNESS}/runs/{run['run_id']}/cancel", headers=A)
    assert answer.status_code == 202
    assert (await api.get(f"{HARNESS}/runs/{run['run_id']}", headers=A)).json()["status"] == (
        "cancelled"
    )
    assert (await start(api, kind="edit", template_id=template_id)).status_code == 201
