"""The two web sites' Content-Security-Policy, asserted whole (plan 2026-12-08, Task 8).

The dashboard keeps its policy and only learns to embed the preview frame. The frame runs
model-written slot modules, so its own policy is part of the containment: no fetch or socket
beyond its own blob: URLs, no eval, no inline script, and it may be embedded only by the dashboard.
CSP does not govern WebRTC, and the dashboard's frame-src bounds where the frame may navigate, so
the frame can still send away the draft it holds; the gate, the probe and slot approval stand
against that.
"""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
CADDYFILE = (ROOT / "deploy/web/Caddyfile").read_text(encoding="utf-8")

DASHBOARD_CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; "
    "font-src 'self' data:; frame-src {$THOTH_PREVIEW_FRAME_ORIGIN:http://127.0.0.1:8089}; "
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
)
FRAME_CSP = (
    "default-src 'none'; script-src 'self' blob:; style-src 'self'; "
    "img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; "
    "connect-src blob:; frame-src 'none'; worker-src 'none'; object-src 'none'; "
    "base-uri 'none'; form-action 'none'; frame-ancestors {$THOTH_SITE_ORIGIN:http://localhost:8088}"
)


def _site(address: str) -> str:
    """The text of the top-level site block that starts with `address`."""
    start = CADDYFILE.index(f"\n{address} {{") + 1
    # Env placeholders ({$NAME:default}) are not blocks: blank them out of the brace count.
    masked = re.sub(r"\{\$[^}]*\}", lambda found: "_" * len(found.group(0)), CADDYFILE)
    depth = 0
    for index in range(start + len(address), len(masked)):
        if masked[index] == "{":
            depth += 1
        elif masked[index] == "}":
            depth -= 1
            if depth == 0:
                return CADDYFILE[start : index + 1]
    raise AssertionError(f"unclosed site {address}")


def _csp(site: str) -> str:
    found = re.findall(r'Content-Security-Policy "([^"]*)"', site)
    assert len(found) == 1, found
    return found[0]


def _directives(policy: str) -> dict[str, list[str]]:
    parsed = [part.split() for part in policy.split(";") if part.strip()]
    return {words[0]: words[1:] for words in parsed}


DASHBOARD = _site("{$THOTH_SITE_ADDRESS::8088}")
FRAME = _site(":8089")
#: The frame's headers, imported by its site and again by its error route.
FRAME_HEADERS = _site("(frame_headers)")


def test_the_dashboard_policy_only_gains_the_preview_frame() -> None:
    assert _csp(DASHBOARD) == DASHBOARD_CSP
    directives = _directives(_csp(DASHBOARD))
    assert directives["script-src"] == ["'self'"]  # never 'unsafe-eval'
    assert 'X-Frame-Options "DENY"' in DASHBOARD


def test_the_dashboard_frames_only_the_preview_frame_origin() -> None:
    # The frame may navigate only where this allows, so a second origin widens what a hostile
    # slot module can reach (the navigation residual). Keep it to the one frame origin.
    frame_src = _directives(_csp(DASHBOARD))["frame-src"]
    assert frame_src == ["{$THOTH_PREVIEW_FRAME_ORIGIN:http://127.0.0.1:8089}"]


def test_frame_csp_blocks_the_network_and_embeds_only_in_the_dashboard() -> None:
    assert _csp(FRAME_HEADERS) == FRAME_CSP
    directives = _directives(_csp(FRAME_HEADERS))
    # Ruling M: only the frame's own object URLs, so @remotion/media decodes as renders do; no
    # http(s), ws(s) or data: ever.
    assert directives["connect-src"] == ["blob:"]
    assert directives["default-src"] == ["'none'"]
    assert directives["frame-ancestors"] == ["{$THOTH_SITE_ORIGIN:http://localhost:8088}"]
    for words in directives.values():
        assert "'unsafe-eval'" not in words and "'unsafe-inline'" not in words
        assert "*" not in words and "http:" not in words and "https:" not in words
    assert directives["worker-src"] == ["'none'"]
    assert 'X-DNS-Prefetch-Control "off"' in FRAME_HEADERS
    # Framing is governed by frame-ancestors; X-Frame-Options DENY would refuse the dashboard too.
    assert "X-Frame-Options" not in FRAME + FRAME_HEADERS


def test_frame_error_responses_carry_the_same_headers() -> None:
    # Caddy drops headers set before a handler errors, so a missing asset's 404 went out bare.
    assert "Content-Security-Policy" not in FRAME
    assert FRAME.count("import frame_headers") == 2
    errors = FRAME[FRAME.index("handle_errors {") :]
    assert "import frame_headers" in errors


def test_the_frame_site_serves_only_its_static_build() -> None:
    assert "root * /srv/frame" in FRAME
    assert "reverse_proxy" not in FRAME  # the frame origin never reaches the API
    assert "/srv/dashboard" not in FRAME
    # A sandboxed document has an opaque origin, so its module script and fonts load in CORS mode.
    assert 'Access-Control-Allow-Origin "*"' in FRAME_HEADERS
    assert 'X-Content-Type-Options "nosniff"' in FRAME_HEADERS
    assert 'Referrer-Policy "no-referrer"' in FRAME_HEADERS


def test_the_image_and_the_overlay_carry_the_frame() -> None:
    dockerfile = (ROOT / "Dockerfile.web").read_text(encoding="utf-8")
    assert "COPY --from=build /src/dashboard/dist-frame /srv/frame" in dockerfile
    overlay = (ROOT / "compose.stage1.web.yml").read_text(encoding="utf-8")
    assert '"127.0.0.1:${THOTH_PREVIEW_FRAME_PORT:-8089}:8089"' in overlay
    for line in (
        "THOTH_PREVIEW_FRAME_ORIGIN: ${THOTH_PREVIEW_FRAME_ORIGIN:-http://127.0.0.1:8089}",
        "THOTH_SITE_ORIGIN: ${THOTH_SITE_ORIGIN:-http://localhost:8088}",
    ):
        assert line in overlay
