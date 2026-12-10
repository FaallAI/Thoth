"""The harness's one chat call: tools, images and tool calls on the prompt provider."""

from __future__ import annotations

import json
from collections.abc import Callable

import httpx
import pytest
from pydantic import SecretStr

from tests.test_metering import Sink
from thoth_control_plane import metering
from thoth_control_plane.application.prompt_proposal_ports import (
    ProviderInvalidOutput,
    ProviderRateLimited,
    ProviderUnavailable,
)
from thoth_control_plane.domain.style_harness import ChatTurn, ToolCall
from thoth_control_plane.infrastructure.prompt_provider import OpenAICompatiblePromptProvider

pytestmark = pytest.mark.asyncio

MODEL = "vendor/vision-model"


def runtime(capabilities: list[str]) -> dict[str, object]:
    return {
        "provider_id": "router",
        "label": "Router",
        "protocol": "openai_compatible",
        "base_url": "https://router.example/v1",
        "credential_id": "router-main",
        "models": [
            {
                "model_id": MODEL,
                "label": "Vision",
                "capabilities": capabilities,
                "max_input_chars": 12000,
            }
        ],
        "enabled": True,
    }


def provider(
    handler: Callable[[httpx.Request], httpx.Response],
    *,
    capabilities: list[str] | None = None,
    secret: str = "secret",
) -> OpenAICompatiblePromptProvider:
    return OpenAICompatiblePromptProvider(
        runtime_catalog=(runtime(capabilities or ["style_harness"]),),  # type: ignore[arg-type]
        secrets={"router-main": SecretStr(secret)},
        transport=httpx.MockTransport(handler),
    )


async def chat(adapter: OpenAICompatiblePromptProvider, **extra: object) -> ChatTurn:
    return await adapter.chat(
        provider_id="router",
        model_id=MODEL,
        messages=[
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "look"},
                    {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
                ],
            }
        ],
        **extra,  # type: ignore[arg-type]
    )


async def test_payload_carries_tools_choice_and_max_tokens() -> None:
    seen: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.read()))
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})

    tools = [{"type": "function", "function": {"name": "finish", "parameters": {}}}]
    choice = {"type": "function", "function": {"name": "finish"}}
    await chat(provider(handler), tools=tools, tool_choice=choice, max_tokens=123)

    assert seen[0]["tools"] == tools
    assert seen[0]["tool_choice"] == choice
    assert seen[0]["max_tokens"] == 123
    assert seen[0]["model"] == MODEL
    content = seen[0]["messages"][0]["content"]  # type: ignore[index]
    assert content[1]["image_url"]["url"].startswith("data:image/png")


async def test_two_tool_calls_come_back_in_order_with_raw_arguments() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        calls = [
            {"id": "c1", "type": "function", "function": {"name": "a", "arguments": '{"x": 1}'}},
            {"id": "c2", "type": "function", "function": {"name": "b", "arguments": "not json"}},
        ]
        return httpx.Response(
            200, json={"choices": [{"message": {"content": None, "tool_calls": calls}}]}
        )

    turn = await chat(provider(handler))

    assert turn.content == ""
    assert turn.tool_calls == (
        ToolCall(call_id="c1", name="a", arguments='{"x": 1}'),
        ToolCall(call_id="c2", name="b", arguments="not json"),
    )


async def test_text_reply_has_no_tool_calls() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"choices": [{"message": {"content": "hello"}}]})

    turn = await chat(provider(handler))

    assert turn.content == "hello"
    assert turn.tool_calls == ()


async def test_usage_fills_tokens_and_meters_once() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": "x"}}],
                "usage": {"prompt_tokens": 40, "completion_tokens": 9},
            },
        )

    sink = Sink()
    metering.install(sink)
    try:
        turn = await chat(provider(handler))
    finally:
        metering.install(None)

    assert (turn.tokens_in, turn.tokens_out) == (40, 9)
    assert [e.quantity for e in sink.events if e.key == MODEL and e.unit == "call"] == [1]


async def test_model_without_style_harness_is_refused_before_any_request() -> None:
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(200, json={"choices": [{"message": {"content": "x"}}]})

    with pytest.raises(ProviderInvalidOutput):
        await chat(provider(handler, capabilities=["improve"]))
    assert calls == []


async def test_429_raises_rate_limited() -> None:
    with pytest.raises(ProviderRateLimited):
        await chat(provider(lambda request: httpx.Response(429)))


async def test_empty_credential_raises_unavailable() -> None:
    with pytest.raises(ProviderUnavailable):
        await chat(provider(lambda request: httpx.Response(200), secret="  "))
