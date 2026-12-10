from __future__ import annotations

import json
from pathlib import Path

import httpx
from typer.testing import CliRunner

from thoth_control_plane import cli

BODY = {
    "name": "Pkg",
    "beats": {},
    "cuts": {"max_shot_seconds": 4},
    "captions": {"style": "boxed", "words_per_caption": 3},
    "narration": {"starter": "Go"},
}


def _package(tmp_path: Path, slots: dict[str, str], body: dict | None = None) -> Path:
    (tmp_path / "template.json").write_text(json.dumps(body or BODY), encoding="utf-8")
    (tmp_path / "slots").mkdir()
    for name, source in slots.items():
        (tmp_path / "slots" / f"{name}.tsx").write_text(source, encoding="utf-8")
    return tmp_path


def _wire(monkeypatch, handler, seen: list[httpx.Request]):
    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    monkeypatch.setenv("THOTH_TOKEN", "secret-token")
    monkeypatch.setenv("THOTH_CONTROL_PLANE_URL", "http://api.test")
    monkeypatch.setattr(
        cli,
        "_styles_client",
        lambda token: httpx.Client(
            transport=httpx.MockTransport(record),
            base_url="http://api.test/api/v1",
            headers={"Authorization": f"Bearer {token}"},
        ),
    )


def _view(status: str = "probed", errors: list[str] | None = None) -> dict:
    return {
        "template_id": "tpl_1",
        "revision": 2,
        "slots": {
            s: {"status": status, "gate_errors": errors or []} for s in ("caption", "heading")
        },
    }


def test_probe_creates_then_probes_every_slot(tmp_path, monkeypatch):
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST" and request.url.path == "/api/v1/styles":
            return httpx.Response(201, json=_view("draft"))
        return httpx.Response(200, json=_view())

    _wire(monkeypatch, handler, seen)
    pkg = _package(tmp_path, {"caption": "a", "heading": "b"})
    result = CliRunner().invoke(cli.app, ["styles", "probe", str(pkg)])
    assert result.exit_code == 0, result.output
    assert [(r.method, r.url.path) for r in seen] == [
        ("POST", "/api/v1/styles"),
        ("POST", "/api/v1/styles/tpl_1/slots/caption/probe"),
        ("POST", "/api/v1/styles/tpl_1/slots/heading/probe"),
    ]
    assert "tpl_1" in result.output and "caption: probed" in result.output
    assert "secret-token" not in result.output


def test_unknown_slot_file_is_refused_before_any_request(tmp_path, monkeypatch):
    seen: list[httpx.Request] = []
    _wire(monkeypatch, lambda r: httpx.Response(500), seen)
    pkg = _package(tmp_path, {"footer": "x"})
    result = CliRunner().invoke(cli.app, ["styles", "probe", str(pkg)])
    assert result.exit_code == 2
    assert seen == []


def test_any_failed_slot_exits_1_and_prints_errors(tmp_path, monkeypatch):
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/v1/styles":
            return httpx.Response(201, json=_view("draft"))
        return httpx.Response(200, json=_view("failed", ["no-fetch (line 3): fetch is banned"]))

    _wire(monkeypatch, handler, seen)
    pkg = _package(tmp_path, {"caption": "a"})
    result = CliRunner().invoke(cli.app, ["styles", "probe", str(pkg)])
    assert result.exit_code == 1
    assert "no-fetch (line 3): fetch is banned" in result.output


def test_template_id_updates_with_current_revision(tmp_path, monkeypatch):
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=_view())

    _wire(monkeypatch, handler, seen)
    pkg = _package(tmp_path, {"caption": "a"})
    (pkg / "rules.md").write_text("be bold", encoding="utf-8")
    result = CliRunner().invoke(cli.app, ["styles", "probe", str(pkg), "--template-id", "tpl_1"])
    assert result.exit_code == 0, result.output
    put = next(r for r in seen if r.method == "PUT")
    sent = json.loads(put.content)
    assert sent["base_revision"] == 2 and sent["rules"] == "be bold"
    assert sent["slots"] == {"caption": {"source": "a"}}


def test_oversized_module_and_symlink_are_refused(tmp_path, monkeypatch):
    seen: list[httpx.Request] = []
    _wire(monkeypatch, lambda r: httpx.Response(500), seen)
    pkg = _package(tmp_path, {"caption": "x" * 20_001})
    assert CliRunner().invoke(cli.app, ["styles", "probe", str(pkg)]).exit_code == 2
    outside = tmp_path.parent / "outside.tsx"
    outside.write_text("x", encoding="utf-8")
    (pkg / "slots" / "caption.tsx").unlink()
    try:
        (pkg / "slots" / "caption.tsx").symlink_to(outside)
    except OSError:
        return
    assert CliRunner().invoke(cli.app, ["styles", "probe", str(pkg)]).exit_code == 2
    assert seen == []


def test_network_failure_exits_1_without_the_token(tmp_path, monkeypatch):
    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    _wire(monkeypatch, boom, [])
    pkg = _package(tmp_path, {"caption": "a"})
    result = CliRunner().invoke(cli.app, ["styles", "probe", str(pkg)])
    assert result.exit_code == 1
    assert "secret-token" not in result.output
    assert "ConnectError" in result.output


def test_invalid_packages_make_no_request(tmp_path, monkeypatch):
    seen: list[httpx.Request] = []
    _wire(monkeypatch, lambda r: httpx.Response(500), seen)
    run = lambda p: CliRunner().invoke(cli.app, ["styles", "probe", str(p)])  # noqa: E731
    empty = tmp_path / "empty"
    empty.mkdir()
    assert run(empty).exit_code == 2  # no template.json
    no_slots = tmp_path / "noslots"
    no_slots.mkdir()
    _package(no_slots, {})
    assert run(no_slots).exit_code == 2
    unknown = tmp_path / "unknown"
    unknown.mkdir()
    _package(unknown, {"caption": "a"}, {**BODY, "bogus": 1})
    assert run(unknown).exit_code == 2
    assert seen == []


def test_non_probed_status_fails_and_422_list_prints_loc_and_msg(tmp_path, monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/v1/styles":
            return httpx.Response(201, json=_view("draft"))
        return httpx.Response(200, json=_view("draft"))

    _wire(monkeypatch, handler, [])
    pkg = _package(tmp_path, {"caption": "a"})
    assert CliRunner().invoke(cli.app, ["styles", "probe", str(pkg)]).exit_code == 1

    _wire(
        monkeypatch,
        lambda r: httpx.Response(
            422, json={"detail": [{"loc": ["body", "name"], "msg": "too short", "input": "x"}]}
        ),
        [],
    )
    result = CliRunner().invoke(cli.app, ["styles", "probe", str(pkg)])
    assert result.exit_code == 1
    assert "body.name: too short" in result.output and '"input"' not in result.output
