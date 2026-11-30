"""The manual proxy test: one GET through the proxy to a neutral endpoint; no network here."""

from __future__ import annotations

from typing import Any

import pytest

from thoth_control_plane.acquisition.accounts.proxy_check import CHECK_URL, check_proxy

STAGE1_407 = "Failed to perform, curl: (7) CONNECT tunnel failed, response 407."


class _Response:
    def __init__(self, status: int) -> None:
        self.status = status


def _get(result: Any, seen: dict[str, Any] | None = None):
    async def get(url: str, **kwargs: Any) -> Any:
        if seen is not None:
            seen.update(kwargs, url=url)
        if isinstance(result, Exception):
            raise result
        return result

    return get


@pytest.mark.asyncio
async def test_check_proxy_ok_on_204_through_the_proxy() -> None:
    seen: dict[str, Any] = {}
    assert await check_proxy("http://u:p@gw.example:1", get=_get(_Response(204), seen)) == "ok"
    assert seen["url"] == CHECK_URL
    assert seen["proxy"] == "http://u:p@gw.example:1"
    assert seen["retries"] == 0


@pytest.mark.asyncio
async def test_check_proxy_auth_failed_on_407() -> None:
    assert (
        await check_proxy("http://gw.example:1", get=_get(Exception(STAGE1_407))) == "auth_failed"
    )


@pytest.mark.asyncio
async def test_check_proxy_timeout() -> None:
    class ConnectTimeoutError(Exception):
        pass

    result = await check_proxy("http://gw.example:1", get=_get(ConnectTimeoutError("slow")))
    assert result == "timeout"


@pytest.mark.asyncio
@pytest.mark.parametrize("result", [Exception("boom"), _Response(502)])
async def test_anything_else_is_unreachable(result: Any) -> None:
    assert await check_proxy("http://gw.example:1", get=_get(result)) == "unreachable"
