# Adrie Control Plane

This is the isolated Python 3.11–3.13 `uv` project that owns the versioned workflow API,
Temporal orchestration, Python activities, and thin operator CLI.

From `python/`, install the locked dependencies and run the checks.

```powershell
uv sync --locked --all-groups
uv run ruff check .
uv run ruff format --check .
uv run pytest
```

For a local stack, start Temporal development server, FastAPI, this package's Temporal worker,
and the React dashboard in separate terminals. The canonical process commands, ports, safe
environment-variable handling, endpoints, stop order, and migration/retirement gates are in
[the operator guide](../docs/python-control-plane.md).

Run the deterministic offline vertical smoke with:

```powershell
uv run pytest tests/integration/test_control_plane_smoke.py -q
```

The smoke uses Temporal's offline time-skipping server. It verifies submit, summary/SSE,
authorization, approval across API/worker restart, completion, cancellation, the
`retryable` failure flag, and artifact download authorization. It uses offline
fixtures and does not exercise live providers.

Runtime configuration comes from `thoth_control_plane.config.Settings`.
See [configuration](../docs/python-control-plane.md#configuration-without-secret-disclosure)
for required values and [Running Adrie](../docs/RUNNING.md) for local sign-in and the
`thoth-control` CLI. Keep credentials out of source control and test output.
