"""Tests asserting worker startup ordering for provider log redaction."""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from typing import Any

import pytest

from thoth_control_plane import worker
from thoth_control_plane.config import Settings, SettingsValidationError


@pytest.fixture(autouse=True)
def _editor_database(monkeypatch: pytest.MonkeyPatch) -> None:
    """Every worker needs the editor database; tests that omit it pass None explicitly."""
    monkeypatch.setenv("THOTH_EDITOR_DATABASE_URL", "postgresql://u:p@127.0.0.1:5432/db")


async def _no_watch() -> None:
    return None


class _StopWorker(Exception):
    """Sentinel raised to stop `run_worker` right after the capability check."""


@pytest.mark.asyncio
async def test_worker_configures_provider_logging_before_capability_check(monkeypatch) -> None:
    calls: list[str] = []
    monkeypatch.setattr(worker, "configure_logging", lambda: calls.append("json"))
    monkeypatch.setattr(worker, "preload_heavy_modules", lambda: calls.append("preload"))
    monkeypatch.setattr(worker, "warm_up", lambda settings: calls.append("warm"))
    monkeypatch.setattr(worker, "check_media_store", lambda settings: calls.append("media"))
    monkeypatch.setattr(worker, "watch_event_loop", _no_watch)
    monkeypatch.setattr(worker, "configure_provider_logging", lambda: calls.append("logging"))

    async def capability():
        calls.append("capability")
        raise _StopWorker

    monkeypatch.setattr(worker, "check_scrapling_capability", capability)
    with pytest.raises(_StopWorker):
        await worker.run_worker(
            Settings(THOTH_CONTROL_PLANE_API_KEY="test-key", THOTH_SOURCE_ATTRIBUTION_ENABLED=False)
        )
    assert calls == ["json", "preload", "warm", "media", "logging", "capability"]


@pytest.mark.asyncio
async def test_the_yt_dlp_check_runs_in_the_background_and_stops_with_the_worker(
    monkeypatch,
) -> None:
    started = asyncio.Event()
    cancelled: list[bool] = []

    async def capability():
        return None

    async def freshness():
        started.set()
        try:
            await asyncio.Future()
        except asyncio.CancelledError:
            cancelled.append(True)
            raise

    async def connect(*args, **kwargs):
        await started.wait()
        raise _StopWorker

    monkeypatch.setattr(worker, "configure_logging", lambda: None)
    monkeypatch.setattr(worker, "preload_heavy_modules", lambda: None)
    monkeypatch.setattr(worker, "warm_up", lambda settings: None)
    monkeypatch.setattr(worker, "check_media_store", lambda settings: None)
    monkeypatch.setattr(worker, "watch_event_loop", _no_watch)
    monkeypatch.setattr(worker, "configure_provider_logging", lambda: None)
    monkeypatch.setattr(worker, "check_scrapling_capability", capability)
    monkeypatch.setattr(worker, "check_freshness", freshness)
    monkeypatch.setattr(worker.Client, "connect", connect)
    with pytest.raises(_StopWorker):
        await worker.run_worker(
            Settings(THOTH_CONTROL_PLANE_API_KEY="test-key", THOTH_SOURCE_ATTRIBUTION_ENABLED=False)
        )
    await asyncio.sleep(0)
    assert cancelled == [True]


@pytest.mark.asyncio
async def test_run_worker_installs_the_step_sink_beside_the_usage_sink(monkeypatch) -> None:
    from thoth_control_plane import progress
    from thoth_control_plane.infrastructure.step_store import StepStore

    async def capability():
        raise _StopWorker

    monkeypatch.setattr(worker, "configure_logging", lambda: None)
    monkeypatch.setattr(worker, "preload_heavy_modules", lambda: None)
    monkeypatch.setattr(worker, "warm_up", lambda settings: None)
    monkeypatch.setattr(worker, "check_media_store", lambda settings: None)
    monkeypatch.setattr(worker, "watch_event_loop", _no_watch)
    monkeypatch.setattr(worker, "configure_provider_logging", lambda: None)
    monkeypatch.setattr(worker, "check_scrapling_capability", capability)
    with pytest.raises(_StopWorker):
        await worker.run_worker(
            Settings(THOTH_CONTROL_PLANE_API_KEY="test-key", THOTH_SOURCE_ATTRIBUTION_ENABLED=False)
        )
    assert isinstance(progress.installed(), StepStore)


