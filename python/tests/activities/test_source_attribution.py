"""The attribute_source activity: read the repost report, persist the attribution."""

from __future__ import annotations

import json
from hashlib import sha256
from pathlib import Path
from typing import Any

import pytest

from tests.conftest import DownReports
from thoth_control_plane.acquisition.models import AcquisitionResult, SourceReport
from thoth_control_plane.activities.source_attribution import (
    RunnerAcquirer,
    SourceAttributionActivityInput,
    _run,
    build_production_ports,
)
from thoth_control_plane.attribution.models import AttributedPost, SourceAttribution
from thoth_control_plane.attribution.ports import AcquiredCandidate
from thoth_control_plane.attribution.service import AttributionOutcome
from thoth_control_plane.config import Settings
from thoth_control_plane.domain.models import SourceProgressEvent
from thoth_control_plane.infrastructure.report_store import ReportStoreUnavailable

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "tiktok" / "source_report_v3.json"
WORKFLOW = "wf_attr"
ORIGINAL = "https://www.tiktok.com/@vincentius.christ76/video/7677137235434687752"


def _settings(tmp_path: Path) -> Settings:
    return Settings(  # type: ignore[arg-type]
        THOTH_CONTROL_PLANE_API_KEY="k", THOTH_CONTROL_PLANE_ARTIFACT_ROOT=tmp_path
    )


def _report(workflow_id: str = WORKFLOW) -> SourceReport:
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    data["workflow_id"] = workflow_id
    data["media"][0]["location"] = f"reports/{workflow_id}/media/tiktok-1234567890.mp4"
    return SourceReport.model_validate_json(json.dumps(data))


def _persist(root: Path, store, report: SourceReport, *, with_video: bool = True) -> None:
    store.put(
        f"reports/{WORKFLOW}/source-report.json",
        "source_report",
        report.model_dump_json().encode("utf-8"),
    )
    if with_video:
        (root / report.media[0].location).parent.mkdir(parents=True, exist_ok=True)
        (root / report.media[0].location).write_bytes(b"\x00" * 2000)


class FakeAttributor:
    def __init__(self, outcome: AttributionOutcome | None = None, error: Exception | None = None):
        self.outcome = outcome
        self.error = error
        self.calls: list[tuple[str, SourceReport, Path | None]] = []

    async def identify(self, workflow_id: str, report: SourceReport, video: Path | None) -> Any:
        self.calls.append((workflow_id, report, video))
        if self.error is not None:
            raise self.error
        return self.outcome


def _replaced(original: SourceReport) -> AttributionOutcome:
    attribution = SourceAttribution(
        workflow_id=WORKFLOW,
        input=AttributedPost(
            platform="tiktok",
            canonical_url="https://www.tiktok.com/@creator/video/1234567890",
            owner_handle="creator",
        ),
        verdict="replaced",
        source=AttributedPost(
            platform="tiktok", canonical_url=ORIGINAL, owner_handle="vincentius.christ76"
        ),
        confidence="high",
    )
    return AttributionOutcome(attribution, AcquiredCandidate(f"{WORKFLOW}-c1", original, None))


@pytest.mark.asyncio
async def test_a_replaced_verdict_persists_both_artifacts(tmp_path: Path, report_store) -> None:
    report = _report()
    _persist(tmp_path, report_store, report)
    attributor = FakeAttributor(_replaced(_report(f"{WORKFLOW}-c1")))

    result = await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW), tmp_path, attributor, report_store
    )

    assert result.verdict == "replaced"
    # The attributor reads a scratch copy of the stored video, never the artifact root itself.
    video = attributor.calls[0][2]
    assert video is not None and video.as_posix().endswith(str(report.media[0].location))
    assert not video.is_relative_to(tmp_path)
    assert result.attribution is not None and result.original_report is not None
    assert result.attribution.kind == "source_attribution"
    assert result.attribution.location == f"reports/{WORKFLOW}/source-attribution.json"
    written = report_store.get(result.attribution.location)
    assert written is not None
    assert not (tmp_path / result.attribution.location).exists()
    assert result.attribution.checksum == f"sha256:{sha256(written).hexdigest()}"
    assert SourceAttribution.model_validate_json(written).verdict == "replaced"
    assert result.original_report.kind == "original_source_report"
    assert result.original_report.location == f"reports/{WORKFLOW}-c1/source-report.json"
    assert report_store.get(result.original_report.location) is not None
    assert [event.payload for event in result.events] == [
        {
            "stage": "attribution",
            "status": "succeeded",
            "elapsed_ms": result.events[0].payload["elapsed_ms"],
            "verdict": "replaced",
        }
    ]


