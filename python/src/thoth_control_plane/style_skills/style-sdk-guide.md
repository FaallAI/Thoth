# Style SDK guide

A slot module is a Remotion component the composition draws in one fixed place. It receives only the
props listed here. It is untrusted code: a static gate checks it before any preview or render.

## Module shape

- One file, one `export default function Name(props) {...}` (a named function, an anonymous one, or
  the name of a top-level `const` arrow). Not async, not a generator. No other export of any kind.
- Type the props with the SDK type: `import type { CaptionSlotProps } from "@thoth/style-sdk";`.
  The type check runs with `strict`, so every prop use must be well typed.
- The component must be pure in the frame: all motion comes from `useCurrentFrame()`, never from
  timers, state or effects.

## Imports (the only ones allowed)

`@thoth/style-sdk`, `remotion`, `react`, `react/jsx-runtime`. Anything else is refused, also in a
type-only import and in a comment or string that looks like an import.

Prefer the SDK's re-exports: `AbsoluteFill`, `Easing`, `Sequence`, `interpolate`, `spring`,
`useCurrentFrame`, `useVideoConfig`, `COMPOSITION_FONT_FAMILY` (the font the composition loads; use
it for all text), and the constant `TRANSITION_WINDOW_FRAMES` (8). Types: `CaptionSlotProps`,
`HeadingSlotProps`, `EmphasisSlotProps`, `TransitionSlotProps`, `BackgroundSlotProps`.

## Props per slot

- caption: `words: {text, from_frame, duration_in_frames}[]` (frames are relative to the cue; may be
  empty), `text: string` (the whole cue), `cueFrom`, `cueDuration` (frames), `canvas: {width,
  height}`, `lane: "low" | "middle"`. The module is mounted inside a Sequence for the cue, so
  `useCurrentFrame()` is 0 at the cue's start.
- heading: `heading: string`, `body?: string`, `place: string | null` (`"title_top"`,
  `"title_lower"`, or `null` for a plain heading clip), `canvas`.
- emphasis: `box: {x, y, width, height}` in canvas pixels, `kind: "highlight" | "arrow" | "zoom"`,
  `canvas`. The composition currently asks for `highlight` and `arrow`; handle `zoom` too.
- transition: `progress` (0 to 1), `side: "out" | "in"`, `windowFrames` (8), `children`.
- background: `canvas`, `mediaBox: {x, y, width, height}` (where the media sits, canvas pixels).

## Transition resting contract

The transition module stays mounted for the clip's whole length, wrapped around the clip. Outside
its 8-frame window next to a hard cut it gets the neutral progress: `side "out"` with `progress 0`,
or `side "in"` with `progress 1`. At neutral progress it must draw no effect: no scale, no overlay,
no filter, and the same element tree as inside the window (otherwise the clip remounts at the edge
and its media restarts). Compute one `intensity` that is 0 at rest and always render the same tree.

## Gate rules (a refusal names a rule)

- Refused globals: `window`, `document`, `globalThis`, `self`, `fetch`, `XMLHttpRequest`,
  `WebSocket`, `eval`, `Function`, `require`, `process`, storage, `setTimeout`, `setInterval`,
  `Worker`, `Reflect`, `Proxy`, `location`, `Image`, `Audio`, `top`, `parent`, `open`, `frames`,
  `Option`, `CSS`, and similar. The gate does not model scope: even a local variable named `top` or
  `parent` or `self` is refused, so name locals `atTop`, `parentBox` and so on.
- Refused names anywhere (members, keys, string literals): `constructor`, `prototype`, `__proto__`,
  `innerHTML`, `dangerouslySetInnerHTML`, `srcDoc`, `setAttribute`, `createElement`, `ownerDocument`,
  `parentNode`, `composedPath`, and other reflection or DOM-escape names.
- Refused as a member or destructured key on any object: `location`, `window`, `document`, `fetch`
  and the other window names above.
- Refused as any name or string: anything containing `internals` (React's
  `__CLIENT_INTERNALS_...`, Remotion's `Internals`) and `__COMPILER_RUNTIME`. Use only the public
  exports.
- Refused elements as strings: `script`, `iframe`, `frame`, `embed`, `base`, `portal`.
- Computed access `a[k]` is refused unless the key is a bare identifier or a number literal: write
  `items[index]` or `items[0]`, never `obj["name"]` or `obj[key + "x"]`. Use dot access for names.
- No `import()`, no `import.meta`, no `with`, no `export` besides the default.

## Size caps

20,000 bytes per module, 80,000 bytes per package. Keep modules far under that.

## What preview changes

Preview draws modules in an isolated frame that rewrites what a module creates: `ref`, every
`on...` handler (`onClick`...), `dangerouslySetInnerHTML` and `srcDoc` are removed from props, and
elements `link`, `meta`, `script`, `style`, `iframe`, `frame`, `object`, `embed`, `base`, `a`,
`area`, `form`, `portal` are refused (nothing is drawn for them). Remotion's `IFrame` draws nothing.
So: no `<style>` tags (use inline `style` objects), no links, no refs, no handlers, no embedded
pages. There is no DOM access, network or storage in a render either.

The preview also drops these, which the real render can use, so avoid them or the preview will not
match the render:

- function props passed to a tag or a library component (a `volume={(f) => ...}` callback, say);
- render-prop children (a function passed as `children`);
- class components: they draw nothing. Write function components.

## Habits that keep modules passing

- Inline `style` objects only; sizes from `canvas` (for example `canvas.width / 13`), not fixed
  pixels, because the canvas is 9:16 but its size varies.
- Clamp every `interpolate` with `extrapolateLeft: "clamp"` and `extrapolateRight: "clamp"`.
- Give list children a `key`. Keep text inside the safe area: about 6% in from each side.
- If a module throws at run time the composition draws the built-in look for that slot instead.
