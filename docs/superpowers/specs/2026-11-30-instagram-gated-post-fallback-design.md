# Instagram gated posts: signed-in fallback

Status: approved by the operator on 2026-11-30 (short design). Branch: `feat/instagram-gated-fallback`,
implemented after PR #150 (Accounts page) is tried and merged, then rebased onto `master`.

## Intent

Run `wf_4f7fd49fe98d28fc4ab57a8e` failed with `request_incomplete` on
`https://www.instagram.com/p/DgW1GdvAacg/`. Probes on 2026-11-30 showed why:

- **Signed out**, Instagram answers 200 with the post withheld. The page's `xig_polaris_media`
  node for the post's `code` carries `if_not_gated_logged_out: null` and
  `gating_ruling {gating_type: 3, title: "Age-restricted content"}`. The adapter only knows the
  root `require_login` flag, so it reports `request_incomplete`, and the `fallback` mode never
  tries an account (it leases only after `blocked` or `login_wall`).
- **Signed in** with a live session, the same GET answers 200 with the post in
  `xdt_api__v1__media__shortcode__web_info.items[]` (`XDTMediaDict`), the same item shape the
  parser already reads from `if_not_gated_logged_out` (user, caption, carousel_media with image
  and video versions, taken_at, like_count, comment_count). No comment edges come with it.
- **A dead session** (operator-1's before the re-login) answers `302 -> /` with a new
  `sessionid` cookie; following it loops until curl stops at 30 redirects (`TooManyRedirects`,
  curl error 47), which today reads as `request_blocked` and would cool a healthy account down
  instead of asking for a re-login.

The operator wants withheld posts fetched with an account, without spending accounts on every
post and without punishing an account for content it cannot see either.

## Goals

1. A signed-out page that withholds the post is its own reason, `content_gated`, not
   `request_incomplete`.
2. In `fallback` mode, `content_gated` leases an account and retries, as `blocked` and
   `login_wall` already do.
3. The parser reads the signed-in node (`xdt_api__v1__media__shortcode__web_info.items[]`) for
   the post's `code`, besides the signed-out one.
4. A post still gated while signed in fails with `content_gated` and leaves the account's health
   alone (no `expired`, no cooldown). Example: an account Instagram does not know to be adult.
5. On Instagram, a redirect loop is a dead session: `login_wall`, so a signed-in run marks the
   account `expired` (re-login needed), not `blocked`.

## Non-goals

- Comments of gated posts (the signed-in page carries none).
- The remote-browser login in the dashboard (its own spec, next).
- Other platforms' gates, discovery, and the `anonymous` / `always` modes (unchanged).

## Approaches

- **Chosen: a `content_gated` reason that the fallback acts on.** Accounts are spent only on
  posts Instagram withholds.
- Rejected: switch Instagram to `always`. It spends an account on every post.
- Rejected: treat every `request_incomplete` as a login wall. Empty or broken pages would spend
  accounts too.

## Design

- `AcquisitionReason.CONTENT_GATED = "content_gated"`; `failure_code` passes it through. Add it to
  the `AcquisitionFailure.code` literal and `SOURCE_EVENT_REASONS`. Not retryable (a plain retry
  sees the same gate; the account retry happens inside the runner).
- `adapters/instagram.py`:
  - `content_gated(roots, code) -> bool`: some `xig_polaris_media` node with that `code` has
    `if_not_gated_logged_out` null and a `gating_ruling` dict.
  - `find_instagram_media` also accepts a node in `xdt_api__v1__media__shortcode__web_info.items`
    whose `code` matches and whose `user` is a dict. The signed-out node keeps priority when both
    exist; the comment connection logic is unchanged (none for the signed-in node).
- `InstagramAcquirer._content`: after `login_required`, when `parse_post` finds nothing and
  `content_gated(roots, code)` holds, the reason is `CONTENT_GATED`, with a
  `source.content_gated` progress step (en: "The post is hidden from signed-out visitors";
  id: "Postingan disembunyikan dari pengunjung yang belum masuk").
- `InstagramRequestFetcher._response`: a redirect-loop error (curl error 47 / `TooManyRedirects`)
  raises `LOGIN_WALL`, with the `source.login_wall` step. Only on Instagram.
- `accounts/runner.py`: `fallback` also leases when the signed-out failure code is
  `content_gated`. `account_outcome` stays as is, so a signed-in `content_gated` returns None
  (health untouched), and the result reports the signed-in failure.

## Testing

Offline only, test-first. Fixtures come from the 2026-11-30 probes: the signed-out gated node
(`xig_polaris_media` with `gating_ruling`) and the signed-in `XDTMediaDict` item, trimmed to the
fields the parser reads plus the shape around them. Live acceptance at the end: rerun the
trigger URL on stage1 after the branch deploy (operator gate).

## Left to the builder

Exact fixture trimming, helper names, and where the redirect-loop check sits inside the fetcher.