@pytest.mark.asyncio
async def test_a_missing_video_file_is_passed_as_none(tmp_path: Path, report_store) -> None:
    _persist(tmp_path, report_store, _report(), with_video=False)
    attributor = FakeAttributor(_replaced(_report(f"{WORKFLOW}-c1")))

    await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW), tmp_path, attributor, report_store
    )

    assert attributor.calls[0][2] is None


@pytest.mark.asyncio
async def test_an_unreadable_report_is_unresolved_without_artifacts(
    tmp_path: Path, report_store
) -> None:
    report_store.put(f"reports/{WORKFLOW}/source-report.json", "source_report", b'{"legacy": true}')
    attributor = FakeAttributor()

    result = await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW), tmp_path, attributor, report_store
    )

    assert (result.verdict, result.attribution, result.original_report) == (
        "unresolved",
        None,
        None,
    )
    assert result.events[0].payload["status"] == "failed"
    assert attributor.calls == []


@pytest.mark.asyncio
async def test_a_required_tool_failure_is_a_typed_failure(tmp_path: Path, report_store) -> None:
    from thoth_control_plane.attribution.ports import AttributionError

    _persist(tmp_path, report_store, _report())

    result = await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW),
        tmp_path,
        FakeAttributor(error=AttributionError("decision_unavailable")),
        report_store,
    )

    assert (result.verdict, result.failure) == ("unresolved", "decision_unavailable")
    assert result.attribution is None and result.original_report is None
    assert result.events[0].payload["reason"] == "decision_unavailable"
    assert result.events[0].kind == "stage.failed"
    assert report_store.get(f"reports/{WORKFLOW}/source-attribution.json") is None


@pytest.mark.asyncio
async def test_an_attributor_error_is_unresolved(tmp_path: Path, report_store) -> None:
    _persist(tmp_path, report_store, _report())

    result = await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW),
        tmp_path,
        FakeAttributor(error=RuntimeError("secret detail must not leak")),
        report_store,
    )

    assert result.verdict == "unresolved"
    assert "secret detail" not in result.model_dump_json()


@pytest.mark.asyncio
async def test_the_runner_acquirer_returns_the_candidate_and_its_video(tmp_path: Path) -> None:
    candidate = f"{WORKFLOW}-c1"
    report = _report(candidate)
    (tmp_path / report.media[0].location).parent.mkdir(parents=True)
    (tmp_path / report.media[0].location).write_bytes(b"\x00" * 2000)

    async def runner(workflow_id: str, url: str, root: Path) -> AcquisitionResult:
        assert (workflow_id, url, root) == (candidate, ORIGINAL, tmp_path)
        return AcquisitionResult(report=report)

    acquired = await RunnerAcquirer(runner, tmp_path).acquire(candidate, ORIGINAL)

    assert acquired is not None and acquired.candidate_id == candidate
    assert acquired.video == (tmp_path / report.media[0].location).resolve()


@pytest.mark.asyncio
async def test_discard_removes_only_a_candidate_directory_inside_the_root(tmp_path: Path) -> None:
    async def runner(*_: Any) -> AcquisitionResult:
        raise AssertionError("not called")

    keep = tmp_path / "reports" / WORKFLOW
    gone = tmp_path / "reports" / f"{WORKFLOW}-c2"
    for folder in (keep, gone):
        folder.mkdir(parents=True)
        (folder / "x").write_bytes(b"1")
    acquirer = RunnerAcquirer(runner, tmp_path)

    await acquirer.discard(f"{WORKFLOW}-c2")
    await acquirer.discard("../outside")
    await acquirer.discard("")

    assert keep.is_dir() and not gone.exists()


