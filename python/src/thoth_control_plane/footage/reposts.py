"""Originals before reposts (footage library spec 2026-11-15, 4.5): the account a repost
credits, whether an account belongs to a card person, and the credit a clip carries."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

from thoth_control_plane.attribution.credit import (
    caption_credits,
    frame_credits,
    normalize,
    text_handles,
)
from thoth_control_plane.footage.context import ContextCard, card_names

YOUTUBE_WORD = re.compile(r"youtube|\byt\b", re.IGNORECASE)
MIN_ACCOUNT_NAME = 6


@dataclass(frozen=True)
class CreditRef:
    """A credited source: `account` is an @handle as written (no "@", dots kept, so it can be
    listed) or a normalised name; `display` is what a search can use; `platform` is the one the
    caption names, if any."""

    account: str
    display: str
    platform: str | None


def credited_source(text: str) -> CreditRef | None:
    """The source a caption credits (spec 2026-11-27, 4.1): a caption convention, then a named
    credit, then the first usable @handle."""
    credits = caption_credits(text)
    if credits:
        return CreditRef(*credits[0])
    handles = text_handles(text)
    if not handles:
        return None
    handle = handles[0].lstrip("@").rstrip(".")
    return CreditRef(handle, handle, "youtube" if YOUTUBE_WORD.search(text) else None)


def frame_credited_source(frames: Sequence[Sequence[str]]) -> CreditRef | None:
    """The source burned into a repost's frames (spec 2026-11-27 ocr video credit, 3.2): each
    frame's lines, and a prefix box joined to its neighbour in the same frame; the first YouTube
    credit across frames, else the first credit. A bare @handle is the uploader's watermark."""
    first: CreditRef | None = None
    for lines in frames:
        for named in frame_credits(lines):
            ref = CreditRef(*named)
            if ref.platform == "youtube":
                return ref
            first = first or ref
    return first


def credited_account(text: str) -> str | None:
    """The account a caption credits, or None (see `credited_source`)."""
    ref = credited_source(text)
    return ref.account if ref is not None else None


def is_own_account(owner_handle: str, card: ContextCard) -> bool:
    """An account listed for a card person, or one carrying a card name (6+ characters)."""
    owner = normalize(owner_handle)
    if not owner:
        return False
    listed = {normalize(account) for person in card.people for account in person.accounts}
    if owner in listed:
        return True
    names = (name.replace(" ", "") for name in card_names(card))
    return any(len(name) >= MIN_ACCOUNT_NAME and name in owner for name in names)


def credit_label(platform: str | None, handle: str | None) -> str | None:
    if not handle or not handle.strip().lstrip("@"):
        return None
    bare = handle.strip().lstrip("@")
    return f"YouTube/{bare}" if platform == "youtube" else f"@{bare}"
