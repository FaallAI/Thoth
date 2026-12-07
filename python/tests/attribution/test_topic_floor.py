"""The topic check's embedding floor against real labels (operator, 2026-12-01).

The operator's 2026-10-15 footage labels carry the fp32 embedder's real scores of a post's text
against 47 candidate captions. The floor only spares the paid judge plainly unrelated texts, so
no candidate the operator called relevant may fall below it.
"""

from __future__ import annotations

import json
from pathlib import Path

from thoth_control_plane.attribution.service import DEFAULT_TUNING

LABELS = json.loads(
    (Path(__file__).parent.parent / "fixtures/footage/calibration_2026-10-15.json").read_text(
        encoding="utf-8"
    )
)


def test_the_topic_floor_never_rejects_a_relevant_candidate() -> None:
    scores = [
        (candidate["label"], candidate["score"])
        for story in LABELS
        for candidate in story["candidates"]
    ]
    relevant = [score for label, score in scores if label == "relevant"]
    irrelevant = [score for label, score in scores if label == "irrelevant"]
    assert (len(relevant), len(irrelevant)) == (23, 24)
    # Lowest relevant 0.272: a margin of 0.07 above the floor.
    assert min(relevant) - DEFAULT_TUNING.topic_floor > 0.05
    # The texts overlap far above the floor (irrelevant up to 0.54, relevant median 0.51), so
    # the embedding alone cannot decide: the judge does.
    assert max(irrelevant) > sorted(relevant)[len(relevant) // 2]