def test_production_ports_follow_the_configured_keys(tmp_path: Path) -> None:
    common: dict[str, Any] = {
        "THOTH_CONTROL_PLANE_API_KEY": "k",
        "THOTH_CONTROL_PLANE_ARTIFACT_ROOT": tmp_path,
    }
    from thoth_control_plane.attribution.adapters.frames import FfmpegSceneDetector
    from thoth_control_plane.attribution.adapters.jev import JevDecisionModel
    from thoth_control_plane.attribution.adapters.speech import SherpaDiarizer, WhisperTranscriber
    from thoth_control_plane.attribution.adapters.vision import AgnoVisionReader
    from thoth_control_plane.config import SettingsValidationError

    # Operator, 2026-10-13: vision and Jev are required; no key is an error, not a rules path.
    with pytest.raises(SettingsValidationError, match="openrouter_key_missing"):
        build_production_ports(Settings(**common, THOTH_OPENROUTER_API_KEY=None), tmp_path)
    ports = build_production_ports(
        Settings(**common, THOTH_OPENROUTER_API_KEY="or-synthetic-key"), tmp_path
    )

    assert isinstance(ports.vision, AgnoVisionReader)
    assert isinstance(ports.decisions, JevDecisionModel)
    assert isinstance(ports.scenes, FfmpegSceneDetector)
    assert isinstance(ports.transcriber, WhisperTranscriber)
    assert isinstance(ports.diarizer, SherpaDiarizer)


def test_provider_keys_never_reach_an_adapter_repr_or_the_ports(tmp_path: Path) -> None:
    # Spec section 8: keys live only inside the two adapters; nothing the activity persists or
    # returns is built from an adapter, so a key that is absent from their repr cannot leak.
    ports = build_production_ports(
        Settings(
            THOTH_CONTROL_PLANE_API_KEY="k",
            THOTH_CONTROL_PLANE_ARTIFACT_ROOT=tmp_path,
            THOTH_OPENROUTER_API_KEY="or-canary-0123456789",
        ),
        tmp_path,
    )

    rendered = repr(ports)
    assert "or-canary" not in rendered


def test_the_verdict_is_a_closed_event_payload_value() -> None:
    SourceProgressEvent(
        kind="stage.completed",
        payload={"stage": "attribution", "status": "succeeded", "verdict": "original"},
    )
    with pytest.raises(ValueError):
        SourceProgressEvent(
            kind="stage.completed", payload={"stage": "attribution", "verdict": "@someone"}
        )


def test_production_discovery_leases_from_the_account_store_when_configured(
    tmp_path: Path,
) -> None:
    from cryptography.fernet import Fernet

    from thoth_control_plane.attribution.adapters.discovery import StoreLeases

    common: dict[str, Any] = {
        "THOTH_CONTROL_PLANE_API_KEY": "k",
        "THOTH_CONTROL_PLANE_ARTIFACT_ROOT": tmp_path,
        "THOTH_OPENROUTER_API_KEY": "or-synthetic-key",
    }
    anonymous = build_production_ports(Settings(**common), tmp_path)
    signed_in = build_production_ports(
        Settings(
            **common,
            THOTH_ACCOUNT_VAULT_KEY=Fernet.generate_key().decode(),
            THOTH_EDITOR_DATABASE_URL="postgresql://u:p@127.0.0.1:1/editor",
        ),
        tmp_path,
    )

    assert anonymous.discoverer._leases is None  # type: ignore[attr-defined]
    assert isinstance(signed_in.discoverer._leases, StoreLeases)  # type: ignore[attr-defined]


@pytest.mark.asyncio
async def test_the_activity_builds_without_a_key_and_fails_typed_when_called(
    tmp_path: Path, report_store
) -> None:
    # Review 2026-10-13: the worker builds this activity even with attribution switched off.
    from thoth_control_plane.activities.source_attribution import (
        build_source_attribution_activity,
    )

    settings = Settings(
        THOTH_CONTROL_PLANE_API_KEY="k",
        THOTH_CONTROL_PLANE_ARTIFACT_ROOT=tmp_path,
        THOTH_OPENROUTER_API_KEY=None,
        THOTH_SOURCE_ATTRIBUTION_ENABLED=False,
    )
    configured = build_source_attribution_activity(settings, reports=report_store)
    _persist(tmp_path, report_store, _report())

    result = await configured(SourceAttributionActivityInput(workflow_id=WORKFLOW))

    assert result.failure == "openrouter_key_missing"


