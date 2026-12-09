"""Shared types of the style harness (phase 2): the provider's chat turn and its tool calls."""

from __future__ import annotations

from thoth_control_plane.domain.models import StrictModel


class ToolCall(StrictModel):
    """One tool call the model asked for; `arguments` is raw JSON text the tool parses itself."""

    call_id: str
    name: str
    arguments: str


class ChatTurn(StrictModel):
    """One chat-completions answer: its text, its tool calls in order, and the tokens used."""

    content: str = ""
    tool_calls: tuple[ToolCall, ...] = ()
    tokens_in: int = 0
    tokens_out: int = 0
