"""The renderers sit on a network with no egress, and api answers nothing there unauthenticated."""

import re
from pathlib import Path

import httpx
import pytest
import yaml

from tests.api.test_route_isolation import _routes
from thoth_control_plane.api import create_app
from thoth_control_plane.config import Settings

OVERLAY = Path(__file__).resolve().parents[3] / "compose.stage1.renderer.yml"
RENDERERS = ("remotion-renderer", "remotion-renderer-sandbox")


def _compose() -> dict:
    return yaml.safe_load(OVERLAY.read_text(encoding="utf-8"))


def test_renderers_sit_only_on_an_internal_network() -> None:
    compose = _compose()
    for name in RENDERERS:
        assert compose["services"][name]["networks"] == ["renderer-internal"]
    assert compose["networks"]["renderer-internal"] == {"internal": True}


def test_sandbox_is_hardened() -> None:
    sandbox = _compose()["services"]["remotion-renderer-sandbox"]
    renderer = _compose()["services"]["remotion-renderer"]
    assert sandbox["image"] == renderer["image"]
    assert sandbox["user"] == "10001:10001"
    assert sandbox["environment"]["THOTH_RENDERER_MODE"] == "probe"
    # Its own secret: the internal credential opens api's /internal routes; probe never calls them.
    assert "THOTH_RENDERER_INTERNAL_CREDENTIAL" not in sandbox["environment"]
    assert "THOTH_RENDERER_INTERNAL_CREDENTIAL" not in str(sandbox["healthcheck"])
    # Optional: an installation without the secret still starts; the probe is just off.
    reference = "${THOTH_RENDERER_SANDBOX_CREDENTIAL:-}"
    assert sandbox["profiles"] == ["style-sandbox"]
    assert sandbox["environment"]["THOTH_RENDERER_SANDBOX_CREDENTIAL"] == reference
    assert _compose()["services"]["api"]["environment"]["THOTH_RENDERER_SANDBOX_CREDENTIAL"] == (
        reference
    )
    assert "THOTH_RENDERER_SANDBOX_CREDENTIAL" not in renderer["environment"]
    assert sandbox["read_only"] is True
    assert sandbox["tmpfs"] == ["/tmp:uid=10001,gid=10001,mode=0700,size=2g"]
    assert sandbox["cap_drop"] == ["ALL"]
    assert sandbox["security_opt"] == ["no-new-privileges:true"]
    assert (sandbox["pids_limit"], sandbox["mem_limit"], sandbox["cpus"]) == (1024, "3g", "2")
    assert "ports" not in sandbox and "volumes" not in sandbox


def test_api_reaches_both_renderers() -> None:
    api = _compose()["services"]["api"]
    assert api["networks"] == ["renderer-internal"]  # merged with stage1-private by Compose
    assert api["environment"]["THOTH_RENDERER_INTERNAL_URL"] == "http://remotion-renderer:8080"
    assert (
        api["environment"]["THOTH_RENDERER_SANDBOX_URL"] == "http://remotion-renderer-sandbox:8080"
    )


def test_the_worker_reaches_only_the_sandbox_and_listens_on_nothing() -> None:
    """The style harness probes from the worker (phase 2, task 7)."""
    worker = _compose()["services"]["worker"]
    assert worker["networks"] == ["renderer-internal"]  # merged with stage1-private by Compose
    assert worker["environment"] == {
        "THOTH_RENDERER_SANDBOX_URL": "http://remotion-renderer-sandbox:8080",
        "THOTH_RENDERER_SANDBOX_CREDENTIAL": "${THOTH_RENDERER_SANDBOX_CREDENTIAL:-}",
    }
    assert "ports" not in worker and "expose" not in worker


def test_api_and_worker_are_the_only_peers_and_renderers_hold_no_api_key() -> None:
    compose = _compose()
    assert [n for n, s in compose["services"].items() if "renderer-internal" in s["networks"]] == [
        "api",
        "worker",
        *RENDERERS,
    ]
    for name in RENDERERS:
        environment = str(compose["services"][name]["environment"])
        assert not re.search("API_KEY|DATABASE|SECRET", environment)


@pytest.mark.asyncio
async def test_api_refuses_unauthenticated_style_and_render_routes(gateway) -> None:
    """What a renderer on the internal network could reach without a credential."""
    app = create_app(
        Settings(
            THOTH_CONTROL_PLANE_API_KEY="k",
            THOTH_RENDERER_INTERNAL_CREDENTIAL="i" * 32,
            THOTH_RENDERER_INTERNAL_URL="http://r:8080",
        ),
        gateway,
    )
    targeted = [
        (route, path)
        for path, route, _ in _routes(gateway)
        if path.startswith(("/api/v1/styles", "/internal/")) or "render" in path
    ]
    assert any("/probe/" in path for _, path in targeted)  # the evidence GET
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        for route, path in targeted:
            url = re.sub(r"\{[^}]+\}", "x", path)
            for method in route.methods - {"HEAD", "OPTIONS"}:
                response = await c.request(method, url)
                assert response.status_code in (401, 403), (method, path, response.status_code)


def test_the_sandbox_gateway_needs_its_own_credential(gateway) -> None:
    from thoth_control_plane.infrastructure.style_sandbox_gateway import (
        HttpStyleSandboxGateway,
        UnavailableStyleSandboxGateway,
    )

    def built(**extra):
        settings = Settings(
            THOTH_CONTROL_PLANE_API_KEY="k",
            THOTH_RENDERER_INTERNAL_CREDENTIAL="i" * 32,
            THOTH_RENDERER_INTERNAL_URL="http://r:8080",
            THOTH_RENDERER_SANDBOX_URL="http://s:8080",
            **extra,
        )
        return create_app(settings, gateway).state.style_sandbox_gateway

    assert isinstance(built(), UnavailableStyleSandboxGateway)
    assert isinstance(built(THOTH_RENDERER_SANDBOX_CREDENTIAL="s" * 32), HttpStyleSandboxGateway)


def test_an_empty_sandbox_credential_leaves_the_probe_off(gateway) -> None:
    from thoth_control_plane.infrastructure.style_sandbox_gateway import (
        UnavailableStyleSandboxGateway,
    )

    settings = Settings(
        THOTH_CONTROL_PLANE_API_KEY="k",
        THOTH_RENDERER_INTERNAL_CREDENTIAL="i" * 32,
        THOTH_RENDERER_INTERNAL_URL="http://r:8080",
        THOTH_RENDERER_SANDBOX_URL="http://s:8080",
        THOTH_RENDERER_SANDBOX_CREDENTIAL="",
    )
    assert settings.THOTH_RENDERER_SANDBOX_CREDENTIAL is None
    assert isinstance(
        create_app(settings, gateway).state.style_sandbox_gateway, UnavailableStyleSandboxGateway
    )
