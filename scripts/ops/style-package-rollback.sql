-- Style harness rollback (feat/style-harness-foundation): run this BEFORE restoring any image
-- older than the style harness. Those images validate every stored template with a strict
-- StyleTemplate that refuses the `slots`, `rules` and `authored_by` keys, so one such row
-- breaks style listing, narration and prompt proposals for its whole workspace, archived or not.
--
-- Run from WSL against the editor database, in one transaction, stopping on the first error:
--
--     docker compose -f compose.stage1.local.yml exec -T editor-postgresql \
--         psql -U thoth_editor -d thoth_editor -v ON_ERROR_STOP=1 --single-transaction \
--         < scripts/ops/style-package-rollback.sql
--
-- It first copies every affected row into two backup tables, then strips the three keys from
-- style template bodies and from published gallery style_template payloads. A second run fails
-- on the existing backup tables and changes nothing; rename them first to run it again.
--
-- Slot code is lost to the old image: it survives only in the backup tables. After rolling
-- forward again, re-import it per revision, for example:
--
--     UPDATE style_templates t SET body = b.body FROM style_templates_package_backup b
--      WHERE (t.workspace_id, t.template_id, t.revision)
--          = (b.workspace_id, b.template_id, b.revision);
--     UPDATE gallery_items g SET payload = b.payload FROM gallery_items_package_backup b
--      WHERE (g.gallery_id, g.version) = (b.gallery_id, b.version);

BEGIN;

CREATE TABLE style_templates_package_backup AS
    SELECT * FROM style_templates
     WHERE body ?| array['slots', 'rules', 'authored_by'];

CREATE TABLE gallery_items_package_backup AS
    SELECT * FROM gallery_items
     WHERE kind = 'style_template' AND payload ?| array['slots', 'rules', 'authored_by'];

UPDATE style_templates
   SET body = body - 'slots' - 'rules' - 'authored_by'
 WHERE body ?| array['slots', 'rules', 'authored_by'];

UPDATE gallery_items
   SET payload = payload - 'slots' - 'rules' - 'authored_by'
 WHERE kind = 'style_template' AND payload ?| array['slots', 'rules', 'authored_by'];

COMMIT;
