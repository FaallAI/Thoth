"""Find a candidate's footage inside repost frames: ORB features and a RANSAC homography.

A repost may cut, zoom, overlay, or shrink the original into a panel of a reaction video, so a
whole-frame hash misses it. Feature matching does not care where or how large the footage sits:
a candidate frame that a repost frame contains yields many geometrically consistent matches
(spike on real reposts, 2026-10-10: true pairs 124 to 418 inliers, unrelated pairs at most 12).

ORB keeps the strongest corners of the whole frame, and a crowd or stage lights hold most of
them: at 600 features a repost zoomed into its subject shared none with the original
(2026-10-11, 0 to 8 inliers). At 3000 the same pair holds 18 of 20 frames at up to 313; the
cost is about 9 ms per frame pair instead of 0.7.
"""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from typing import Any

from thoth_control_plane.attribution.adapters.frames import ToolMissing
from thoth_control_plane.attribution.matching import TextBox
from thoth_control_plane.attribution.ports import Frame

FEATURES = 3000
RATIO = 0.75  # Lowe's ratio test
RANSAC_PIXELS = 5.0
MIN_MATCHES = 8
# A repost's pasted text holds most corners (2026-12-06: 97% on DgZcJZFgVBP slide 1); masking
# each OCR box, padded by this share of the frame, leaves them to the footage.
MASK_PAD = 0.03


class OrbMatcher:
    def __init__(self, step: int = 2) -> None:
        # Every `step`-th frame is compared: adjacent seconds look alike, and ORB costs CPU.
        self._step = step

    async def prepare(self, frames: Sequence[Frame]) -> list[Any]:
        return await asyncio.to_thread(self._prepare, list(frames[:: self._step]))

    async def prepare_masked(
        self,
        frames: Sequence[Frame],
        boxes: Sequence[Sequence[TextBox]] | None = None,
        *,
        step: int = 1,
    ) -> list[Any]:
        """Like `prepare`, at its own step, with each frame's text boxes left out of ORB."""
        chosen = list(frames[::step])
        chosen_boxes = list(boxes[::step]) if boxes is not None else None
        return await asyncio.to_thread(self._prepare, chosen, chosen_boxes)

    async def compare(self, repost: list[Any], candidate: list[Any]) -> list[int]:
        return await asyncio.to_thread(self._compare, repost, candidate)

    async def matrix(self, a: list[Any], b: list[Any]) -> list[list[int]]:
        """Inliers for every pair, a row per frame of `a` (footage copies, spec 2026-11-15
        9.9: a copy's best matches line up in time)."""
        return await asyncio.to_thread(self._matrix, a, b)

    def _matrix(self, a: list[Any], b: list[Any]) -> list[list[int]]:
        cv2 = _cv2()
        matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
        return [[_inliers(cv2, matcher, frame, other) for other in b] for frame in a]

    def _prepare(
        self, frames: list[Frame], boxes: list[Sequence[TextBox]] | None = None
    ) -> list[Any]:
        cv2 = _cv2()
        import numpy as np

        orb = cv2.ORB_create(nfeatures=FEATURES)
        prepared = []
        for index, frame in enumerate(frames):
            image = cv2.imdecode(np.frombuffer(frame.jpeg, np.uint8), cv2.IMREAD_GRAYSCALE)
            if image is None:
                continue
            mask = None
            if boxes is not None and index < len(boxes) and boxes[index]:
                height, width = image.shape
                mask = np.full(image.shape, 255, dtype=np.uint8)
                for box in boxes[index]:
                    x1 = max(0, int((box.left - MASK_PAD) * width))
                    x2 = min(width, int((box.right + MASK_PAD) * width))
                    y1 = max(0, int((box.top - MASK_PAD) * height))
                    y2 = min(height, int((box.bottom + MASK_PAD) * height))
                    mask[y1:y2, x1:x2] = 0
            keypoints, descriptors = orb.detectAndCompute(image, mask)
            if descriptors is None or len(keypoints) < MIN_MATCHES:
                continue  # a flat frame (a fade, a black card) has nothing to match
            points = np.float32([keypoint.pt for keypoint in keypoints])
            prepared.append((points, descriptors))
        return prepared

    def _compare(self, repost: list[Any], candidate: list[Any]) -> list[int]:
        cv2 = _cv2()

        if not repost or not candidate:
            return []
        matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
        # ponytail: every repost frame against every candidate frame, a few thousand pairs at
        # 1 frame per 2 s; index candidates by a coarse hash if clips grow long.
        return [
            max(_inliers(cv2, matcher, frame, other) for other in candidate) for frame in repost
        ]


def _inliers(cv2: Any, matcher: Any, a: Any, b: Any) -> int:
    (points_a, descriptors_a), (points_b, descriptors_b) = a, b
    pairs = matcher.knnMatch(descriptors_a, descriptors_b, k=2)
    good = [m for m, n in (p for p in pairs if len(p) == 2) if m.distance < RATIO * n.distance]
    if len(good) < MIN_MATCHES:
        return 0
    source = points_a[[m.queryIdx for m in good]].reshape(-1, 1, 2)
    target = points_b[[m.trainIdx for m in good]].reshape(-1, 1, 2)
    _, mask = cv2.findHomography(source, target, cv2.RANSAC, RANSAC_PIXELS)
    return int(mask.sum()) if mask is not None else 0


def _cv2() -> Any:
    """OpenCV, or the explicit error a missing required tool is (operator, 2026-10-11)."""
    try:
        import cv2
    except ImportError:
        raise ToolMissing("opencv_missing") from None
    return cv2
