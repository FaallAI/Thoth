import pytest

from thoth_control_plane.application.style_skills import (
    SKILL_FILES,
    StyleSkillNotFound,
    read_skill_file,
    skill_index,
)


@pytest.mark.parametrize("name", sorted(SKILL_FILES))
def test_every_skill_file_reads_and_stays_small(name):
    text = read_skill_file(name)
    assert text.strip()
    assert len(text) <= 8_000


def test_index_names_every_file():
    index = skill_index()
    assert all(name in index for name in SKILL_FILES if name != "index.md")


@pytest.mark.parametrize("name", ["../config.py", "index", "", "..", "a/b.md", "a\b.md", "x.md"])
def test_unknown_names_are_refused(name):
    with pytest.raises(StyleSkillNotFound):
        read_skill_file(name)
