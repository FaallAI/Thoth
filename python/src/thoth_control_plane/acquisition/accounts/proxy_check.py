"""The proxy test: one GET through a proxy to a neutral endpoint, never a source platform.

Run when the operator presses Test, and once after an acquisition hits a proxy failure. It uses
no account. Only the verdict leaves this module, never the proxy URL or the error text.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any, Literal

from thoth_control_plane.acquisition.accounts.proxy_errors import (
    is_proxy_failure,
    proxy_check_result,
)

ProxyResult = Literal["ok", "auth_failed", "unreachable", "timeout"]
CHECK_URL = "https://www.gstatic.com/generate_204"
CHECK_OPTIONS: dict[str, Any] = {"timeout": 10, "retries": 0, "follow_redirects": False}


async def _scrapling_get(url: str, **kwargs: Any) -> Any:
    from scrapling.fetchers import AsyncFetcher

    return await AsyncFetcher.get(url, **kwargs)


async def check_proxy(
    proxy_url: str, *, get: Callable[..., Awaitable[Any]] | None = None
) -> ProxyResult:
    """The proxy's verdict; never raises."""
    try:
        response = await (get or _scrapling_get)(CHECK_URL, proxy=proxy_url, **CHECK_OPTIONS)
    except Exception as error:
        if "timeout" in type(error).__name__.lower():
            return "timeout"
        if is_proxy_failure(error):
            return proxy_check_result(error)
        return "unreachable"
    return "ok" if getattr(response, "status", None) in (200, 204) else "unreachable"
