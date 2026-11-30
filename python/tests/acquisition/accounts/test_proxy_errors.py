"""A proxy that refuses the connection is the proxy's fault, not a block (spec 2026-11-30)."""

from __future__ import annotations

from typing import Any

import pytest

from thoth_control_plane.acquisition.accounts.proxy_errors import (
    is_proxy_failure,
    proxy_check_result,
)
from thoth_control_plane.acquisition.browser import _classify_fetch_error, _classify_launch_error
from thoth_control_plane.acquisition.instagram_service import InstagramRequestFetcher
from thoth_control_plane.acquisition.models import AcquisitionReason
from thoth_control_plane.acquisition.threads_service import RequestFetchError, ThreadsRequestFetcher
from thoth_control_plane.acquisition.x_service import XRequestFetcher
from thoth_control_plane.acquisition.youtube_service import classify

# The exact text stage1's Instagram account proxy gave on 2026-11-30.
STAGE1_407 = (
    "Failed to perform, curl: (7) CONNECT tunnel failed, response 407. "
    "See https://curl.se/libcurl/c/libcurl-errors.html first for more details."
)


def test_the_stage1_407_is_a_proxy_failure() -> None:
    assert is_proxy_failure(Exception(STAGE1_407))
    assert proxy_check_result(Exception(STAGE1_407)) == "auth_failed"


@pytest.mark.parametrize(
    "text",
    [
        "Page.goto: net::ERR_PROXY_AUTH_UNSUPPORTED at https://x.com/search",
        "Page.goto: net::ERR_PROXY_CONNECTION_FAILED at https://www.tiktok.com/",
        "net::ERR_TUNNEL_CONNECTION_FAILED",
        "net::ERR_PROXY_CERTIFICATE_INVALID",
        "curl: (5) Could not resolve proxy: gw.example.invalid",
        "curl: (97) proxy handshake error",
        "Unable to connect to proxy",
    ],
)
def test_browser_and_curl_proxy_errors(text: str) -> None:
    assert is_proxy_failure(Exception(text))
    assert proxy_check_result(Exception(text)) == "unreachable"


@pytest.mark.parametrize(
    "text",
    [
        "curl: (28) Operation timed out after 15001 milliseconds",
        "Page.goto: net::ERR_CONNECTION_RESET",
        "HTTP 403",
        "boom",
    ],
)
def test_other_errors_are_not_proxy_failures(text: str) -> None:
    assert not is_proxy_failure(Exception(text))


def test_a_timeout_through_the_proxy_stays_a_timeout() -> None:
    class TunnelTimeoutError(Exception):
        pass

    assert not is_proxy_failure(TunnelTimeoutError("CONNECT tunnel failed, operation timed out"))


def _raising(error: Exception):
    async def get(url: str, **kwargs: Any) -> Any:
        raise error

    return get


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("fetch", "url"),
    [
        (
            lambda get, url: InstagramRequestFetcher(get).fetch(url),
            "https://www.instagram.com/p/x/",
        ),
        (
            lambda get, url: ThreadsRequestFetcher(get).fetch(url),
            "https://www.threads.net/@a/post/x",
        ),
        (
            lambda get, url: XRequestFetcher(get)._response(url),
            "https://cdn.syndication.twimg.com/x",
        ),
    ],
)
async def test_request_fetchers_report_proxy_failed(fetch: Any, url: str) -> None:
    with pytest.raises(RequestFetchError) as caught:
        await fetch(_raising(Exception(STAGE1_407)), url)
    assert caught.value.reason is AcquisitionReason.PROXY_FAILED


def test_the_browser_reports_proxy_failed() -> None:
    error = Exception("Page.goto: net::ERR_PROXY_CONNECTION_FAILED at https://www.tiktok.com/")
    assert _classify_fetch_error(error) is AcquisitionReason.PROXY_FAILED
    assert _classify_launch_error(error) is AcquisitionReason.PROXY_FAILED


def test_yt_dlp_reports_proxy_failed() -> None:
    error = Exception(
        "Unable to download webpage: Tunnel connection failed: 407 Proxy Authentication Required"
    )
    assert classify(error, signed_in=True) is AcquisitionReason.PROXY_FAILED
