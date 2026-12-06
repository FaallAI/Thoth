"""Which of the credited account's videos deserve a closer look, in the order to try them.

Everything here uses metadata discovery already returned, so it costs nothing. The window and
ratios come from Scout's `lib/main_gate.ts` (`isPlausibleSource`).
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta

from thoth_control_plane.acquisition.models import DiscoveredVideo
from thoth_control_plane.attribution.credit import normalize
from thoth_control_plane.domain.planner import content_words

MAX_SOURCE_AGE = timedelta(days=14)
MIN_TOPIC_WORD = 3
# Words every credited repost carries; they say nothing about which upload it shows.
GENERIC_TOPIC_WORDS = frozenset(
    {
        "tiktok",
        "instagram",
        "youtube",
        "threads",
        "reels",
        "reel",
        "video",
        "viral",
        "fyp",
        "foryou",
        "foryoupage",
        "trend",
        "trending",
        "sumber",
        "source",
        "credit",
        "via",
        "dok",
        # Social metrics and account words: a milestone upload shares them with any repost
        # quoting a follower count (spec 2026-12-06 overlaid repost, goal 1).
        "followers",
        "follower",
        "pengikut",
        "likes",
        "views",
        "juta",
        "ribu",
        "akun",
        "user",
        "users",
    }
)


def parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)


def plausible(video: DiscoveredVideo, repost_time: datetime | None) -> bool:
    """Published shortly before the repost; an unknown time passes.

    Duration is no filter: a reaction repost runs longer than the original it shows.
    """
    published = parse_time(video.published_at)
    if repost_time is None or published is None:
        return True
    gap = repost_time - published
    return timedelta(0) < gap <= MAX_SOURCE_AGE


def shortlist(
    videos: Iterable[DiscoveredVideo],
    *,
    repost_owner: str,
    curated: frozenset[str],
    repost_time: datetime | None,
    topic: str = "",
    credited_handle: str = "",
) -> tuple[list[DiscoveredVideo], dict[str, int]]:
    """The plausible videos in the order to try them.

    The one closest before the repost stays first (a captionless breaking repost shows it);
    the rest go by how many of the repost's distinctive words their caption shares, then
    plays, then time. Without such words the order is time, then plays. An upload that
    outplays every one ahead of it joins right after the closest and two best on topic, so a
    viral original captioned off topic still reaches the finalists.
    """
    owner = normalize(repost_owner)
    counts: Counter[str] = Counter()
    kept: list[DiscoveredVideo] = []
    for video in videos:
        account = normalize(video.owner_handle)
        if account == owner or account in curated:
            counts["excluded_account"] += 1
        elif not plausible(video, repost_time):
            counts["filtered_window"] += 1
        else:
            kept.append(video)
    kept.sort(key=lambda video: _order(video, repost_time))
    tokens = _topic_words(topic, repost_owner, credited_handle)
    if not tokens or len(kept) <= 1:
        return kept, dict(counts)

    def overlap(video: DiscoveredVideo) -> int:
        return len(tokens & content_words(f"{video.caption} {' '.join(video.hashtags)}"))

    rest = kept[1:]
    on_topic = sorted(
        (video for video in rest if overlap(video) > 0),
        key=lambda video: (
            -overlap(video),
            -video.engagement.get("play", 0),
            _order(video, repost_time)[0],
        ),
    )
    ahead = [kept[0], *on_topic[:2]]
    pool = [*on_topic[2:], *(video for video in rest if overlap(video) == 0)]
    if not pool:
        return ahead, dict(counts)
    viral = max(pool, key=lambda video: (_plays(video), -_order(video, repost_time)[0]))
    if _plays(viral) > max(_plays(video) for video in ahead):
        return [*ahead, viral, *(video for video in pool if video is not viral)], dict(counts)
    return [*ahead, *pool], dict(counts)


def _plays(video: DiscoveredVideo) -> int:
    return video.engagement.get("play", 0)


def _topic_words(topic: str, *handles: str) -> set[str]:
    names = {normalize(handle) for handle in handles} | content_words(" ".join(handles))
    return {
        word
        for word in content_words(topic)
        if len(word) >= MIN_TOPIC_WORD and word not in GENERIC_TOPIC_WORDS and word not in names
    }


def _order(video: DiscoveredVideo, repost_time: datetime | None) -> tuple[float, int]:
    published = parse_time(video.published_at)
    gap = (
        (repost_time - published).total_seconds()
        if repost_time is not None and published is not None
        else math.inf
    )
    return gap, -video.engagement.get("play", 0)