def test_assembly_refuses_to_start_without_ffmpeg() -> None:
    from thoth_control_plane.config import SettingsValidationError

    off = Settings(
        THOTH_CONTROL_PLANE_API_KEY="k",
        THOTH_FFMPEG="/nonexistent/ffmpeg",
        THOTH_SOURCE_ATTRIBUTION_ENABLED=False,
    )
    worker.check_media_tools(off)  # assembly off: nothing to check

    on = off.model_copy(update={"THOTH_CONTENT_ASSEMBLY_ENABLED": True})
    with pytest.raises(SettingsValidationError, match="ffmpeg_missing"):
        worker.check_media_tools(on)
    probe_missing = on.model_copy(
        update={"THOTH_FFMPEG": "ffmpeg", "THOTH_FFPROBE": "/nonexistent/ffprobe"}
    )
    with pytest.raises(SettingsValidationError, match="ffprobe_missing"):
        worker.check_media_tools(probe_missing)


def test_assembly_refuses_to_start_without_rapidocr(monkeypatch: pytest.MonkeyPatch) -> None:
    from thoth_control_plane.config import SettingsValidationError

    monkeypatch.setattr(worker, "find_spec", lambda name: None)
    on = Settings(
        THOTH_CONTROL_PLANE_API_KEY="k",
        THOTH_CONTENT_ASSEMBLY_ENABLED=True,
        THOTH_SOURCE_ATTRIBUTION_ENABLED=False,
        THOTH_FFMPEG="sh",
        THOTH_FFPROBE="sh",
    )
    with pytest.raises(SettingsValidationError, match="rapidocr_missing"):
        worker.check_media_tools(on)


def test_assembly_refuses_to_start_without_opencv(monkeypatch: pytest.MonkeyPatch) -> None:
    from thoth_control_plane.config import SettingsValidationError

    monkeypatch.setattr(worker, "find_spec", lambda name: None if name == "cv2" else object())
    on = Settings(
        THOTH_CONTROL_PLANE_API_KEY="k",
        THOTH_CONTENT_ASSEMBLY_ENABLED=True,
        THOTH_SOURCE_ATTRIBUTION_ENABLED=False,
        THOTH_FFMPEG="sh",
        THOTH_FFPROBE="sh",
    )
    with pytest.raises(SettingsValidationError, match="opencv_missing"):
        worker.check_media_tools(on)


def _attribution_settings(tmp_path: Path, **overrides: Any) -> Settings:
    whisper = tmp_path / "whisper"
    diarization = tmp_path / "diarization"
    whisper.mkdir(exist_ok=True)
    diarization.mkdir(exist_ok=True)
    for name in ("model.bin", "config.json", "tokenizer.json"):
        (whisper / name).write_bytes(b"x")
    for name in ("segmentation.onnx", "embedding.onnx"):
        (diarization / name).write_bytes(b"x")
    values: dict[str, Any] = {
        "THOTH_CONTROL_PLANE_API_KEY": "test-only",
        "THOTH_SOURCE_ATTRIBUTION_ENABLED": True,
        "THOTH_OPENROUTER_API_KEY": "synthetic-key",
        "THOTH_WHISPER_MODEL_DIR": whisper,
        "THOTH_DIARIZATION_MODEL_DIR": diarization,
    }
    return Settings(**{**values, **overrides})


def test_attribution_starts_with_every_tool_present(tmp_path: Path) -> None:
    worker.check_media_tools(_attribution_settings(tmp_path))


@pytest.mark.parametrize(
    ("change", "code"),
    [
        ({"THOTH_OPENROUTER_API_KEY": None}, "openrouter_key_missing"),
        ({"THOTH_FFMPEG": "/nonexistent/ffmpeg"}, "ffmpeg_missing"),
        ({"THOTH_FFPROBE": "/nonexistent/ffprobe"}, "ffprobe_missing"),
        ({"THOTH_WHISPER_MODEL_DIR": Path("/nonexistent")}, "whisper_model_missing"),
        ({"THOTH_DIARIZATION_MODEL_DIR": Path("/nonexistent")}, "diarization_model_missing"),
    ],
)
def test_attribution_refuses_to_start_without_a_tool(
    tmp_path: Path, change: dict[str, Any], code: str
) -> None:
    from thoth_control_plane.config import SettingsValidationError

    with pytest.raises(SettingsValidationError, match=code):
        worker.check_media_tools(_attribution_settings(tmp_path, **change))


@pytest.mark.parametrize(
    ("module", "code"),
    [
        ("faster_whisper", "whisper_missing"),
        ("sherpa_onnx", "diarization_missing"),
        ("rapidocr", "rapidocr_missing"),
        ("cv2", "opencv_missing"),
        ("PIL", "pillow_missing"),
        ("camoufox", "camoufox_missing"),
    ],
)
def test_attribution_refuses_to_start_without_a_package(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, module: str, code: str
) -> None:
    from thoth_control_plane.config import SettingsValidationError

    real = worker.find_spec
    monkeypatch.setattr(worker, "find_spec", lambda name: None if name == module else real(name))

    with pytest.raises(SettingsValidationError, match=code):
        worker.check_media_tools(_attribution_settings(tmp_path))


