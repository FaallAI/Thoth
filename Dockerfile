# syntax=docker/dockerfile:1.7

FROM ghcr.io/astral-sh/uv:0.13.13 AS uv-tools
FROM oven/bun:1.4.5 AS bun-tools

FROM python:3.12-slim-bookworm AS runtime

COPY --from=uv-tools /uv /uvx /usr/local/bin/
COPY --from=bun-tools /usr/local/bin/bun /usr/local/bin/bun

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON=/usr/local/bin/python3.12 \
    UV_PYTHON_DOWNLOADS=never \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    THOTH_CONTROL_PLANE_ARTIFACT_ROOT=/var/lib/thoth/artifacts \
    THOTH_FFMPEG=/usr/bin/ffmpeg \
    THOTH_FFPROBE=/usr/bin/ffprobe \
    YTDLP=/opt/thoth/python/.venv/bin/yt-dlp \
    PATH=/opt/thoth/python/.venv/bin:/usr/local/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin

RUN apt-get update \
    && apt-get upgrade --yes \
    && apt-get install --yes --no-install-recommends ca-certificates ffmpeg tini \
        libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 thoth \
    && useradd --uid 10001 --gid 10001 --create-home \
        --home-dir /home/thoth --shell /usr/sbin/nologin thoth \
    && mkdir -p /opt/thoth/bin /opt/thoth/python \
        /var/lib/thoth/artifacts /var/lib/thoth/account-profiles \
        /ms-playwright \
    && chown -R thoth:thoth /opt/thoth /var/lib/thoth /home/thoth /ms-playwright

WORKDIR /opt/thoth

COPY --chown=thoth:thoth python/pyproject.toml python/uv.lock /opt/thoth/python/
RUN cd /opt/thoth/python \
    && uv sync --frozen --no-cache --no-dev --extra acquisition --no-install-project

# Heavy, source-independent layers first: a code change reuses them from the build cache.
# Speech models for Stage 4 reactions, pinned and checksummed; never fetched at run time.
COPY --chown=thoth:thoth docker/fetch_speech_models.py /opt/thoth/bin/fetch_speech_models.py
RUN /opt/thoth/python/.venv/bin/python /opt/thoth/bin/fetch_speech_models.py \
        --whisper large-v3-turbo --out /opt/thoth/models \
    && chown -R thoth:thoth /opt/thoth/models

# Camoufox (spec 2026-10-13, 3.4): Firefox's system libraries, then the pinned browser in
# thoth's cache; `fetch` also installs fpgen's fingerprint model into the venv, so the chown
# below covers both. Without `set`, `fetch` takes whatever the stable channel holds that day.
# The image carries exactly ONE Chromium, patchright's: the stealthy sessions launch
# through patchright, which pins its own revision,
# and `scrapling install` would add playwright's as a second copy (the 2026-10-23 refresh
# shipped patchright without its browser and every card visit failed as headless_blocked).
# The tld snapshot keeps the one other thing `scrapling install` used to bake in.
# `camoufox set`/`fetch` list releases through the GitHub API: anonymously a shared CI runner
# hits its rate limit (PR #135, 2026-11-24), and both commands still exit 0. CI passes its
# token as a build secret, which Camoufox reads from GITHUB_TOKEN; it never lands in a layer,
# and a local build without the secret runs anonymously as before.
RUN --mount=type=secret,id=github_token,required=false \
    export GITHUB_TOKEN="$(cat /run/secrets/github_token 2>/dev/null || true)" \
    && /opt/thoth/python/.venv/bin/patchright install --with-deps chromium \
    && /opt/thoth/python/.venv/bin/python -m playwright install-deps firefox \
    && /opt/thoth/python/.venv/bin/python -c "from tld.utils import update_tld_names; update_tld_names(fail_silently=True)" \
    && HOME=/home/thoth /opt/thoth/python/.venv/bin/python -m camoufox set official/stable/156.0.1-beta.36 \
    && HOME=/home/thoth /opt/thoth/python/.venv/bin/python -m camoufox fetch \
    && chown -R thoth:thoth /home/thoth /ms-playwright /opt/thoth/python/.venv

COPY --chown=thoth:thoth python/src/ /opt/thoth/python/src/
COPY --chown=thoth:thoth python/migrations/ /opt/thoth/python/migrations/
# Bundled SFX and their catalog, loaded into a workspace by `thoth-control assets import`.
COPY --chown=thoth:thoth assets/sfx/ /opt/thoth/assets/sfx/
COPY --chown=thoth:thoth assets/asset_catalog.json /opt/thoth/assets/asset_catalog.json
RUN cd /opt/thoth/python \
    && uv sync --frozen --no-cache --no-dev --extra acquisition

# The apt layer at the top comes from the registry cache, so Debian fixes released later never
# reached the image (Trivy, 2026-12-07: libtiff). ADD checksums each release file's content:
# when Debian publishes, this small layer reruns and the 5 GB layers above stay cached.
ADD https://deb.debian.org/debian/dists/bookworm/InRelease /usr/local/share/thoth-apt/bookworm
ADD https://deb.debian.org/debian-security/dists/bookworm-security/InRelease /usr/local/share/thoth-apt/bookworm-security
RUN apt-get update \
    && apt-get upgrade --yes \
    && rm -rf /var/lib/apt/lists/*

RUN /opt/thoth/python/.venv/bin/python -c \
        "import scrapling, thoth_control_plane, cv2, rapidocr, openai, faster_whisper, sherpa_onnx, camoufox" \
    && /opt/thoth/python/.venv/bin/python -c \
        "import sys; assert sys.version_info[:2] == (3, 12), sys.version" \
    && /opt/thoth/python/.venv/bin/python -c \
        "import thoth_control_plane as m; assert m.__file__.startswith('/opt/thoth/python/src/'), m.__file__" \
    && bun --version

EXPOSE 8000

USER thoth

# The browser must start, not only exist: a missing system library fails here, not in a lease.
RUN /opt/thoth/python/.venv/bin/python -c \
        "from camoufox.sync_api import Camoufox; c = Camoufox(headless=True); b = c.__enter__(); b.new_page().goto('about:blank'); c.__exit__(None, None, None)"

RUN test -w /var/lib/thoth/artifacts \
    && test -w /var/lib/thoth/account-profiles \
    && test -f /usr/share/zoneinfo/Asia/Jakarta \
    && test -x /opt/thoth/python/.venv/bin/python \
    && test -x /usr/bin/ffmpeg \
    && test -x /usr/bin/ffprobe \
    && test -r /opt/thoth/models/whisper-large-v3-turbo/model.bin \
    && test -r /opt/thoth/models/diarization/segmentation.onnx \
    && test -r /opt/thoth/models/diarization/embedding.onnx \
    && test -r /opt/thoth/models/faces/yunet.onnx \
    && test -r /opt/thoth/models/faces/arcface.onnx \
    && test -d /home/thoth/.cache/camoufox \
    && test -x "$YTDLP" \
    && test "$("$YTDLP" --version | sed -E 's/(^|\.)0+([0-9])/\1\2/g')" = "$(/opt/thoth/python/.venv/bin/python -c 'import importlib.metadata as m; print(m.version("yt-dlp"))' | sed -E 's/(^|\.)0+([0-9])/\1\2/g')" \
    && /usr/bin/ffmpeg -version >/dev/null 2>&1 \
    && /usr/bin/ffprobe -version >/dev/null 2>&1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/opt/thoth/python/.venv/bin/python", "-m", "thoth_control_plane.worker"]
