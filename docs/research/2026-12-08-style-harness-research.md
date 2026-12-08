# Style Harness: New Styles From a Prompt or a Reference Video

Research for the brainstorm that follows style templates slice 1 (PR #148). Nothing here is
decided yet; section 7 lists the open questions.

## 1. What the operator asked for (2026-12-08)

- Styles A and B stay the built-in defaults and cannot be changed.
- New styles are made, and later edited, from a prompt.
- New styles can also be reverse engineered from a reference video, the way A and B were made
  by hand.
- Thoth has its own "harness": an agent that turns the prompt or the reference into code that
  holds the style.
- The harness may write Remotion code itself, at the moment it is needed. If that needs a
  sandbox, build the sandbox.
- The harness should draw on well-starred video-editing skills from GitHub (Remotion, FFmpeg
  and similar).

## 2. Thoth today

| Area | Fact | Where |
|---|---|---|
| Built-in lock | A and B refuse edits (`built_in_style`), in the service and the repository | `domain/style_templates.py`, `application/styles.py` |
| Style shape | A style is data (`beats`, `cuts`, `captions`, `narration`) read by one fixed composition | `domain/style_templates.py` |
| Caption looks | Three hard-coded looks (`word_highlight`, `boxed`, `kinetic`), branched on by name | `packages/remotion-composition/src/AdvancedTimelineComposition.tsx:254-267`, `:404-418` |
| Consequence | Any look the fields cannot express is a code change to the composition today | |
| Render path | Every job runs `bundle()` on a fixed entry point, with a webpack alias for `@thoth/remotion-composition` | `renderer/src/remotion-adapter.ts:140-147`, `:120-123` |
| Consequence | A per-job style module can be aliased into the same bundle; no runtime Babel is needed on the server | |
| Renderer network | `stage1-private` is a plain bridge network, so the renderer has outbound internet | `compose.stage1.local.yml:217-219` |
| Consequence | Untrusted code must not run in the production renderer as it is configured now | |
| Release gate | Captures, frame comparison and approved goldens for a template release already exist | `renderer/src/template-release.ts`, `release-compare.ts` |
| LLM access | `complete_json` sends one OpenAI-compatible request for one JSON answer, with no tool calls and no multi-turn conversation. Stage1 runs DeepSeek V3.1 through OpenRouter | `infrastructure/prompt_provider.py:102` |
| Existing AI feature | Story Assist: a Temporal workflow with a 60 s timeout and one attempt, returning typed operations | `workflows/story_assist.py` |
| Skills | One `SKILL.md`, up to 8,000 characters, with 6,000 per stage. The `prompt_edit` target has no consumer | `domain/skills.py` |
| Reverse engineering | The `breaking-down-short-videos` skill produced the A and B readings by hand | `FaallAI/editor-eye` (private, Apache-2.0) |

The skill's breakdown records, per shot: cuts, the word each cut lands on, OCR, camera move and
loudness.

## 3. What Remotion documents

### Runtime compilation

[Just-in-time compilation](https://www.remotion.dev/docs/ai/dynamic-compilation) works in two
steps:

1. Transpile with `@babel/standalone` (presets `react` and `typescript`).
2. Pass the result to `new Function(...)`, with the Remotion APIs injected as parameters.

Remotion's own caveats: the code "runs in the global scope of the browser", and production
should use "a sandboxed `<iframe>`, and setting a content security policy".

### `@remotion/browser-bundler`

[Docs](https://www.remotion.dev/docs/browser-bundler).

- Available from 4.0.527, and we are on 4.0.548. The API is experimental.
- It needs cross-origin isolation (COOP/COEP) and `'unsafe-eval'`.
- npm imports resolve through esm.sh.
- The docs say: "This is not a sandbox; do not use it to execute untrusted source."
- It is client only and does not export video.

### Server rendering of generated code

Not documented. Thoth's per-job `bundle()` already covers it.

### The prompt-to-motion-graphics template

[Template](https://www.remotion.dev/templates/prompt-to-motion-graphics), source at
`remotion-dev/template-prompt-to-motion-graphics-saas`, which has no license file.

- **Skills:** a cheap model classifies the prompt into skill names (charts, typography,
  transitions, spring-physics, 3d). Only the matching skill markdown is appended to the system
  prompt. [Docs](https://www.remotion.dev/docs/ai/generate)
- **Follow-up edits:** returned as `{type: "edit" | "full"}`. An edit is a list of search/replace
  operations, refused when the target text is missing or ambiguous.
- **Self-correction:** an `ErrorCorrectionContext` retries when compilation fails.
- **Structured output:** uses the Vercel AI SDK with `maxRetries` on schema mismatch.

### License

[Remotion FAQ](https://www.remotion.dev/docs/license/faq).

- A service may generate Remotion code with AI and render it. Users may edit code the service
  generated.
- Users may **not** upload their own Remotion code for rendering. So Thoth must never offer an
  "import Remotion code" feature.
- The Free License covers an individual, or a team of up to 3 people.
- The FAQ files prompt-to-video tools under "Remotion for Automators": $0.01 per render, with a
  $100 monthly minimum. Confirm which one applies before any non-individual use.

## 4. Prior art

### HyperFrames `reverse-any-video` skill

Installed locally (`~/.claude/skills/reverse-any-video`; HyperFrames is Apache-2.0). Its loop:

1. Take the frame size and rate from the original.
2. Measure every cut, including jump cuts and punch-ins that the ffmpeg scene score misses.
3. Read consecutive frames around every change. A sheet taken once a second misses timing of
   1–3 frames.
4. Rebuild each layer by kind:
   - a component (text, captions, cards) is rebuilt;
   - a sub-asset is cut from the original;
   - a person is re-shot.
5. Check once at the end with a diff tool. It reports missing and extra cuts, duration, sound
   offset, and the worst moments beside the original.
6. Fix once, then stop.
7. One agent holds the whole film.

### HyperFrames `style-sampling` skill

- A style is a kit plus a written process (`REMIX.md`).
- The person has two stops: the storyboard and the draft.
- "From a reference" means taking the style's grammar, never its content, faces or voice.

### Research papers

- **[ReelCodeBench](https://arxiv.org/abs/2611.36565)** (Nov 2026): models rebuild a reference
  video as code (HTML, SVG, Canvas, Three.js), then edit that code.
  - Motion and timing are the main bottleneck.
  - Errors in the rebuild carry into the edit.
  - The best editor keeps only about 60% of what it should.
  - Scoring is a VLM rubric on rendered frames: completion per change in its time window, keep
    items for what must not change, and overall quality.
  - This rubric fits our critic directly.
- **[CodeArtist](https://arxiv.org/abs/2611.38908)** (Nov 2026): a style is distilled into an
  executable module, decoupled from content.
  - It is reusable across scenes and on cheaper models, and refined module by module.
  - This supports "style as code", kept separate from the draft content.
- **Agents that do not write code** ([Aurora](https://arxiv.org/abs/2605.18748),
  [VideoAgent](https://arxiv.org/pdf/2606.23327),
  [V-Stylist](https://arxiv.org/html/2503.12077)): these edit pixels with diffusion models. Not
  our model.
- **[Kubrick](https://arxiv.org/html/2408.10453v1):** an LLM writes Blender scripts. Older work.

### Practitioner guides

([sparki](https://sparki.io/blog/copy-video-editing-style-from-reference),
[videotto](https://www.videotto.com/blog/copy-video-editing-style),
[theaiimpact](https://www.theaiimpact.co/guides/ai-video-editor-style))

- Split a reference into cut pace, caption look, zooms, graphics, colour and sound.
- Save the result as a reusable rules file.

## 5. Sandboxing generated TSX

Sources: Remotion docs (above),
[Upstash: 7 isolation controls](https://upstash.com/kb/how-to-safely-run-ai-generated-code-in-a-code-sandbox-7-isolation-controls),
[HackerNoon: secure execution for AI artifacts](https://hackernoon.com/engineering-a-secure-execution-environment-for-ai-generated-artifacts),
[Vercel guide](https://examples.vercel.com/guides/running-ai-generated-code-sandbox). Node's
`vm` module is explicitly not a security boundary.

The gates come in layers; each one assumes the layer before it failed.

### 1. Static gate (cheap; runs before anything executes)

- Parse with TypeScript.
- Imports come from an allow-list: `react`, `remotion`, and a Thoth Style SDK only.
- The AST must not touch `fetch`, `XMLHttpRequest`, `WebSocket`, `eval`, `Function`,
  `import()`, `globalThis`, `window`, `document.cookie`, `localStorage`, or `navigator`.
- `tsc` type-checks the module against the Style SDK's slot types.
- Size and complexity are capped.

### 2. Build

- The module is bundled with the existing per-job `bundle()`.
- It is aliased as `@thoth/style-module`, so it can only plug into the slots the composition
  exposes.

### 3. Run: a separate sandbox renderer for unapproved code

- The production renderer stays unchanged.
- Network:
  - an `internal: true` Docker network that reaches only the control plane;
  - Chromium request interception allows only the bundle's own static origin.
- Container limits: read-only root, `cap_drop: ALL`, `no-new-privileges`, and pids, memory,
  CPU and wall-time limits.
- It is short-lived: one style probe per container.

### 4. Dashboard preview

- **Option A:** server-rendered stills or a short MP4 from the sandbox renderer. This is the
  safest, and slower.
- **Option B:** a sandboxed iframe on its own origin. It uses `sandbox="allow-scripts"` without
  `allow-same-origin`, and CSP `connect-src 'none'`.

### 5. Promotion

- A style module reaches real renders only after:
  - it passes the gates;
  - a probe render is captured;
  - the operator approves.
- It is stored by content hash, and the renderer refuses a module whose hash does not match.

## 6. Skills to draw on

| Repo | Stars | License | Use |
|---|---|---|---|
| [remotion-dev/skills](https://github.com/remotion-dev/skills) | 8,971 | none (all rights reserved) | Read and cite; do not vendor the text into the repo. A Thoth Style SDK guide is written in our own words |
| [heygen-com/hyperframes](https://github.com/heygen-com/hyperframes) | 97,181 | Apache-2.0 | Reverse and diff loop, `match.md` recipes. HTML renderer, so ideas rather than code |
| kajisho5 ffmpeg-skill (local) | n/a | MIT | Breakdown measurements (cuts, loudness); can be vendored with the notice |
| [digitalsamba/agent-video-toolkit](https://github.com/digitalsamba/agent-video-toolkit) | 2,978 | MIT | Candidate; not yet read |
| affaan-m/ECC video-editing | 318k (whole repo) | MIT | Candidate; not yet read |
| OpenMontage (ffmpeg/remotion skills) | 86k | AGPL-3.0 | Do not vendor: copyleft |
| FaallAI/editor-eye | private | Apache-2.0 | Our own breakdown; the reverse path's first step |

These skills run to hundreds of KB, against the 6,000 characters per stage that Thoth allows.
The harness therefore loads them by need:

1. an index;
2. the agent picks topics, either by a classifier step as the Remotion template does, or by a
   tool call;
3. only those files are appended.

## 7. Consumer subscriptions instead of API keys (checked 2026-12-08)

The operator asked whether the harness could run on a Claude, ChatGPT or Gemini subscription.

| Provider | What the docs say | Fit for Thoth's harness |
|---|---|---|
| Claude (Pro/Max) | "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods" ([Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)) | No. Thoth uses an API key (direct or through OpenRouter) |
| ChatGPT (Plus/Pro) via Codex | A ChatGPT sign-in can be copied to a headless machine (`~/.codex/auth.json`, "like a password"), but "API keys are still the recommended default for automation". Third-party apps are not addressed ([Codex auth](https://learn.chatgpt.com/docs/auth)) | Grey area; not a base to build on |
| Gemini (Google AI Pro/Ultra) via Gemini CLI | "using third-party software, tools, or services (for example, using OpenClaw with Gemini CLI OAuth) ... is a violation of applicable terms and policies", which "may be grounds for suspension or termination of your account" ([Gemini CLI terms](https://geminicli.com/docs/resources/tos-privacy/)); headless use needs an API key, Vertex or a cached login ([auth](https://geminicli.com/docs/get-started/authentication/)) | No |

What a subscription legitimately covers: the operator's own use of Claude Code, Codex or Gemini CLI. Styles A and B were
made that way, with Claude Code building the composition by hand. An operator-side path can keep
using it, as long as its output still passes Thoth's gates (static check, sandbox probe, approval).

## 8. Open questions for the brainstorm

1. **Slots versus a whole composition.**
   - Does generated code fill typed slots (caption, beat overlay, transition, background,
     heading) inside the existing composition?
   - Or does it write a whole composition?
   - Slots keep timeline, audio and lock rules intact, and CodeArtist's result favours a module
     decoupled from content.
2. **Model.**
   - DeepSeek V3.1 answers Story Assist today. Code generation and the visual critic need a
     strong code model and a vision model (through OpenRouter or another provider).
   - The cost per style needs an estimate before the first paid call.
3. **Agent loop.** `complete_json` is single-shot. The harness needs a multi-turn loop with
   tools: read a skill, write a module, compile, render a probe, critique. It also needs a
   longer workflow timeout than 60 s.
4. **Preview.** Server stills or MP4 (A) versus a sandboxed iframe (B).
5. **Reverse path.**
   - Does the editor-eye breakdown move into Thoth's image (it uses whisper, OCR and ffmpeg,
     which are already there)?
   - Or does it stay an operator-side skill?
6. **Built-ins.** Should A and B be re-expressed as slot implementations? That would prove the
   SDK, but it moves golden frames.
7. **Rights.** The reference path takes grammar only, never a creator's content, faces or voice,
   as HyperFrames does.
8. **Remotion license tier** for Thoth's use.
