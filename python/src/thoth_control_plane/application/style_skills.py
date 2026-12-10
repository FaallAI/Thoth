"""The bundled style skill library: the style harness's only reference for slot modules."""

from functools import cache
from importlib.resources import files

SKILL_FILES = frozenset(
    {
        "index.md",
        "style-sdk-guide.md",
        "slot-caption.md",
        "slot-heading.md",
        "slot-emphasis.md",
        "slot-transition.md",
        "slot-background.md",
        "critique-rubric.md",
        "NOTICE.md",
    }
)


class StyleSkillNotFound(LookupError):
    """The name is not one of SKILL_FILES."""


@cache
def _read(name: str) -> str:
    return files("thoth_control_plane.style_skills").joinpath(name).read_text(encoding="utf-8")


def read_skill_file(name: str) -> str:
    if name not in SKILL_FILES:
        raise StyleSkillNotFound(name)
    return _read(name)


def skill_index() -> str:
    return read_skill_file("index.md")