@pytest.mark.asyncio
async def test_attribution_reads_and_stores_through_the_store(tmp_path: Path, report_store) -> None:
    from thoth_control_plane.activities.source_attribution import (
        build_source_attribution_activity,
    )

    _persist(tmp_path, report_store, _report())
    activity = build_source_attribution_activity(
        _settings(tmp_path),
        attributor=FakeAttributor(_replaced(_report(f"{WORKFLOW}-c1"))),
        reports=report_store,
    )
    result = await activity(SourceAttributionActivityInput(workflow_id=WORKFLOW))

    assert result.verdict == "replaced"
    assert report_store.get(f"reports/{WORKFLOW}/source-attribution.json") is not None
    assert report_store.get(f"reports/{WORKFLOW}-c1/source-report.json") is not None
    assert not (tmp_path / "reports" / WORKFLOW / "source-attribution.json").exists()


@pytest.mark.asyncio
async def test_attribution_without_a_stored_report_is_unresolved(
    tmp_path: Path, report_store
) -> None:
    from thoth_control_plane.activities.source_attribution import (
        build_source_attribution_activity,
    )

    activity = build_source_attribution_activity(
        _settings(tmp_path), attributor=FakeAttributor(), reports=report_store
    )
    result = await activity(SourceAttributionActivityInput(workflow_id=WORKFLOW))
    assert result.verdict == "unresolved"


@pytest.mark.asyncio
async def test_attribution_raises_when_the_database_is_down(tmp_path: Path) -> None:
    from thoth_control_plane.activities.source_attribution import (
        build_source_attribution_activity,
    )

    activity = build_source_attribution_activity(
        _settings(tmp_path), attributor=FakeAttributor(), reports=DownReports()
    )
    with pytest.raises(ReportStoreUnavailable):
        await activity(SourceAttributionActivityInput(workflow_id=WORKFLOW))


@pytest.mark.asyncio
async def test_a_down_store_while_writing_the_attribution_raises(
    tmp_path: Path, report_store
) -> None:
    from thoth_control_plane.activities.source_attribution import (
        build_source_attribution_activity,
    )

    _persist(tmp_path, report_store, _report())

    class ReadOnly(DownReports):
        def get(self, location: str) -> bytes | None:
            return report_store.get(location)

    activity = build_source_attribution_activity(
        _settings(tmp_path),
        attributor=FakeAttributor(_replaced(_report(f"{WORKFLOW}-c1"))),
        reports=ReadOnly(),
    )
    with pytest.raises(ReportStoreUnavailable):
        await activity(SourceAttributionActivityInput(workflow_id=WORKFLOW))


def _media_store(tmp_path: Path):
    from thoth_control_plane.infrastructure.media_store import LocalMediaStore

    root = tmp_path / "store"
    root.mkdir()
    return root, LocalMediaStore(root)


@pytest.mark.asyncio
async def test_attribution_reads_the_repost_video_from_the_store(
    tmp_path: Path, report_store
) -> None:
    store_root, store = _media_store(tmp_path)
    report = _report()
    _persist(store_root, report_store, report)  # the video lives in the store, not the root
    seen: list[Path | None] = []

    class Seeing(FakeAttributor):
        async def identify(self, workflow_id, report, video):
            seen.append(video)
            assert video is not None and video.read_bytes() == b"\x00" * 2000
            return await super().identify(workflow_id, report, video)

    await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW),
        tmp_path / "unused-root",
        Seeing(_replaced(_report(f"{WORKFLOW}-c1"))),
        report_store,
        media=store,
    )
    assert seen and seen[0] is not None and not seen[0].exists()  # scratch removed afterwards


@pytest.mark.asyncio
async def test_the_original_media_is_pushed_and_candidates_land_in_the_scratch(
    tmp_path: Path, report_store
) -> None:
    from thoth_control_plane.activities.source_attribution import ACQUISITION_ROOT

    store_root, store = _media_store(tmp_path)
    _persist(store_root, report_store, _report())
    original = _report(f"{WORKFLOW}-c1")

    class Finding(FakeAttributor):
        async def identify(self, workflow_id, report, video):
            path = ACQUISITION_ROOT.get() / str(original.media[0].location)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"original-video")
            return await super().identify(workflow_id, report, video)

    await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW),
        tmp_path / "unused-root",
        Finding(_replaced(original)),
        report_store,
        media=store,
    )
    stored = store.stat(str(original.media[0].location))
    assert stored.size_bytes == len(b"original-video")


