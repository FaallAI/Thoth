-- Accounts page full management (spec 2026-11-30): the last proxy test, so the dashboard can show
-- a failing proxy and rotation can skip the accounts behind it, and when a cooldown began.
-- Rollback: images before 0038 never read these columns, so they may stay; they never write
-- 'proxy_failed', so the widened outcome check stays valid for them too.

ALTER TABLE source_proxies ADD COLUMN last_check_at TIMESTAMPTZ;
ALTER TABLE source_proxies ADD COLUMN last_check_result TEXT;
ALTER TABLE source_proxies ADD COLUMN last_check_source TEXT;
ALTER TABLE source_accounts ADD COLUMN cooldown_started_at TIMESTAMPTZ;

-- A refused proxy is recorded as the account's last outcome without touching its health.
ALTER TABLE source_accounts DROP CONSTRAINT source_accounts_last_outcome_check,
    ADD CONSTRAINT source_accounts_last_outcome_check CHECK (last_outcome IN (
        'success', 'blocked', 'challenge', 'rate_limited', 'login_wall', 'undecryptable',
        'proxy_failed'
    ));
