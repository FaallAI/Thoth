"""A proxy that refuses the connection, told apart from a site that blocks (spec 2026-11-30).

A refused proxy never reached the platform, so it must not cool the account down. The error text
is matched here and goes no further: callers keep only the verdict.
"""

from __future__ import annotations

from typing import Literal

# curl (Scrapling's request path), Chromium (the browser path) and urllib3 (yt-dlp) wordings.
PROXY_MARKERS = (
    "connect tunnel failed",
    "could not resolve proxy",
    "curl: (97)",
    "net::err_proxy_",
    "net::err_tunnel_connection_failed",
    "unable to connect to proxy",
    "tunnel connection failed",
    "proxy authentication required",
)
AUTH_MARKERS = ("response 407", "407 proxy", "proxy authentication required")


def is_proxy_failure(error: BaseException) -> bool:
    """Whether `error` says the proxy refused or could not be reached; a timeout never is."""
    if "timeout" in type(error).__name__.lower():
        return False
    text = str(error).lower()
    return any(marker in text for marker in PROXY_MARKERS)


def proxy_check_result(error: BaseException) -> Literal["auth_failed", "unreachable"]:
    """`auth_failed` when the proxy refused its credentials (407), else `unreachable`."""
    text = str(error).lower()
    return "auth_failed" if any(marker in text for marker in AUTH_MARKERS) else "unreachable"