@pytest.mark.asyncio
async def test_the_worker_sweeps_profiles_a_killed_worker_left_before_any_lease(
    monkeypatch,
) -> None:
    calls: list[str] = []
    monkeypatch.setattr(worker, "configure_logging", lambda: None)
    monkeypatch.setattr(worker, "preload_heavy_modules", lambda: None)
    monkeypatch.setattr(worker, "warm_up", lambda settings: None)
    monkeypatch.setattr(worker, "check_media_store", lambda settings: None)
    monkeypatch.setattr(worker, "watch_event_loop", _no_watch)
    monkeypatch.setattr(worker, "configure_provider_logging", lambda: None)
    monkeypatch.setattr(worker, "sweep_unsealed", lambda: calls.append("sweep"))

    async def capability():
        calls.append("capability")
        raise _StopWorker

    monkeypatch.setattr(worker, "check_scrapling_capability", capability)
    with pytest.raises(_StopWorker):
        await worker.run_worker(
            Settings(THOTH_CONTROL_PLANE_API_KEY="test-key", THOTH_SOURCE_ATTRIBUTION_ENABLED=False)
        )
    assert calls == ["sweep", "capability"]


def _footage_settings(tmp_path: Path, **overrides: Any) -> Settings:
    embedding = tmp_path / "embedding"
    embedding.mkdir(exist_ok=True)
    for name in ("model.onnx", "tokenizer.json"):
        (embedding / name).write_bytes(b"x")
    faces = tmp_path / "faces"
    faces.mkdir(exist_ok=True)
    for name in ("yunet.onnx", "arcface.onnx"):
        (faces / name).write_bytes(b"x")
    values: dict[str, Any] = {
        "THOTH_CONTROL_PLANE_API_KEY": "test-only",
        "THOTH_SOURCE_ATTRIBUTION_ENABLED": False,
        "THOTH_FOOTAGE_ENABLED": True,
        "THOTH_OPENROUTER_API_KEY": "synthetic-key",
        "THOTH_EDITOR_DATABASE_URL": "postgresql://u:p@127.0.0.1:5432/db",
        "THOTH_EMBEDDING_MODEL_DIR": embedding,
        "THOTH_FACE_MODELS_DIR": faces,
    }
    return Settings(**{**values, **overrides})


def test_footage_starts_with_every_tool_present(tmp_path: Path) -> None:
    worker.check_media_tools(_footage_settings(tmp_path))


@pytest.mark.parametrize(
    ("change", "code"),
    [
        ({"THOTH_OPENROUTER_API_KEY": None}, "openrouter_key_missing"),
        ({"THOTH_FFMPEG": "/nonexistent/ffmpeg"}, "ffmpeg_missing"),
        ({"THOTH_EMBEDDING_MODEL_DIR": Path("/nonexistent")}, "embedding_model_missing"),
        ({"THOTH_FACE_MODELS_DIR": Path("/nonexistent")}, "face_model_missing"),  # 10.12
        ({"_no_module": "onnxruntime"}, "embedding_runtime_missing"),
        ({"_no_module": "tokenizers"}, "embedding_runtime_missing"),
    ],
)
def test_footage_refuses_to_start_without_a_tool(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, change: dict[str, Any], code: str
) -> None:
    change = dict(change)
    absent = change.pop("_no_module", None)
    if absent is not None:
        real = worker.find_spec
        monkeypatch.setattr(worker, "find_spec", lambda n: None if n == absent else real(n))
    with pytest.raises(SettingsValidationError, match=code):
        worker.check_media_tools(_footage_settings(tmp_path, **change))


def test_the_worker_refuses_to_start_without_the_editor_database() -> None:
    from thoth_control_plane.config import SettingsValidationError

    settings = Settings(
        THOTH_CONTROL_PLANE_API_KEY="k",
        THOTH_SOURCE_ATTRIBUTION_ENABLED=False,
        THOTH_EDITOR_DATABASE_URL=None,
    )
    with pytest.raises(SettingsValidationError, match="editor_database_missing"):
        worker.check_media_tools(settings)


def test_preloading_skips_a_missing_optional_module(monkeypatch) -> None:
    monkeypatch.delitem(sys.modules, "colorsys", raising=False)
    monkeypatch.setattr(worker, "HEAVY_MODULES", ("thoth_no_such_module", "colorsys"))
    worker.preload_heavy_modules()
    assert "colorsys" in sys.modules


