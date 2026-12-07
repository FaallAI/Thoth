"""Credits read from text: caption conventions, handles, and which handles may be a credit.

Pure functions over strings. A handle is returned without its "@", in the case it was written,
and comes only from the text it was found in. Ported from Scout's `trace_source.ts`
(`detectCameraCredit`, `detectTiktokCredit`) and `lib/source_credit.ts` (reply mentions).
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from itertools import pairwise

from thoth_control_plane.attribution.models import Platform
from thoth_control_plane.domain.planner import STOP_WORDS

AT_HANDLE = re.compile(r"(?<![\w@])@([A-Za-z0-9._]{2,30})")
# OCR often reads a burned-in credit as "@ name"; frames tolerate one space after "@".
FRAME_AT_HANDLE = re.compile(r"(?<![\w@])@\s?([A-Za-z0-9._]{2,30})")
PLAIN_HANDLE = re.compile(r"[A-Za-z0-9._]{2,30}")
BARE_TOKEN = re.compile(r"[a-z0-9][a-z0-9._]{1,28}[a-z0-9]")
DOMAIN_SUFFIX = re.compile(r"\.(com|net|org|id|co|tv|me|io|app)$")
CAMERA_CREDIT = re.compile(
    r"(?:📸|📷|🎥|🎬|🎞️|📹)\s*(?:cr\.?|credit|by)?\s*[:-]?\s*@([A-Za-z0-9._]{2,30})",
    re.IGNORECASE,
)
TIKTOK_CREDIT = re.compile(r"\btt\s*[/:]\s*@?([A-Za-z0-9._]{2,30})", re.IGNORECASE)
REPLY_PREFIX = re.compile(r"(?:reply(?:ing)?\s+to|membalas|balasan\s+untuk)\s*$", re.IGNORECASE)
TOKEN_EDGES = "♪•|:,;()[]\"'"
PLACEHOLDERS = frozenset(
    {
        "akun",
        "akunnya",
        "namaakun",
        "pengguna",
        "penggunanya",
        "user",
        "username",
        "unknown",
        "tidakdiketahui",
        "na",
        "none",
        "null",
        "nil",
        "anonim",
        "anonymous",
        "contoh",
        "example",
    }
)
MAX_OPTIONS = 20

# Platform words as written, and as OCR misreads them in burned-in credits ("Sumber:TaTok/x").
OCR_PLATFORM_ALIASES: dict[str, Platform] = {
    "tiktok": "tiktok",
    "tt": "tiktok",
    "tatok": "tiktok",
    "taktok": "tiktok",
    "titok": "tiktok",
    "tikok": "tiktok",
    "toktok": "tiktok",
    "youtube": "youtube",
    "yt": "youtube",
    "yuotube": "youtube",
    "instagram": "instagram",
    "ig": "instagram",
    "instagrm": "instagram",
    "instgram": "instagram",
    "x": "x",
    "twitter": "x",
    "threads": "threads",
}
_PLATFORM = "|".join(sorted(OCR_PLATFORM_ALIASES, key=len, reverse=True))
# "Sumber YT : Ernest Prakasa", "sc: KompasTV", "cr: @denny.sumargo", "yt: DPR RI",
# "YouTube/curhatbang", "via YouTube/CURHAT BANG", "via @kompastv", "Dok. YouTube/FFI". A bare
# "via" is prose ("Merbabu via Tekhelan", "via WA") and a bare "Dok." can be personal ("Dok.
# Pribadi"), so each counts only before "@" or a platform word.
NAMED_CREDIT = re.compile(
    rf"(?:\b(?:sumber|source|kredit|credit|cr|sc|dok\.?)\s*(?:(?P<plat>{_PLATFORM})\s*)?:"
    rf"|\b(?P<yt>youtube|yt)\s*[/:]"
    rf"|\bvia\s*:|\b(?:via|dok\.)\s+(?=@|(?:{_PLATFORM})\b))"
    r"\s*(?P<label>[^|\n#]{2,60})",
    re.IGNORECASE,
)
PLATFORM_WORD = re.compile(rf"^({_PLATFORM})\b\s*/?\s*", re.IGNORECASE)
URL_START = ("http://", "https://", "www.")
# A box holding only a credit prefix ("Sumber", "Dok.", "YouTube/"): OCR often reads the label
# it introduces as the next box. A lone "via" is a subtitle word, never a prefix.
CREDIT_PREFIX = re.compile(
    rf"^(?:(?:sumber|source|kredit|credit|cr|sc|dok\.?)(?:\s*(?:{_PLATFORM}))?"
    r"|youtube|yt)\s*[:/]?$",
    re.IGNORECASE,
)
# A frame credit's label is a short name; a longer one, or one with a function word ("di",
# "ada", "dia"), is a spoken subtitle line.
MAX_FRAME_LABEL_WORDS = 5
WORD = re.compile(r"[a-z0-9]+")
# Corner labels on news frames that name no account ("Dok. Istimewa", "Sumber: Internet").
FRAME_PLACEHOLDERS = PLACEHOLDERS | frozenset(
    {
        "istimewa",
        "pribadi",
        "dokumentasi",
        "arsip",
        "net",
        "internet",
        "repro",
        "dokpribadi",
        "dokistimewa",
    }
)
# A named credit: (account, display, platform). `account` is an @handle as written (no "@",
# dots kept) or a normalised name; `display` is what a search can use.
NamedCredit = tuple[str, str, Platform | None]


def normalize(handle: str) -> str:
    """The comparison key: no "@", lowercase, no dots, underscores, dashes, or spaces."""
    return re.sub(r"[\s._-]", "", handle.lstrip("@").lower())


def normalize_platform_word(word: str) -> Platform | None:
    """The platform a word names, tolerating OCR misreads ("TaTok" is TikTok); else None."""
    return OCR_PLATFORM_ALIASES.get(word.strip().lower())


def text_rule_credit(text: str) -> tuple[str, Platform] | None:
    """A caption convention naming both the account and the platform; camera beats `tt/`."""
    rules: tuple[tuple[re.Pattern[str], Platform], ...] = (
        (CAMERA_CREDIT, "instagram"),
        (TIKTOK_CREDIT, "tiktok"),
    )
    for pattern, platform in rules:
        match = pattern.search(text)
        if match and normalize(match.group(1)) not in PLACEHOLDERS:
            return match.group(1).rstrip("."), platform
    return None


def text_handles(text: str) -> list[str]:
    """`@handles` in a caption, skipping a reply target and placeholders."""
    found = [
        match.group(1).rstrip(".")
        for match in AT_HANDLE.finditer(text)
        if not REPLY_PREFIX.search(text[: match.start()])
    ]
    return _usable(found)


def frame_handles(lines: Iterable[str]) -> list[str]:
    """Handles burned into frames: `@handles`, and bare watermark usernames."""
    found: list[str] = []
    for line in lines:
        found += [match.group(1).rstrip(".") for match in FRAME_AT_HANDLE.finditer(line)]
        for token in line.split():
            bare = token.strip(TOKEN_EDGES)
            if _bare_handle(bare):
                found.append(bare)
    found += [handle for handle, _ in frame_explicit_credits(lines)]
    return _usable(found)


def caption_credits(text: str) -> list[NamedCredit]:
    """A caption convention, then every named credit in the caption; never a bare @handle."""
    found: list[NamedCredit] = []
    rule = text_rule_credit(text)
    if rule is not None:
        handle = rule[0].lstrip("@").rstrip(".")
        found.append((handle, handle, rule[1]))
    for match in NAMED_CREDIT.finditer(text):
        named = _named(match)
        if named is not None:
            found.append(named)
    return found


def frame_credits(lines: Iterable[str]) -> list[NamedCredit]:
    """Credit boxes in one frame's lines, a prefix box joined to its neighbour; no placeholder."""
    texts = [line.strip() for line in lines]
    candidates = list(texts)
    for prefix, label in pairwise(texts):
        if CREDIT_PREFIX.match(prefix):
            joint = " " if prefix.endswith((":", "/")) else ": "
            candidates.append(f"{prefix}{joint}{label}")
    found: list[NamedCredit] = []
    for text in candidates:
        named = _frame_credit(text)
        if named is not None and normalize(named[0]) not in FRAME_PLACEHOLDERS:
            found.append(named)
    return found


