"""Style harness domain: run model, price lookup and the cost estimate (phase 2)."""

from __future__ import annotations

import math
from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from thoth_control_plane.domain.style_harness import (
    HarnessEvent,
    HarnessPrices,
    StyleHarnessRun,
    estimate_run_usd,
    prices_for,
)

NOW = datetime(2026, 12, 9, tzinfo=UTC)


def make_run(**changes: object) -> StyleHarnessRun:
    fields: dict[str, object] = {
        "run_id": "shr_" + "a" * 24,
        "workspace_id": "ws_one",
        "template_id": "tpl_" + "b" * 24,
        "kind": "create",
        "prompt": "a loud news look",
        "base_revision": 0,
        "provider_id": "openrouter",
        "model_id": "m",
        "cap_usd": 5.0,
        "estimate_usd": 1.0,
        "created_at": NOW,
        "updated_at": NOW,
    }
    return StyleHarnessRun.model_validate({**fields, **changes})


def test_estimate_follows_the_formula() -> None:
    prices = HarnessPrices(usd_per_token_in=3e-6, usd_per_token_out=15e-6)
    base = math.ceil(40_000 / 4)
    expected = 14 * ((base + 6_000) * 3e-6 + 1_500 * 15e-6) + 3 * (10_000 * 3e-6 + 800 * 15e-6)
    assert estimate_run_usd(40_000, prices) == pytest.approx(expected)


def test_prices_prefer_an_exact_key_and_need_both_sides() -> None:
    table = {
        ("provider_call", "*", "token_in"): 1.0,
        ("provider_call", "*", "token_out"): 2.0,
        ("provider_call", "m", "token_in"): 3.0,
    }
    assert prices_for("m", table) == HarnessPrices(usd_per_token_in=3.0, usd_per_token_out=2.0)
    assert prices_for("x", table) == HarnessPrices(usd_per_token_in=1.0, usd_per_token_out=2.0)
    assert prices_for("m", {("provider_call", "m", "token_in"): 3.0}) is None


def test_a_run_id_must_match_the_pattern() -> None:
    with pytest.raises(ValidationError):
        make_run(run_id="shr_nothex")


def test_an_event_text_is_cut() -> None:
    assert len(HarnessEvent(at=NOW, kind="message", text="x" * 5_000).text) == 2_000
