"""The credentialed transport to the renderer's probe mode (style harness, phase 1).

One call is one request: no redirect, no retry. A caller sees only a busy sandbox or an
unavailable one, never an address, a credential or a driver message.
"""

from __future__ import annotations

from typing import Any

import httpx
from pydantic import SecretStr

#: The gate takes up to 60 s, the renderer's wall is 120 s, then its cancel grace (ruling J).
PROBE_TIMEOUT_SECONDS = 200.0


def _well_formed(result: Any) -> bool:
    if not isinstance(result, dict):
        return False
    errors = result.get("errors", [])
    return isinstance(errors, list) and all(
        isinstance(e, dict)
        and isinstance(e.get("rule"), str)
        and isinstance(e.get("line"), int)
        and isinstance(e.get("message"), str)
        for e in errors
    )


class StyleProbeUnavailable(RuntimeError):
    """The sandbox is not configured, not reachable, or answered something unusable."""


class StyleProbeBusy(RuntimeError):
    """The sandbox serves one request at a time and is taken."""


class UnavailableStyleSandboxGateway:
    async def check(self, modules: dict[str, str]) -> dict[str, Any]:
        raise StyleProbeUnavailable()

    async def probe(self, modules: dict[str, str]) -> dict[str, Any]:
        raise StyleProbeUnavailable()


class HttpStyleSandboxGateway:
    def __init__(
        self,
        *,
        base_url: str,
        credential: SecretStr | str,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: float = PROBE_TIMEOUT_SECONDS,
    ) -> None:
        self._base_url = str(base_url).rstrip("/")
        secret = credential.get_secret_value() if isinstance(credential, SecretStr) else credential
        self._headers = {"Authorization": f"Bearer {secret}"}
        self._transport = transport
        self._timeout = timeout

    async def _post(self, path: str, modules: dict[str, str]) -> Any:
        try:
            async with httpx.AsyncClient(
                transport=self._transport, timeout=self._timeout, follow_redirects=False
            ) as client:
                response = await client.post(
                    f"{self._base_url}{path}", json={"modules": modules}, headers=self._headers
                )
            if response.status_code == 429:
                raise StyleProbeBusy()
            if response.status_code != 200:
                raise StyleProbeUnavailable()
            return response.json()
        except (StyleProbeBusy, StyleProbeUnavailable):
            raise
        except Exception as error:  # connection, timeout or a body that is not JSON
            raise StyleProbeUnavailable() from error

    async def check(self, modules: dict[str, str]) -> dict[str, Any]:
        answer = await self._post("/check", modules)
        if not isinstance(answer, dict) or not all(map(_well_formed, answer.values())):
            raise StyleProbeUnavailable()
        return answer

    async def probe(self, modules: dict[str, str]) -> dict[str, Any]:
        answer = await self._post("/probe", modules)
        gate = answer.get("gate") if isinstance(answer, dict) else None
        if (
            not isinstance(answer, dict)
            or not isinstance(answer.get("ok"), bool)
            or (
                gate is not None
                and not (isinstance(gate, dict) and all(map(_well_formed, gate.values())))
            )
        ):
            raise StyleProbeUnavailable()
        return answer


def build_style_sandbox_gateway(
    settings: Any,
) -> HttpStyleSandboxGateway | UnavailableStyleSandboxGateway:
    """The probe transport when both its URL and credential are set; else always unavailable."""
    if (
        settings.THOTH_RENDERER_SANDBOX_URL is None
        or settings.THOTH_RENDERER_SANDBOX_CREDENTIAL is None
    ):
        return UnavailableStyleSandboxGateway()
    return HttpStyleSandboxGateway(
        base_url=str(settings.THOTH_RENDERER_SANDBOX_URL),
        credential=settings.THOTH_RENDERER_SANDBOX_CREDENTIAL,
    )
