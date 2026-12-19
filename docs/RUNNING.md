# Running Adrie

[Documentation](README.md) · [Dashboard](../dashboard/README.md) · [Control plane](python-control-plane.md)

## Choose a local setup

| Goal | What to start | Where to open it |
| --- | --- | --- |
| Use an existing Stage 1 stack | No extra process | [Caddy dashboard](http://localhost:8088) |
| Edit the UI with hot reload | Vite and an existing API | [Development dashboard](http://127.0.0.1:5173/login) |
| Test layouts with synthetic projects | [Offline dashboard server](../e2e/README.md#offline-redesign-preview) | [Fixture dashboard](http://127.0.0.1:5187) |
| Preview isolated Studio styles against Stage 1 | [Branch preview and frame](../e2e/README.md#branch-preview-with-the-running-stage-1-backend) | [Branch dashboard](http://localhost:5187) and frame on port `5188` |
| Work on backend services | [Local process setup](#local-development) | FastAPI on port `8000` and Temporal UI on port `8233` |

Stop one preview before starting the other on port `5187`. Only the fixture
dashboard uses synthetic data. A real backend can save edits and start paid jobs.

## Dashboard with hot reload

Use this setup when the API is already listening at `127.0.0.1:8000`. For a first
Docker deployment, follow the [Stage 1 runbook](operations/stage1-local-docker.md).
For a frontend review without an account, choose the offline setup above.

From the repository root, use Bun for the locked install and npm to launch Vite.
Skip the install if the dependencies are already current.

```sh
cd dashboard
bun install --frozen-lockfile
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open [the sign-in page](http://127.0.0.1:5173/login). Vite forwards `/api/v1` and
`/auth` to FastAPI. Leave `VITE_CONTROL_PLANE_URL` unset for this path.
Press `Ctrl+C` in the Vite terminal to stop the frontend. The containers keep running.

### Sign-in and troubleshooting

- **Password form.** Use the development account configured on the API.
  Local Stage 1 deployments usually read `THOTH_AUTH_DEV_USERNAME` and
  `THOTH_AUTH_DEV_PASSWORD` from the untracked `.env.stage1.local`. The example
  file contains placeholders. Keep the values out of documentation and logs.
- **Provider sign-in.** Use the configured site at [localhost:8088](http://localhost:8088)
  for Google or GitHub callbacks and the email verification step.
- **Missing sign-in method.** Check [the provider list](http://127.0.0.1:5173/auth/providers)
  and the [API settings](python-control-plane.md#who-may-sign-in).
- **Origin rejected.** Use the exact loopback URL printed by Vite. Keep the API
  setting `THOTH_SITE_ORIGIN=http://localhost:8088` for local Stage 1. The proxy
  checks the browser origin against its own host and port before forwarding it
  as the Stage 1 default.
- **Unexpected account.** Start Vite without `THOTH_DEV_TOKEN` when testing browser
  sign-in. A token set in the server environment adds a bearer header to requests.

## Local development

For backend work, follow the [process and port table](python-control-plane.md#local-topology)
and [configuration guide](python-control-plane.md#configuration-without-secret-disclosure).
The worker requires the editor PostgreSQL database. Avoid running a second API or
Temporal server on ports already held by Docker.

1. Start the Temporal development server on `7233`.
2. Start FastAPI and the Python worker in separate terminals inside `python/`.
3. Start [Vite](#dashboard-with-hot-reload). The worker polls `thoth-control-plane`.
4. Stop Vite, FastAPI, the worker, and then Temporal with `Ctrl+C` in each terminal.

### The `thoth-control` client

Run `thoth-control` from `python/` after [installing dependencies](../python/README.md).
Set `THOTH_CONTROL_PLANE_URL` (default `http://localhost:8000`) and supply
`THOTH_CONTROL_PLANE_API_KEY` through the environment. Keep secrets out of shell history.

Use `uv run thoth-control workflow --help` to inspect commands without starting a run.
The following are separate examples for a real workspace. Replace the placeholders
and run only the action you intend. Starting a workflow can incur provider charges.

```powershell
uv run thoth-control workflow start --url '<source_url>' --style '<preset_id>'
uv run thoth-control workflow watch '<workflow_id>'
uv run thoth-control workflow approve '<workflow_id>' --approval-id '<approval_id>' --decision approve
uv run thoth-control workflow cancel '<workflow_id>'
```

If `workflow start` loses the response, repeat the same request using
`--idempotency-key` with the key printed by the CLI. A fresh key can start a second
workflow. See the [HTTP contract](python-control-plane.md#v1-http-contract).

`workflow watch` opens the authorized `/events` Server-Sent Events stream and prints each typed
lifecycle event until the server closes the stream; it is not a one-time status lookup.

## Deploy with reports in PostgreSQL

Workflow reports (source investigation, attribution, assembly, footage) live in
the `workflow_reports` table of the editor PostgreSQL, not in report files. `make deploy` runs, in
this order: `editor migrate` -> stop the old worker -> `thoth-control reports import` (imports the
existing report files once) -> check the import printed `invalid=0` -> `up -d --wait`. If the
import is not clean the script exits with the old worker still stopped; decide, then re-run.

- Back up PostgreSQL and the artifact volume together; media stays on the volume.
- Every workflow depends on the editor PostgreSQL. Without it the worker does not start and the
  API answers `503 report_store_unavailable` for report artifacts.
- Never roll the image back while workflows are in flight: an older image does not read the
  stored reports.
