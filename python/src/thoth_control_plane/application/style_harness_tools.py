"""The style harness's tools over a working copy of one template (phase 2, task 6).

The model edits a copy held in memory; nothing reaches the stored template until `probe` saves it.
The session never writes the run row: it emits events and holds the state for the loop to persist.
A tool answers JSON text, either its result or `{"error": code, "detail": ...}`, and never raises
for bad arguments; a sandbox that is down, or still busy after `BUSY_WAITS`, raises as the service
does.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any, Protocol, get_args

from pydantic import ValidationError

from thoth_control_plane.application.style_skills import (
    StyleSkillNotFound,
    read_skill_file,
    skill_index,
)
from thoth_control_plane.application.styles import (
    SlotSource,
    StyleTemplateBody,
    StyleTemplateRefused,
    StyleTemplateService,
    UpdateStyleTemplateRequest,
    build_template,
    working_body,
)
from thoth_control_plane.domain.style_harness import MAX_ROUNDS, HarnessEvent, StyleHarnessRun
from thoth_control_plane.domain.style_templates import MAX_SLOT_BYTES, SlotName
from thoth_control_plane.infrastructure.style_sandbox_gateway import StyleProbeBusy

logger = logging.getLogger(__name__)

WRITABLE = ("name", "description", "rules", "beats", "cuts", "captions", "narration")
DETAIL_LIMIT = 2_000
#: Seconds between tries while the one-request sandbox serves another run or a page's probe
#: (ruling 7): about 435 s, at least two probes (PROBE_TIMEOUT_SECONDS is 200), then the busy error
#: ends the run. One full wait and a probe take under 11 minutes, inside the 45-minute activity.
BUSY_WAITS = (5, 10, 20, 40, 60, 60, 60, 60, 60, 60)


class Critic(Protocol):
    async def critique(self, prompt: str, stills: list[bytes], focus: str) -> dict[str, Any]: ...


class _Refused(Exception):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(code)
        self.code, self.detail = code, detail


def _tool(name: str, description: str, properties: dict[str, Any], required: list[str]) -> dict:
    parameters = {"type": "object", "properties": properties, "required": required}
    return {
        "type": "function",
        "function": {"name": name, "description": description, "parameters": parameters},
    }


_TEXT = {"type": "string"}
TOOL_SCHEMAS: list[dict] = [
    _tool(
        "read_skill_index",
        "Read the skill library's index first: it lists every guide and when to read it.",
        {},
        [],
    ),
    _tool(
        "read_skill_file",
        "Read one guide from the skill library by file name, such as style-sdk-guide.md.",
        {"name": _TEXT},
        ["name"],
    ),
    _tool(
        "write_template",
        "Change the template's name, description, rules, beats, cuts, captions or narration "
        "with a JSON merge patch (null deletes a key). Slots go through write_slot.",
        {"patch": {"type": "object"}},
        ["patch"],
    ),
    _tool(
        "write_slot",
        "Write one slot module: give exactly one of source (whole file), edits (search and "
        "replace pairs, each search found exactly once) or remove true.",
        {
            "slot": {"type": "string", "enum": list(get_args(SlotName))},
            "source": _TEXT,
            "edits": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {"search": _TEXT, "replace": _TEXT},
                    "required": ["search", "replace"],
                },
            },
            "remove": {"type": "boolean"},
        },
        ["slot"],
    ),
    _tool(
        "check",
        "Run the static gate over every slot. Call it after writing and before probe.",
        {},
        [],
    ),
    _tool(
        "probe",
        "Save the working copy and render all slots together in the sandbox. Needs a passing "
        f"check since the last write. At most {MAX_ROUNDS} probes per run.",
        {},
        [],
    ),
    _tool(
        "critique",
        "Have a reviewer look at the probe's five frames. Needs a successful probe since the "
        "last write.",
        {"focus": _TEXT},
        [],
    ),
    _tool(
        "finish",
        "End the run with a short summary, what is only approximated and what cannot be "
        "expressed in a slot.",
        {
            "summary": _TEXT,
            "approximate": {"type": "array", "items": _TEXT},
            "not_expressible": {"type": "array", "items": _TEXT},
        },
        ["summary"],
    ),
]


def merge_patch(target: Any, patch: Any) -> Any:
    """RFC 7386: an object merges key by key, a null deletes, anything else replaces."""
    if not isinstance(patch, dict):
        return patch
    result = dict(target) if isinstance(target, dict) else {}
    for key, value in patch.items():
        if value is None:
            result.pop(key, None)
        else:
            result[key] = merge_patch(result.get(key), value)
    return result


def _answer(payload: dict[str, Any]) -> str:
    return json.dumps(payload, separators=(",", ":"), ensure_ascii=False)


def _errors(check: Any) -> list[dict[str, Any]]:
    return [e.model_dump() if hasattr(e, "model_dump") else dict(e) for e in check.errors or []]


class HarnessSession:
    def __init__(
        self,
        workspace_id: str,
        run: StyleHarnessRun,
        templates: StyleTemplateService,
        critic: Critic,
        on_event: Callable[[HarnessEvent], None],
        working: StyleTemplateBody,
        revision: int,
        *,
        wait: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self._workspace_id = workspace_id
        self._run = run  # read only: template_id, prompt, kind, workspace
        self._templates = templates
        self._critic = critic
        self._on_event = on_event
        self._wait = wait
        self.working = working
        self.revision = revision
        self.preview: dict[SlotName, str] = {}
        self.rounds = 0
        self.finished = False
        self.summary = ""
        self.dirty = False
        self._checked = False
        self._probed = False
        self._probes = 0

    @classmethod
    async def open(
        cls,
        workspace_id: str,
        run: StyleHarnessRun,
        templates: StyleTemplateService,
        critic: Critic,
        on_event: Callable[[HarnessEvent], None],
        *,
        wait: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> HarnessSession:
        """A session on the run's template as stored now."""
        stored = await templates.get(workspace_id, run.template_id)
        working = working_body(stored)
        return cls(
            workspace_id, run, templates, critic, on_event, working, stored.revision, wait=wait
        )

    def _emit(self, kind: str, text: str = "") -> None:
        self._on_event(
            HarnessEvent(at=datetime.now(UTC), kind=kind, text=text, revision=self.revision)
        )

    def _wrote(self) -> None:
        self.dirty, self._checked, self._probed = True, False, False

    async def save(self) -> int | None:
        if not self.dirty:
            return None
        request = UpdateStyleTemplateRequest(
            **self.working.model_dump(), base_revision=self.revision
        )
        saved = await self._templates.update(self._workspace_id, self._run.template_id, request)
        self.revision, self.dirty = saved.revision, False
        self._emit("saved", f"revision {saved.revision}")
        return saved.revision

    async def call(self, name: str, arguments: str) -> str:
        handler = getattr(self, f"_tool_{name}", None) if name in _NAMES else None
        if handler is None:
            return _answer({"error": "unknown_tool", "detail": name[:200]})
        try:
            args = json.loads(arguments or "{}")
        except ValueError:
            return _answer({"error": "invalid_arguments", "detail": "arguments are not JSON"})
        if not isinstance(args, dict):
            return _answer({"error": "invalid_arguments", "detail": "expected a JSON object"})
        try:
            return _answer(await handler(args))
        except _Refused as refused:
            return _answer({"error": refused.code, "detail": refused.detail[:DETAIL_LIMIT]})
        except StyleTemplateRefused as refused:
            if refused.code == "style_revision_conflict":
                raise  # ends the run: the loop must not save again
            return _answer({"error": refused.code, "detail": ""})

    # Reading the skill library.

    async def _tool_read_skill_index(self, args: dict[str, Any]) -> dict[str, Any]:
        return {"content": skill_index()}

    async def _tool_read_skill_file(self, args: dict[str, Any]) -> dict[str, Any]:
        name = args.get("name")
        if not isinstance(name, str):
            raise _Refused("invalid_arguments", "name must be a string")
        try:
            return {"name": name, "content": read_skill_file(name)}
        except StyleSkillNotFound:
            raise _Refused("skill_not_found", name[:200]) from None

    # Writing the working copy.

    async def _tool_write_template(self, args: dict[str, Any]) -> dict[str, Any]:
        patch = args.get("patch")
        if not isinstance(patch, dict):
            raise _Refused("invalid_arguments", "patch must be an object")
        bad = sorted(set(patch) - set(WRITABLE))
        if bad:
            raise _Refused("field_not_writable", ", ".join(map(str, bad)))
        merged = merge_patch(self.working.model_dump(mode="json"), patch)
        self.working = self._accepted(merged, "invalid_patch")
        self._wrote()
        return {"ok": True}

    async def _tool_write_slot(self, args: dict[str, Any]) -> dict[str, Any]:
        slot = args.get("slot")
        if slot not in get_args(SlotName):
            raise _Refused("invalid_arguments", f"slot must be one of {get_args(SlotName)}")
        given = [k for k in ("source", "edits", "remove") if args.get(k) not in (None, False)]
        if len(given) != 1:
            raise _Refused("invalid_arguments", "give exactly one of source, edits, remove")
        slots = dict(self.working.slots)
        if given[0] == "remove":
            slots.pop(slot, None)
        elif given[0] == "source":
            if not isinstance(args["source"], str):
                raise _Refused("invalid_arguments", "source must be a string")
            slots[slot] = SlotSource(source=self._sized(args["source"]))
        else:
            slots[slot] = SlotSource(source=self._sized(self._edited(slot, args["edits"])))
        merged = self.working.model_dump(mode="json")
        merged["slots"] = {n: {"source": s.source} for n, s in slots.items()}
        self.working = self._accepted(merged, "invalid_arguments")
        self._wrote()
        return {"ok": True, "bytes": len(slots[slot].source.encode()) if slot in slots else 0}

    def _accepted(self, merged: dict[str, Any], code: str) -> StyleTemplateBody:
        """The body only when the domain template built from it is whole too (every beat, size)."""
        try:
            body = StyleTemplateBody.model_validate(merged, strict=False)
            build_template(self._run.template_id, self.revision, "custom", body)
        except ValidationError as error:
            detail = "; ".join(
                f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in error.errors()
            )
            raise _Refused(code, detail) from None
        return body

    @staticmethod
    def _sized(source: str) -> str:
        if len(source.encode("utf-8")) > MAX_SLOT_BYTES:
            raise _Refused("slot_too_large", f"a slot is at most {MAX_SLOT_BYTES} bytes")
        return source

    def _edited(self, slot: str, edits: Any) -> str:
        if slot not in self.working.slots:
            raise _Refused("invalid_arguments", f"slot {slot} has no source to edit")
        valid = isinstance(edits, list) and all(
            isinstance(e, dict)
            and isinstance(e.get("search"), str)
            and e["search"]
            and isinstance(e.get("replace"), str)
            for e in edits
        )
        if not valid or not edits:
            raise _Refused("invalid_arguments", "edits are non-empty {search, replace} pairs")
        source = self.working.slots[slot].source
        for edit in edits:
            found = source.count(edit["search"])
            if found == 0:
                raise _Refused("edit_not_found", edit["search"])
            if found > 1:
                raise _Refused("edit_ambiguous", edit["search"])
            source = source.replace(edit["search"], edit["replace"], 1)
        return source

    # Checking, probing and critiquing.

    async def _sandbox(self, call: Callable[..., Awaitable[Any]], *args: Any) -> Any:
        """One sandbox call, tried again while the sandbox is busy; an unavailable one raises."""
        for wait in BUSY_WAITS:
            try:
                return await call(*args)
            except StyleProbeBusy:
                logger.info("style sandbox busy; trying again in %d s", wait)
                await self._wait(wait)
        return await call(*args)

    async def _tool_check(self, args: dict[str, Any]) -> dict[str, Any]:
        modules = {n: s.source for n, s in self.working.slots.items()}
        result = await self._sandbox(
            self._templates.check_slots, self._workspace_id, self._run.template_id, modules
        )
        ok = all(c.ok for c in result.values())
        if ok:
            self.preview = {n: c.preview_js for n, c in result.items() if c.preview_js}
            self._checked = True
            self._emit("check", f"{len(result)} slot(s) pass")
        return {
            "ok": ok,
            "slots": {
                n: {"ok": c.ok, **({"errors": _errors(c)} if not c.ok else {})}
                for n, c in result.items()
            },
        }

    async def _tool_probe(self, args: dict[str, Any]) -> dict[str, Any]:
        if self._probes >= MAX_ROUNDS:
            raise _Refused("round_limit", f"at most {MAX_ROUNDS} probes; call finish")
        if not self._checked:
            raise _Refused("check_first", "run check and fix its errors before probe")
        await self.save()
        self._probes += 1
        # The revision this session saved: a person's newer save ends the run, never gets adopted.
        probed = await self._sandbox(
            self._templates.probe_package, self._workspace_id, self._run.template_id, self.revision
        )
        self.revision = probed.revision
        self._probed = all(m.status == "probed" for m in probed.slots.values())
        slots = {
            n: {"status": m.status, **({"failures": list(m.gate_errors)} if m.gate_errors else {})}
            for n, m in probed.slots.items()
        }
        self._emit("probe", _answer({"ok": self._probed, "slots": slots}))
        return {"ok": self._probed, "slots": slots}

    async def _tool_critique(self, args: dict[str, Any]) -> dict[str, Any]:
        if not self._probed:
            raise _Refused("probe_first", "probe successfully before critique")
        focus = args.get("focus", "")
        if not isinstance(focus, str):
            raise _Refused("invalid_arguments", "focus must be a string")
        stills = await self._templates.probe_stills(self._workspace_id, self._run.template_id)
        answer = await self._critic.critique(self._run.prompt, stills, focus)
        self.rounds += 1
        self._emit("critique", _answer(answer))
        return answer

    async def _tool_finish(self, args: dict[str, Any]) -> dict[str, Any]:
        summary = args.get("summary")
        lists = {k: args.get(k, []) for k in ("approximate", "not_expressible")}
        if not isinstance(summary, str) or not all(
            isinstance(v, list) and all(isinstance(i, str) for i in v) for v in lists.values()
        ):
            raise _Refused("invalid_arguments", "summary is text; the other two are text lists")
        notes = [
            f"{k.replace('_', ' ').capitalize()}: {'; '.join(v)}" for k, v in lists.items() if v
        ]
        self.summary = "\n".join([summary, *notes])
        self.finished = True
        self._emit("finish", self.summary)
        return {"ok": True}


_NAMES = frozenset(t["function"]["name"] for t in TOOL_SCHEMAS)
