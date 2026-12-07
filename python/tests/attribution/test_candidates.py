"""Free metadata filters: the plausibility window, excluded accounts, and the order to try."""

from __future__ import annotations

from datetime import UTC, datetime

from thoth_control_plane.acquisition.models import DiscoveredVideo
from thoth_control_plane.attribution.candidates import shortlist

REPOST_TIME = datetime(2026, 8, 24, 7, 26, 32, tzinfo=UTC)
SOURCE = "vincentius.christ76"


def _video(
    n: int,
    published: str | None,
    duration: float | None = 124.0,
    plays: int = 0,
    owner: str = SOURCE,
    caption: str = "",
    hashtags: list[str] | None = None,
) -> DiscoveredVideo:
    post_id = str(7677137235434687000 + n)
    return DiscoveredVideo(
        post_id=post_id,
        owner_handle=owner,
        canonical_url=f"https://www.tiktok.com/@{owner}/video/{post_id}",
        published_at=published,
        duration_seconds=duration,
        engagement={"play": plays},
        caption=caption,
        hashtags=hashtags or [],
    )


def _kept(videos: list[DiscoveredVideo]) -> tuple[list[int], dict[str, int]]:
    kept, counts = shortlist(
        videos,
        repost_owner="detikjatim",
        curated=frozenset({"curatedaggregator"}),
        repost_time=REPOST_TIME,
    )
    return [int(video.post_id) - 7677137235434687000 for video in kept], counts


def test_the_window_keeps_only_plausible_sources() -> None:
    kept, counts = _kept(
        [
            _video(1, "2026-08-24T10:00:00Z"),  # after the repost
            _video(2, "2026-08-23T08:13:31Z"),  # 23 hours before: plausible
            _video(3, "2026-08-08T00:00:00Z"),  # more than 14 days before
            _video(4, None, duration=None),  # unknown values pass
        ]
    )

    assert kept == [2, 4]
    assert counts == {"filtered_window": 2}


def test_a_source_shorter_than_its_repost_is_kept() -> None:
    # A reaction repost shows a 20 s original inside a 90 s video.
    kept, _ = _kept([_video(1, "2026-08-23T08:13:31Z", duration=20.0)])

    assert kept == [1]


def test_closest_before_the_repost_comes_first_then_most_played() -> None:
    kept, _ = _kept(
        [
            _video(1, "2026-08-20T00:00:00Z", plays=9),
            _video(2, "2026-08-23T00:00:00Z", plays=1),
            _video(3, None, plays=100),
            _video(4, None, plays=500),
        ]
    )

    assert kept == [2, 1, 4, 3]


def test_the_reposting_and_curated_accounts_are_excluded() -> None:
    kept, counts = _kept(
        [
            _video(1, "2026-08-23T00:00:00Z", owner="detik_jatim"),
            _video(2, "2026-08-23T00:00:00Z", owner="curated.aggregator"),
            _video(3, "2026-08-23T00:00:00Z"),
        ]
    )

    assert kept == [3]
    assert counts == {"excluded_account": 2}


def test_topic_matching_candidates_rank_after_the_closest_upload_by_overlap_and_plays() -> None:
    videos = [
        _video(1, "2026-08-23T22:00:00Z", plays=500, caption="hair tutorial"),
        _video(2, "2026-08-22T10:00:00Z", plays=2000, caption="makeup tutorial"),
        _video(3, "2026-08-18T10:00:00Z", plays=10_000, caption="wearing vs styling"),
        _video(
            4,
            "2026-08-15T10:00:00Z",
            plays=90_000,
            caption="akun ig ke report wearing vs styling",
            hashtags=["tiktok", SOURCE],
        ),
        _video(5, "2026-08-21T10:00:00Z", plays=50_000, caption="daily vlog tiktok viral"),
    ]
    kept, _ = shortlist(
        videos,
        repost_owner="trendingbuzz.id",
        curated=frozenset(),
        repost_time=REPOST_TIME,
        topic=f"Dudut curhat akun kena report | wearing vs.. | Sumber:TikTok/{SOURCE}",
        credited_handle=SOURCE,
    )

    assert [int(v.post_id) - 7677137235434687000 for v in kept] == [1, 4, 3, 2, 5]


def test_the_closest_video_stays_first_ahead_of_older_topic_matches() -> None:
    videos = [
        _video(1, "2026-08-24T06:50:00Z", plays=100, caption=""),
        _video(2, "2026-08-14T10:00:00Z", plays=80_000, caption="banjir besar di jatim"),
    ]
    kept, _ = shortlist(
        videos,
        repost_owner="detikjatim",
        curated=frozenset(),
        repost_time=REPOST_TIME,
        topic="Banjir besar di Jatim",
        credited_handle=SOURCE,
    )

    assert [int(v.post_id) - 7677137235434687000 for v in kept] == [1, 2]


def test_a_top_played_upload_joins_the_first_four_when_social_metrics_fill_the_caption() -> None:
    videos = [
        _video(1, "2026-08-23T22:00:00Z", plays=500, caption="schedule super packed"),
        _video(2, "2026-08-22T08:00:00Z", plays=12_000_000, caption="thank you for 1m followers"),
        _video(3, "2026-08-20T08:00:00Z", plays=45_800_000, caption="lets go 1m followers"),
        _video(4, "2026-08-18T08:00:00Z", plays=96_400_000, caption="which one is your fav #ootd"),
        _video(5, "2026-08-16T08:00:00Z", plays=46_100_000, caption="akun ig aku ke report"),
    ]
    kept, _ = shortlist(
        videos,
        repost_owner="trendingbuzz.id",
        curated=frozenset(),
        repost_time=REPOST_TIME,
        topic="Baru 3 minggu ngumpulin 1,7 juta followers tapi curhat videonya kena report",
        credited_handle=SOURCE,
    )

    first_four = [int(v.post_id) - 7677137235434687000 for v in kept[:4]]
    assert first_four[:3] == [1, 5, 4]  # closest, real topic ("report"), then 96.4M top viral


def test_a_viral_slot_needs_strictly_more_plays_than_the_uploads_ahead() -> None:
    videos = [
        _video(1, "2026-08-23T22:00:00Z", plays=900, caption="schedule super packed"),
        _video(2, "2026-08-22T08:00:00Z", plays=900, caption="soal report"),
        _video(3, "2026-08-21T08:00:00Z", plays=900, caption="outfit hari ini"),
        _video(4, "2026-08-18T08:00:00Z", plays=900, caption="outfit kemarin"),
    ]
    kept, _ = shortlist(
        videos,
        repost_owner="trendingbuzz.id",
        curated=frozenset(),
        repost_time=REPOST_TIME,
        topic="curhat videonya kena report",
        credited_handle=SOURCE,
    )

    assert [int(v.post_id) - 7677137235434687000 for v in kept] == [1, 2, 3, 4]