def frame_explicit_credits(lines: Iterable[str]) -> list[tuple[str, Platform | None]]:
    """Handle-shaped named credits burned into frames ("Sumber:TikTok/dubbers17"), once each."""
    seen: set[str] = set()
    found: list[tuple[str, Platform | None]] = []
    for _, display, platform in frame_credits(lines):
        handle = display.lstrip("@").rstrip(".")
        key = normalize(handle)
        if PLAIN_HANDLE.fullmatch(handle) and key not in seen:
            seen.add(key)
            found.append((handle, platform))
    return found


def has_third_party_credit(caption: str, lines: Iterable[str], owner: str) -> bool:
    """Whether the caption or a frame credits an account other than the posting one. Only a
    handle counts: a channel name ("Sumber: Kompas TV") is often the clip a creator reacts to."""
    owner_key = normalize(owner)
    handles = [display for _, display, _ in caption_credits(caption)]
    handles += [handle for handle, _ in frame_explicit_credits(lines)]
    return any(
        PLAIN_HANDLE.fullmatch(handle.lstrip("@").rstrip("."))
        and normalize(handle) not in FRAME_PLACEHOLDERS
        and _distance(normalize(handle), owner_key) > 2
        for handle in handles
    )


def _frame_credit(text: str) -> NamedCredit | None:
    """A credit box: it starts with the credit, "via" only before an @handle, and its label is
    a short name, not a subtitle line ("kata dia via YouTube kemarin")."""
    rule = text_rule_credit(text)
    if rule is not None:
        handle = rule[0].lstrip("@").rstrip(".")
        return handle, handle, rule[1]
    match = NAMED_CREDIT.match(text)
    if match is None:
        return None
    if text[:3].lower() == "via" and not match.group("label").lstrip().startswith("@"):
        return None
    named = _named(match)
    if named is None:
        return None
    words = WORD.findall(named[1].lower())
    if len(words) > MAX_FRAME_LABEL_WORDS or any(word in STOP_WORDS for word in words):
        return None
    return named


