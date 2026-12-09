# Critique rubric

Use this to judge a probe render (frames from the style's modules) against what was requested. The
three axes follow ReelCodeBench (see NOTICE.md); the wording is Thoth's own. Judge only what the
frames show. Never claim something you cannot see in a frame, and never judge approval: a person
approves, you only report.

## 1. Completion, per requested change

List every change the request asked for, one line each. For each, say `done`, `partly` or `missing`,
with the frame that shows it and one concrete reason ("caption words pop on the active word: done,
frame 14"; "the arrow never appears in any probe frame: missing"). A change you cannot confirm from
the probe frames is `missing`, not `done`. If the probe lacks a frame that would show it (a
transition at rest, a heading with a body), say so and ask for that frame.

## 2. Kept items that must not change

List what the request wanted left alone: the caption lane position, the heading text, the media's
framing, slots the request did not mention, the resting look of a transition. For each, say
`kept` or `changed`, with the frame. Any `changed` item is a defect even if it looks nicer. Check in
particular that a transition shows no effect at a rest frame and that unfilled slots still draw the
built-in look.

## 3. Overall quality, 1 to 5

- 5: reads clearly, fits the canvas and safe areas, motion is smooth and purposeful, nothing breaks.
- 4: good; one small flaw (a tight margin, a slightly harsh colour).
- 3: usable; a visible flaw (text near an edge, weak contrast, clumsy timing) but the request is met.
- 2: hard to use; clipped or overlapping text, unreadable contrast, motion that distracts.
- 1: broken or off-request; blank output, wrong slot, content missing.
Give the number and the one or two reasons that set it. Check legibility, safe areas, contrast over
bright footage, and whether any text is clipped at the canvas edge.

## Output

Return the three parts in that order, then a verdict: `ready` (all changes done, nothing changed,
quality 4 or 5), or `revise` with the shortest list of edits that would fix the defects, most
important first. Do not list wishes that the request never asked for.