@pytest.mark.asyncio
async def test_the_runner_acquirer_follows_the_running_scratch_root(tmp_path: Path) -> None:
    from thoth_control_plane.activities.source_attribution import ACQUISITION_ROOT

    roots: list[Path] = []

    async def runner(workflow_id: str, url: str, root: Path) -> AcquisitionResult:
        roots.append(root)
        return AcquisitionResult(report=_report(workflow_id))

    acquirer = RunnerAcquirer(runner, tmp_path / "fallback")
    token = ACQUISITION_ROOT.set(tmp_path / "scratch")
    try:
        await acquirer.acquire(f"{WORKFLOW}-c1", ORIGINAL)
    finally:
        ACQUISITION_ROOT.reset(token)
    await acquirer.acquire(f"{WORKFLOW}-c2", ORIGINAL)
    assert roots == [tmp_path / "scratch", tmp_path / "fallback"]


@pytest.mark.asyncio
async def test_the_heartbeat_covers_the_pull_and_the_original_push(
    tmp_path: Path, report_store, monkeypatch: pytest.MonkeyPatch
) -> None:
    from tests.activities.heartbeat_support import WatchedHeartbeat, WatchingStore
    from thoth_control_plane.activities import source_attribution
    from thoth_control_plane.activities.source_attribution import ACQUISITION_ROOT

    heartbeat = WatchedHeartbeat()
    monkeypatch.setattr(source_attribution, "_heartbeat", heartbeat)
    store_root = tmp_path / "store"
    store_root.mkdir()
    store = WatchingStore(store_root, heartbeat)
    _persist(store_root, report_store, _report())
    original = _report(f"{WORKFLOW}-c1")

    class Finding(FakeAttributor):
        async def identify(self, workflow_id, report, video):
            path = ACQUISITION_ROOT.get() / str(original.media[0].location)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"original-video")
            return await super().identify(workflow_id, report, video)

    await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW),
        tmp_path / "unused-root",
        Finding(_replaced(original)),
        report_store,
        media=store,
    )
    assert [call for call, _ in store.calls] == ["fetch", "put"]
    assert all(running for _, running in store.calls)
    assert heartbeat.stopped.is_set()


@pytest.mark.asyncio
async def test_a_failed_original_push_stores_no_original_report(
    tmp_path: Path, report_store
) -> None:
    from thoth_control_plane.activities.source_attribution import ACQUISITION_ROOT
    from thoth_control_plane.infrastructure.media_store import (
        LocalMediaStore,
        MediaStoreUnavailable,
    )

    class Down(LocalMediaStore):
        def put_file(self, location: str, path: Path) -> None:
            raise MediaStoreUnavailable("media_store_unavailable")

    store_root = tmp_path / "store"
    store_root.mkdir()
    _persist(store_root, report_store, _report())
    original = _report(f"{WORKFLOW}-c1")

    class Finding(FakeAttributor):
        async def identify(self, workflow_id, report, video):
            path = ACQUISITION_ROOT.get() / str(original.media[0].location)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"original-video")
            return await super().identify(workflow_id, report, video)

    with pytest.raises(MediaStoreUnavailable):
        await _run(
            SourceAttributionActivityInput(workflow_id=WORKFLOW),
            tmp_path / "unused-root",
            Finding(_replaced(original)),
            report_store,
            media=Down(store_root),
        )
    assert report_store.get(f"reports/{WORKFLOW}-c1/source-report.json") is None


class Asking(FakeAttributor):
    """Records one decision request the way the Jev adapter does during a run."""

    async def identify(self, workflow_id, report, video):
        from thoth_control_plane.attribution.adapters.jev import RECORDED

        recorded = RECORDED.get()
        assert recorded is not None
        recorded.append({"request": {"state": {"caption": "x"}}, "answers": {"a": 1}})
        return await super().identify(workflow_id, report, video)


@pytest.mark.asyncio
async def test_the_decision_requests_are_stored_next_to_the_attribution(
    tmp_path: Path, report_store
) -> None:
    store_root, store = _media_store(tmp_path)
    _persist(store_root, report_store, _report())

    result = await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW),
        tmp_path / "unused-root",
        Asking(_replaced(_report(f"{WORKFLOW}-c1"))),
        report_store,
        media=store,
    )

    assert result.verdict == "replaced"
    stored = json.loads((store_root / "reports" / WORKFLOW / "decisions.json").read_text("utf-8"))
    assert stored == [{"request": {"state": {"caption": "x"}}, "answers": {"a": 1}}]


