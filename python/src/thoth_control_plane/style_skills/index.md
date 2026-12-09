# Thoth style skill library

You write Remotion slot modules (one TSX file per slot) for a Thoth style. These files are your only
reference. Read the SDK guide first, then the file for each slot you fill, then the rubric before you
critique a probe.

- `style-sdk-guide.md`: read first, always. The props every slot receives, the import allow-list,
  the size caps, what the gate refuses, what preview strips, and the transition resting contract.
- `slot-caption.md`: read when the style draws spoken words (a cue of timed words on the lane).
- `slot-heading.md`: read when the style draws a title or a heading card (top, lower or unplaced).
- `slot-emphasis.md`: read when the style marks a region of a clip (a highlight box or an arrow).
- `slot-transition.md`: read when the style animates a hard cut. It has the strictest contract.
- `slot-background.md`: read when the style draws behind the media (blur fill, gradient, pattern).
- `critique-rubric.md`: read before you judge a probe render against the request.
- `NOTICE.md`: provenance of this library. You never need it to write a module.

Rules that hold for every slot: a module is one file with one default-exported function component,
imports only from the allow-list, exports nothing else, and stays under 20,000 bytes. Fill only the
slots the request needs; an empty slot keeps the built-in look.