def test_warming_up_loads_the_embedder_only_when_footage_is_on(monkeypatch, tmp_path) -> None:
    # Each holds the GIL for a second or more; before polling, no Temporal deadline is running.
    calls: list[object] = []
    monkeypatch.setattr(worker, "load_default_build_id", lambda: calls.append("build_id"))
    monkeypatch.setattr(worker, "load_model", lambda directory: calls.append(directory))
    base = {"THOTH_CONTROL_PLANE_API_KEY": "k", "THOTH_SOURCE_ATTRIBUTION_ENABLED": False}

    worker.warm_up(Settings(**base))
    worker.warm_up(Settings(**base, THOTH_FOOTAGE_ENABLED=True, THOTH_EMBEDDING_MODEL_DIR=tmp_path))

    assert calls == ["build_id", "build_id", tmp_path]


def test_minio_is_preloaded() -> None:
    assert "minio" in worker.HEAVY_MODULES


def test_the_worker_refuses_to_start_without_its_media_store(tmp_path: Path) -> None:
    from thoth_control_plane.infrastructure.media_store import MediaStoreUnavailable

    settings = Settings(
        THOTH_CONTROL_PLANE_API_KEY="test-key",
        THOTH_CONTROL_PLANE_ARTIFACT_ROOT=tmp_path / "absent",
    )
    with pytest.raises(MediaStoreUnavailable):
        worker.check_media_store(settings)


def test_the_media_store_check_returns_the_checked_store(tmp_path: Path) -> None:
    from thoth_control_plane.infrastructure.media_store import LocalMediaStore

    store = worker.check_media_store(
        Settings(THOTH_CONTROL_PLANE_API_KEY="test-key", THOTH_CONTROL_PLANE_ARTIFACT_ROOT=tmp_path)
    )
    assert isinstance(store, LocalMediaStore)


@pytest.mark.asyncio
async def test_run_worker_serves_the_prompt_proposal_queue(monkeypatch) -> None:
    """Prompt Lab proposals and Story Assist wait on this queue; without it they time out."""
    from contextlib import asynccontextmanager

    from thoth_control_plane.activities.prompt_proposal import PROMPT_PROPOSAL_TASK_QUEUE
    from thoth_control_plane.domain.style_harness import STYLE_HARNESS_TASK_QUEUE

    queues: list[str] = []

    class _Worker:
        def __init__(self, client: object, *, task_queue: str, **kwargs: object) -> None:
            queues.append(task_queue)

        async def __aenter__(self) -> _Worker:
            return self

        async def __aexit__(self, *exc: object) -> None:
            return None

    @asynccontextmanager
    async def source_worker(*args: object, **kwargs: object):
        yield None

    async def connect(*args: object, **kwargs: object) -> object:
        return object()

    async def nothing() -> None:
        return None

    monkeypatch.setattr(worker, "configure_logging", lambda: None)
    monkeypatch.setattr(worker, "preload_heavy_modules", lambda: None)
    monkeypatch.setattr(worker, "warm_up", lambda settings: None)
    monkeypatch.setattr(worker, "check_media_store", lambda settings: None)
    monkeypatch.setattr(worker, "watch_event_loop", _no_watch)
    monkeypatch.setattr(worker, "configure_provider_logging", lambda: None)
    monkeypatch.setattr(worker, "sweep_unsealed", lambda: None)
    monkeypatch.setattr(worker, "check_scrapling_capability", nothing)
    monkeypatch.setattr(worker, "check_freshness", nothing)
    monkeypatch.setattr(worker, "connect_reports", lambda settings: None)
    monkeypatch.setattr(worker, "build_source_investigation_worker", source_worker)
    monkeypatch.setattr(worker.Client, "connect", connect)
    monkeypatch.setattr(worker, "Worker", _Worker)

    with pytest.raises(TimeoutError):
        await asyncio.wait_for(
            worker.run_worker(
                Settings(
                    THOTH_CONTROL_PLANE_API_KEY="test-key", THOTH_SOURCE_ATTRIBUTION_ENABLED=False
                )
            ),
            timeout=0.5,
        )
    # No legacy Scout adapter queue: Scout is retired (operator, 2026-10-30).
    assert queues == [PROMPT_PROPOSAL_TASK_QUEUE, STYLE_HARNESS_TASK_QUEUE]


def test_the_narration_registers_its_workflows_and_splits_its_activities_by_queue() -> None:
    """The script step needs the provider credentials, so it runs on the prompt queue."""
    from types import SimpleNamespace

    from thoth_control_plane.workflows.narration import NarrationRevoiceWorkflow, NarrationWorkflow

    fake = SimpleNamespace(
        transcribe="t", write_script="s", voice="v", write_draft="w", revoice="r", mark="m"
    )

    workflows, main, prompt = worker.narration_registrations(fake)  # type: ignore[arg-type]

    assert workflows == [NarrationWorkflow, NarrationRevoiceWorkflow]
    assert main == ["t", "v", "w", "r", "m"]
    assert prompt == ["s"]
    assert worker.narration_registrations(None) == ([], [], [])