@pytest.mark.asyncio
async def test_a_run_that_asks_nothing_stores_no_decisions(tmp_path: Path, report_store) -> None:
    store_root, store = _media_store(tmp_path)
    _persist(store_root, report_store, _report())

    await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW),
        tmp_path / "unused-root",
        FakeAttributor(_replaced(_report(f"{WORKFLOW}-c1"))),
        report_store,
        media=store,
    )

    assert not (store_root / "reports" / WORKFLOW / "decisions.json").exists()


@pytest.mark.asyncio
async def test_a_failed_decisions_push_leaves_the_attribution_standing(
    tmp_path: Path, report_store, caplog: pytest.LogCaptureFixture
) -> None:
    from thoth_control_plane.infrastructure.media_store import (
        LocalMediaStore,
        MediaStoreUnavailable,
    )

    class DecisionsDown(LocalMediaStore):
        def put_file(self, location: str, path: Path) -> None:
            if location.endswith("/decisions.json"):
                raise MediaStoreUnavailable("media_store_unavailable")
            super().put_file(location, path)

    store_root = tmp_path / "store"
    store_root.mkdir()
    _persist(store_root, report_store, _report())

    result = await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW),
        tmp_path / "unused-root",
        Asking(_replaced(_report(f"{WORKFLOW}-c1"))),
        report_store,
        media=DecisionsDown(store_root),
    )

    assert result.verdict == "replaced" and result.attribution is not None
    assert report_store.get(f"reports/{WORKFLOW}-c1/source-report.json") is not None
    assert "decision requests not stored" in caplog.text


@pytest.mark.asyncio
async def test_without_a_running_attribution_the_acquirer_has_no_root(tmp_path: Path) -> None:
    async def runner(*_: Any) -> AcquisitionResult:
        raise AssertionError("not called")

    with pytest.raises(RuntimeError, match="no acquisition root"):
        await RunnerAcquirer(runner).acquire(f"{WORKFLOW}-c1", ORIGINAL)


def test_production_attribution_acquires_only_below_the_scratch_root(tmp_path: Path) -> None:
    from thoth_control_plane.activities.source_attribution import _OnFirstUse

    assert _OnFirstUse(_settings(tmp_path))._root is None


def _carousel(workflow_id: str = WORKFLOW) -> SourceReport:
    data = json.loads(_report(workflow_id).model_dump_json())
    first = data["media"][0]
    data["media"] = [
        first,
        {
            **first,
            "media_id": "media_2",
            "kind": "image",
            "index": 2,
            "location": f"reports/{workflow_id}/media/slide-2.jpg",
            "media_type": "image/jpeg",
            "bytes": 2000,
        },
        {
            **first,
            "media_id": "media_3",
            "index": 3,
            "location": f"reports/{workflow_id}/media/slide-3.mp4",
        },
    ]
    return SourceReport.model_validate_json(json.dumps(data))


def _persist_all(root: Path, store, report: SourceReport) -> None:
    _persist(root, store, report)
    for media in report.media[1:]:
        (root / media.location).write_bytes(b"\x01" * 2000)


@pytest.mark.asyncio
async def test_every_other_carousel_slide_reaches_an_attributor_that_reads_slides(
    tmp_path: Path, report_store
) -> None:
    report = _carousel()
    _persist_all(tmp_path, report_store, report)
    seen: list[Any] = []

    class Slides(FakeAttributor):
        async def identify(self, workflow_id, report, video, *, slides=()):
            seen.extend((kind, path.name, path.read_bytes()[:1]) for kind, path in slides)
            return await super().identify(workflow_id, report, video)

    result = await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW),
        tmp_path,
        Slides(_replaced(_report(f"{WORKFLOW}-c1"))),
        report_store,
    )

    assert result.verdict == "replaced"
    assert seen == [("image", "slide-2.jpg", b"\x01"), ("video", "slide-3.mp4", b"\x01")]


@pytest.mark.asyncio
async def test_a_three_argument_attributor_still_runs_on_a_carousel(
    tmp_path: Path, report_store
) -> None:
    report = _carousel()
    _persist_all(tmp_path, report_store, report)
    attributor = FakeAttributor(_replaced(_report(f"{WORKFLOW}-c1")))

    result = await _run(
        SourceAttributionActivityInput(workflow_id=WORKFLOW), tmp_path, attributor, report_store
    )

    assert result.verdict == "replaced" and len(attributor.calls) == 1