def _named(match: re.Match[str]) -> NamedCredit | None:
    label = match.group("label").strip()
    if label.lower().startswith(URL_START):
        return None
    word = match.group("plat") or match.group("yt")
    platform = normalize_platform_word(word) if word else None
    leading = PLATFORM_WORD.match(label)
    if leading is not None:
        platform = platform or normalize_platform_word(leading.group(1))
        label = label[leading.end() :].strip()
    handle = AT_HANDLE.match(label)
    if handle is not None:
        account = display = handle.group(1).rstrip(".")
    else:
        display = label
        account = normalize(label)
    key = normalize(account)
    if not key or key in PLACEHOLDERS:
        return None
    return account, display, platform


def vision_handles(names: Iterable[str]) -> list[str]:
    """Account names the vision model read off the image, with or without "@"."""
    cleaned = [name.strip().lstrip("@").strip().rstrip(".") for name in names]
    return _usable(name for name in cleaned if PLAIN_HANDLE.fullmatch(name))


def near_variants(handle: str, options: Sequence[str], max_distance: int = 2) -> list[str]:
    """Other handles from the evidence that differ by a misread or two (OCR drops a letter)."""
    key = normalize(handle)
    return [
        option
        for option in _usable(options)
        if normalize(option) != key and _distance(normalize(option), key) <= max_distance
    ]


def _distance(a: str, b: str) -> int:
    """Levenshtein distance; handles are at most 30 characters."""
    previous = list(range(len(b) + 1))
    for i, left in enumerate(a, start=1):
        current = [i]
        for j, right in enumerate(b, start=1):
            current.append(
                min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (left != right))
            )
        previous = current
    return previous[-1]


def credit_options(
    caption_handles: Sequence[str], found_in_frames: Sequence[str], owner: str
) -> list[str]:
    """Every distinct handle that could be the source credit; never the reposting account.

    A near variant of the owner is the owner's own watermark misread by OCR.
    """
    owner_key = normalize(owner)
    usable = _usable([*caption_handles, *found_in_frames])
    return [handle for handle in usable if _distance(normalize(handle), owner_key) > 2][
        :MAX_OPTIONS
    ]


def _bare_handle(token: str) -> bool:
    """A watermark username: lowercase, a letter, and a digit, dot, or underscore; not a domain."""
    return (
        BARE_TOKEN.fullmatch(token) is not None
        and re.search(r"[a-z]", token) is not None
        and re.search(r"[0-9._]", token) is not None
        and DOMAIN_SUFFIX.search(token) is None
    )


def _usable(handles: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    usable: list[str] = []
    for handle in handles:
        key = normalize(handle)
        if len(key) < 2 or key in PLACEHOLDERS or key in seen:
            continue
        seen.add(key)
        usable.append(handle)
    return usable
