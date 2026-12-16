// Serve the built branch and read-only synthetic responses for the visual test.
import { resolve, sep } from 'node:path';
import { studioResponse } from './studio-fixtures';

const dist = resolve(process.env.THOTH_OFFLINE_DIST ?? resolve(import.meta.dir, '../../dashboard/dist'));
const updated = '2026-12-10T09:00:00Z';
const project = { project_id: 'demo', name: 'Field newsroom', created_at: updated, updated_at: updated };
const items = ['A morning at the harbor', 'The overnight rail service', 'Inside the city archive'].map((title, i) => ({
  title, workflow_id: 'run-' + i, project_id: 'demo', status: ['succeeded', 'awaiting_approval', 'failed'][i],
  source: { display_url: 'https://example.com/story/' + i, platform: 'youtube' },
  stages: [], created_at: updated, updated_at: '2026-12-10T09:06:48Z', artifact_count: 1,
}));
// One run per state of the run page. Times are relative to the server's start, so waits still count down.
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
const plan = (...states: [string, string?, number?, number?][]) => states.map(([id, status = 'queued', from, to], i) => ({
  id: ['source', 'approval', 'attribution', 'footage', 'assembly'][i], label: id, status,
  started_at: from === undefined ? null : ago(from), finished_at: to === undefined ? null : ago(to),
}));
const listStages = [plan(['', 'completed'], ['', 'completed'], ['', 'completed'], ['', 'completed'], ['', 'completed']), plan(['', 'completed'], ['', 'waiting', 600], [''], [''], ['']), plan(['', 'completed'], ['', 'completed'], ['', 'completed'], ['', 'failed'], [''])];
const step = (seq: number, code: string, over = {}) => ({ seq, stage: code.split('.')[0], attempt: 1, at: ago(400 - seq * 12), kind: 'info', code, ...over });
const face = (hue: number) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="hsl(${hue} 30% 35%)"/></svg>`);
const card = (text: string) => new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="420"><rect width="600" height="420" fill="#fff"/><text x="30" y="60" font-family="sans-serif" font-size="28" fill="#111">Synthetic ${text}</text></svg>`, { headers: { 'content-type': 'image/svg+xml' } });
const source = [
  step(1, 'source.read_link'), step(2, 'source.fetch_post', { params: { platform: 'youtube' } }), step(3, 'source.download_media'),
  step(4, 'source.capture_post_card'), step(5, 'source.capture_comment_cards', { kind: 'progress', n: 8, total: 8 }), step(6, 'source.save_report', { kind: 'done' }),
];
const review = { approval_id: 'ap', kind: 'publish', prompt: 'Review', allowed_decisions: ['approve', 'reject'] };
const states: Record<string, { run: object; steps: object[] }> = {
  running: {
    run: { title: 'Residents rebuild the river crossing after the flood', status: 'running', estimate_seconds_remaining: 150, has_post_card: true,
      stages: plan(['', 'completed', 400, 256], ['', 'completed', 256, 200], ['', 'completed', 200, 150], ['', 'running', 150], ['']) },
    steps: [...source, step(7, 'attribution.compare_frames', { kind: 'progress', n: 24, total: 24 }), step(8, 'attribution.verdict', { kind: 'done', params: { verdict: 'original' } }),
      step(9, 'footage.plan_queries', { params: { count: 4 } }), step(10, 'footage.search_platforms', { params: { platform: 'tiktok' } }),
      step(11, 'source.login_wall', { kind: 'warning' }), step(12, 'footage.screen_clips', { kind: 'progress', n: 6, total: 12 })],
  },
  waiting: {
    run: { title: 'Night market vendors move to the new pier', status: 'running', has_post_card: true, stages: plan(['', 'running', 90], [''], [''], [''], ['']) },
    steps: [step(1, 'source.read_link'), step(2, 'source.page_gap', { kind: 'wait', wait_until: new Date(Date.now() + 3600_000).toISOString() })],
  },
  review: {
    run: { title: 'The overnight rail service returns to the valley', status: 'awaiting_approval', has_post_card: true, approval: review,
      stages: plan(['', 'completed', 400, 256], ['', 'waiting', 256], [''], [''], ['']) },
    steps: source,
  },
  nocard: {
    run: { title: 'A choir sings on the ferry', status: 'awaiting_approval', has_post_card: false, approval: review,
      stages: plan(['', 'completed', 400, 256], ['', 'waiting', 256], [''], [''], ['']) },
    steps: source,
  },
  subject: {
    run: { title: 'Two mayors open one bridge', status: 'awaiting_approval', has_post_card: true,
      approval: { ...review, kind: 'choose_subject', choices: [20, 140, 260].map((hue, i) => ({ choice_id: 'g' + i, image: face(hue), seconds: 30 - i * 5 })) },
      stages: plan(['', 'completed', 400, 256], ['', 'completed', 256, 200], ['', 'completed', 200, 150], ['', 'waiting', 150], ['']) },
    steps: source,
  },
  failed: {
    run: { title: 'Inside the city archive', status: 'failed', has_post_card: true,
      stages: plan(['', 'completed', 400, 256], ['', 'completed', 256, 200], ['', 'completed', 200, 150], ['', 'failed', 150, 60], ['', 'skipped']).map((stage) => stage.status === 'skipped' ? { ...stage, skip_reason: 'run_failed' } : stage) },
    steps: [...source, step(7, 'footage.search_platforms', { kind: 'error', params: { platform: 'instagram' } })],
  },
  finished: {
    run: { title: 'A morning at the harbor', status: 'succeeded', has_post_card: true, content: 'full',
      stages: plan(['', 'completed', 400, 256], ['', 'completed', 256, 200], ['', 'completed', 200, 150], ['', 'completed', 150, 60], ['', 'completed', 60, 10]) },
    steps: source,
  },
  bare: {
    run: { title: 'A finished run whose cards were not captured', status: 'succeeded', has_post_card: false, content: 'bare',
      stages: plan(['', 'completed', 400, 256], ['', 'completed', 256, 200], ['', 'completed', 200, 150], ['', 'skipped'], ['', 'completed', 60, 10]) },
    steps: source,
  },
  expired: {
    run: { title: 'An old run whose details expired', status: 'succeeded', history_expired: true, has_post_card: false, stages: plan(['', 'completed', 400, 256]) },
    steps: [],
  },
  long: {
    run: { title: 'a'.repeat(200), status: 'running', has_post_card: false, stages: plan(['', 'running', 30], [''], [''], [''], ['']) },
    steps: [],
  },
};
const media = (name: string, media_type = 'image/svg+xml') => ({ location: name, media_type });
const contentSets: Record<string, object> = {
  full: {
    attribution_verdict: 'original', style_a: true,
    main: { title: 'A morning at the harbor', owner_handle: 'newsroom', platform: 'youtube', kind: 'card', post_card: media('post'), profile_card: media('profile') },
    comments: [
      { author: 'morning_rail_reader_with_a_long_handle', text: 'A long comment with an unbroken identifier that must fit: ' + 'a'.repeat(50), likes: 2345, card: media('comment-1') },
      { author: 'reader', text: 'The second ferry leaves at nine.', likes: 12 },
    ],
    footage: [1, 2, 3].map((n) => ({ platform: 'tiktok', owner_handle: 'clip' + n, video: media('clip' + n, 'video/mp4') })),
    figures: [{ name: 'Harbor Authority', type: 'organization', role: 'Operates the crossing' }, { name: 'Sam Reed', type: 'person', role: 'Ferry pilot' }],
  },
  bare: { attribution_verdict: 'unresolved', style_a: true, main: { owner_handle: 'newsroom', platform: 'youtube', kind: 'card' }, comments: [], footage: [], figures: [] },
};
const document = {
  schema_version: 1, project_id: 'demo', document_id: 'harbor', label: 'Harbor dispatch', revision: 2,
  canvas: { width: 1080, height: 1920, fps: 30, duration_in_frames: 150 },
  template: { template_id: 'vertical_text_story', version: 1 },
  tracks: [{ track_id: 'titles', kind: 'visual', clip_ids: ['heading'] }],
  scenes: [{ scene_id: 'intro', role: 'title', start_frame: 0, duration_in_frames: 150, clip_ids: ['heading'] }],
  clips: [{ clip_id: 'heading', scene_id: 'intro', track_id: 'titles', kind: 'text', heading: 'Harbor dispatch',
    body: 'The first crossing', start_frame: 0, duration_in_frames: 150, ownership: 'ai_managed', style_slot: 'title' }],
};

/**
 * Every other page. The page asks for a state in its own address (`/usage?state=empty`) and the
 * server reads it from the Referer: `empty`, `error`, `long`, or everything filled in.
 */
const long = 'a'.repeat(200);
const inboxRun = (id: string, title: string | null, platform: string, seconds: number) => ({
  workflow_id: id, project_id: 'demo', title, platform, status: 'awaiting_approval', display_url: 'https://example.com/story/' + id, updated_at: ago(seconds) });
const inbox = (name?: string) => ({
  approvals: [inboxRun('state-review', name ?? 'The overnight rail service returns to the valley', 'youtube', 600), inboxRun('state-subject', 'Two mayors open one bridge', 'tiktok', 5400)],
  failures: [{ ...inboxRun('state-failed', 'Inside the city archive', 'instagram', 9000), status: 'failed', failure_code: 'footage_failed' }, { ...inboxRun('run-2', null, 'x', 90000), status: 'failed' }],
  accounts: [
    { account_id: 'a2', label: name ?? 'newsdesk.two', platform: 'instagram', status: 'cooldown', cooldown_until: new Date(Date.now() + 7200_000).toISOString() },
    { account_id: 'a4', label: 'archive.reader', platform: 'x', status: 'expired' },
  ],
});
const documents = ['draft', 'in_review', 'approved', 'rendering', 'rendered'].map((state, i) => ({
  document_id: i ? 'doc-' + i : 'harbor', project_id: 'demo', label: ['Harbor dispatch', 'The overnight rail service, told by the people who wait for it', 'City archive', 'Night market', 'River crossing'][i],
  state, render_percent: state === 'rendering' ? 42 : null, revision: i + 2, imported: i > 0, updated_at: ago(i * 86000 + 600),
  source_platform: ['youtube', 'tiktok', 'instagram', 'x', null][i], source_owner_handle: i < 3 ? 'newsroom' : null, source_workflow_id: i % 2 ? 'state-finished' : null, source_has_post_card: i % 2 === 1,
}));
const asset = (asset_id: string, name: string, kind: string, media_type: string, over = {}) => ({
  asset_id, name, kind, media_type, labels: {}, checksum: '0', workspace_id: 'demo', byte_size: 1024, has_audio: false, created_at: updated, updated_at: updated, ...over });
const assets = [
  asset('photo', 'Ferry departure', 'image', 'image/png', { width: 1200, height: 800, labels: { tags: ['harbor', 'morning'] } }),
  asset('whoosh', 'Soft whoosh', 'sfx', 'audio/wav', { duration_seconds: 1.4, has_audio: true }),
  asset('bed', 'Slow piano bed for evening stories', 'backsound', 'audio/mpeg', { duration_seconds: 96.2, has_audio: true, labels: { tags: ['calm'] } }),
  asset('clip', 'Waves against the pier', 'clip', 'video/mp4', { duration_seconds: 8, width: 1080, height: 1920 }),
];
const usage = {
  workspace_id: 'demo', month: updated.slice(0, 7), workflows: 34, videos: 11, rendered_seconds: 1260, stored_bytes: 4_820_000_000, leases: {},
  days: Array.from({ length: 10 }, (_, i) => ({ day: `2026-12-${String(i + 1).padStart(2, '0')}`, workflows: [3, 5, 0, 2, 7, 4, 1, 6, 4, 2][i], videos: [1, 2, 0, 1, 2, 1, 0, 2, 1, 1][i] })),
  quotas: [
    { platform: 'tiktok', used_today: 34, daily_leases: 40, remaining_today: 6 }, { platform: 'instagram', used_today: 30, daily_leases: 30, remaining_today: 0 },
    { platform: 'x', used_today: 4, daily_leases: 60, remaining_today: 56 }, { platform: 'youtube', used_today: 12, daily_leases: null, remaining_today: null },
  ],
};
const plans = [['starter', 'Starter', 99000, 30, 10], ['studio', 'Studio', 249000, 120, 40], ['newsroom', 'Newsroom', 749000, 500, 160]].map(([plan_id, name, price_idr, workflows_per_period, videos_per_period]) => ({ plan_id, name, price_idr, workflows_per_period, videos_per_period, period_days: 30, active: true }));
const billing = {
  workspace_id: 'demo', unlimited: false, checkout_available: true, plan: plans[1], plans, period_start: updated, period_end: '2027-01-09T09:00:00Z',
  workflows_used: 34, workflows_allowed: 120, videos_used: 39, videos_allowed: 40,
  invoices: [
    { invoice_id: 'i2', plan_id: 'studio', amount_idr: 249000, status: 'pending', created_at: updated, paid_at: null, invoice_url: 'https://example.com/pay/i2' },
    { invoice_id: 'i1', plan_id: 'studio', amount_idr: 249000, status: 'paid', created_at: '2026-11-10T09:00:00Z', paid_at: '2026-11-10T09:05:00Z', invoice_url: null },
  ],
};
const tokens = [['Laptop', 'write', updated], ['Nightly export script', 'read', null], ['Deploy check', 'admin', '2026-12-01T08:00:00Z']].map(([name, scope, last_used_at], i) => ({
  token_id: 't' + i, name, scope, last_used_at, prefix: 'thoth_' + ['a1b2', 'c3d4', 'e5f6'][i], owner_kind: 'user', created_at: updated, expires_at: '2027-03-10T09:00:00Z' }));
const account = (id: string, platform: string, label: string, over = {}) => ({
  id, platform, label, status: 'healthy', cookie_names: ['sessionid', 'csrftoken'], cookies_earliest_expiry: '2027-02-10T09:00:00Z', cooldown_started_at: null, cooldown_until: null, created_at: updated, updated_at: updated,
  failure_count: 1, success_count: 48, fingerprint_set: true, last_outcome: 'success', last_used_at: ago(900), locale: 'en-US', timezone: 'Asia/Jakarta', proxy_display: '203.0.113.10:10001', proxy_id: 'p1', proxy_failing: false, uses_today: 6, ...over });
const accounts = [
  account('a1', 'instagram', 'newsdesk.one'),
  account('a2', 'instagram', 'newsdesk.two', { status: 'cooldown', cooldown_started_at: ago(3600), cooldown_until: new Date(Date.now() + 7200_000).toISOString(), last_outcome: 'challenge', failure_count: 3, proxy_id: 'p2', proxy_display: '203.0.113.11:10002', uses_today: 12 }),
  account('a3', 'tiktok', 'field.reader', { proxy_id: 'p3', proxy_display: '203.0.113.12:10003', proxy_failing: true, last_outcome: 'proxy_failed' }),
  account('a4', 'x', 'archive.reader', { status: 'expired', last_outcome: 'login_wall', proxy_id: null, proxy_display: null, cookies_earliest_expiry: updated }),
  account('a5', 'x', 'archive.second', { status: 'disabled', last_used_at: null, last_outcome: null, uses_today: 0, proxy_id: null, proxy_display: null }),
];
const overview = (list: ReturnType<typeof account>[]) => ({ available: true, platforms: ['tiktok', 'instagram', 'x', 'youtube', 'threads'].map((platform) => {
  const own = list.filter((item) => item.platform === platform);
  const count = (status: string) => own.filter((item) => item.status === status).length;
  return { platform, accounts: own, mode: own.length ? 'fallback' : 'anonymous', engine: platform === 'tiktok' ? 'camoufox' : 'patchright', daily_budget: 40, min_spacing_seconds: 90, operator_reserve_percent: 10,
    counts: { healthy: count('healthy'), cooldown: count('cooldown'), expired: count('expired'), disabled: count('disabled') } };
}) });
const proxies = [['p1', 'a1', 'ok'], ['p2', 'a2', 'ok'], ['p3', 'a3', 'timeout'], ['p4', null, null]].map(([id, account_id, last_check_result], i) => {
  const owner = accounts.find((item) => item.id === account_id);
  return { id, scheme: 'http', display: `203.0.113.${10 + i}:${10001 + i}`, account_id, account_label: owner?.label ?? null, account_platform: owner?.platform ?? null,
    last_check_result, last_check_at: last_check_result ? ago(1800) : null, last_check_source: last_check_result ? 'test' : null };
});
const style = (template_id: string, name: string, origin: string, caption: string, over = {}) => ({
  template_id, name, origin, revision: 1, editable: origin !== 'built_in', description: 'Short sentences over full-frame footage, with the source card held for the first beat.', rules: '', slots: {},
  beats: Object.fromEntries(['hook', 'main', 'evidence', 'reactions', 'footage', 'outro'].map((beat) => [beat, { use: true, background: 'blur_fill', dim: .2 }])),
  captions: { style: caption, words_per_caption: 3 }, cuts: { max_shot_seconds: 4, min_shot_seconds: 1, planned: true }, narration: { starter: 'Open with the finding.', delivery: { stability: .48, guide: '' } }, ...over });
const styles = [
  style('style_a', 'Explainer A', 'built_in', 'boxed'), style('style_b', 'Kinetic news', 'built_in', 'kinetic'),
  style('mine', 'Harbor desk', 'custom', 'word_highlight', { slots: {
    caption: { source: 'export default 1', sha256: '0123456789abcdef', status: 'draft', gate_errors: [], probe: null },
    heading: { source: 'export default 2', sha256: 'fedcba9876543210', status: 'failed', gate_errors: ['The heading slot reads the clock.'], probe: null },
  } }),
  style('shared', 'Evening bulletin', 'gallery', 'boxed', { creator_credit: 'Field newsroom' }),
];
const draft = style('draft', 'Night harbor bulletin', 'prompt', 'kinetic', { description: 'Low, even and unhurried.', cuts: { max_shot_seconds: 2.5, min_shot_seconds: 1, planned: true },
  beats: { ...styles[0]!.beats, hook: { use: true, background: 'none', dim: .4 }, outro: { use: false, background: 'none', dim: 0 } },
  narration: { starter: 'Open with what happened, then who it affects.', delivery: { stability: .6, guide: 'Low and even.' } } });
const skill = (skill_id: string, name: string, over = {}) => ({ skill_id, slug: skill_id, name, description: 'Keeps the first sentence under twelve words.', instructions: 'Keep it short.', enabled: true, origin: 'custom', revision: 1, targets: ['narration_script', 'planner'], created_at: updated, updated_at: updated, ...over });
const skills = [skill('short-hook', 'Short hook'), skill('numbers', 'Say numbers the way people say them', { enabled: false, targets: ['narration_script'], creator_credit: 'Field newsroom' })];
const gallery = [
  { gallery_id: 'g1', kind: 'style_template', name: 'Evening bulletin', description: 'Calm cuts and a boxed caption.', creator_credit: 'Field newsroom', payload: styles[3], published_at: updated, slug: 'evening', version: 1 },
  { gallery_id: 'g3', kind: 'style_template', name: 'Night ferry', description: 'One word at a time, over a darker picture.', creator_credit: 'Coast desk', payload: style('ferry', 'Night ferry', 'custom', 'kinetic'), published_at: updated, slug: 'ferry', version: 1 },
  { gallery_id: 'g2', kind: 'skill', name: 'Short hook', description: 'Keeps the first sentence under twelve words.', creator_credit: 'Field newsroom', payload: { targets: ['narration_script', 'planner'] }, published_at: updated, slug: 'hook', version: 2 },
];
const requests = [{ request_id: 'r1', kind: 'style_template', status: 'pending', source_workspace_id: 'demo', source_item_id: 'mine', source_revision: 1, proposed_credit: 'Field newsroom', note: 'Other desks asked for it.', requested_by: 'admin', created_at: updated }];
const candidates = [{ kind: 'style_template', item_id: 'mine', name: 'Harbor desk', description: '', revision: 1, source_workspace_id: 'demo' }];
const preset = { revision: 3, preset: { language: 'id', target_seconds: 45, words_per_second: 3, voice_provider: 'elevenlabs', voice_id: 'voice-demo', voice_model: 'eleven_multilingual_v2', duck_volume: .12, leak_volume: .45, lead_in_seconds: 1.6, max_sfx_cues: 3 } };
const promptStages = [['narrative_plan', 'Narrative plan'], ['visual_plan', 'Visual plan'], ['caption_copy', 'Caption and copy'], ['narration_script', 'Narration script']].map(([stage_id, label]) => ({ stage_id, label, status: 'draft_only' }));
const promptTemplate = (template_id: string, body: string) => ({ project_id: 'demo', template_id, revision: 2, stage_id: 'narrative_plan', language: 'en', body });
const templates = [promptTemplate('ptpl_harbor', 'Open with the finding. Say who, where and when in one sentence, then name the source.'), promptTemplate('ptpl_short', 'Keep every sentence under twelve words.')];
const bindings = { project_id: 'demo', stage_id: 'narrative_plan', template_id: 'ptpl_harbor', template_revision: 2, project_override: 'Use the names of the ferries.', revision: 1 };
const resolved = { stage_id: 'narrative_plan', sections: [], visible_text: 'Template\n' + templates[0].body + '\n\nProject override\nUse the names of the ferries.' };
const proposal = { proposal_id: 'p1', project_id: 'demo', stage_id: 'narrative_plan', kind: 'improve', status: 'succeeded', target_layers: ['template'], provider_id: 'demo', model_id: 'writer', translated_template_body: null, translated_project_override: null, failure_code: null,
  source: { template_id: 'ptpl_harbor', template_revision: 2, binding_revision: 1, template_language: 'en', template_body: templates[0].body, project_override: null }, created_at: updated, started_at: updated, finished_at: updated,
  changes: [{ change_id: 'c1', layer: 'template', before_text: 'Open with the finding.', after_text: 'Open with what changed today.', start_line: 1, end_line: 1 }] };
const lab = '/api/v1/projects/demo/prompt-lab/';
/** The read-only answers, by path: [filled, empty, with a 200-character name]. */
const pages: Record<string, [unknown, unknown, unknown?]> = {
  '/api/v1/projects/demo/narration-preset': [preset, preset],
  '/api/v1/prompt-stages': [promptStages, []],
  [lab + 'templates']: [templates, [], [promptTemplate('ptpl_' + long.slice(0, 80), long), ...templates]],
  '/api/v1/prompt-providers': [[{ provider_id: 'demo', label: 'Demo provider', enabled: true, models: [{ model_id: 'writer', label: 'Writer', capabilities: ['improve', 'translate'], max_input_chars: 12000 }] }], []],
  [lab + 'proposals']: [{ proposals: [proposal], next_cursor: null }, { proposals: [], next_cursor: null }],
  ...Object.fromEntries(promptStages.flatMap(({ stage_id }) => [
    [lab + 'bindings/' + stage_id, [bindings, null]], [lab + 'resolved/' + stage_id, [resolved, resolved]],
    [lab + 'preferences/' + stage_id, [null, null]], [lab + 'locks/' + stage_id, [[], []]],
  ])),
  '/api/v1/inbox': [inbox(), { approvals: [], failures: [], accounts: [] }, inbox(long)],
  '/api/v1/projects/demo/edit-documents': [{ items: documents, next_cursor: null }, { items: [], next_cursor: null }, { items: [{ ...documents[0], label: long }, ...documents.slice(1)], next_cursor: 'more' }],
  '/api/v1/library': [assets, [], [{ ...assets[0], name: long, labels: { tags: [long] } }, ...assets.slice(1)]],
  '/api/v1/usage': [usage, { ...usage, workflows: 0, videos: 0, rendered_seconds: 0, stored_bytes: 0, days: [], quotas: usage.quotas.map((quota) => ({ ...quota, used_today: 0, remaining_today: quota.daily_leases })) }],
  '/api/v1/billing': [billing, { ...billing, plan: null, checkout_available: false, invoices: [], period_end: null, videos_allowed: null }],
  '/api/v1/me/tokens': [tokens, [], [{ ...tokens[0], name: long.slice(0, 100) }, ...tokens.slice(1)]],
  '/api/v1/source-accounts': [overview(accounts), overview([]), overview([{ ...accounts[0], label: long.slice(0, 80) }, ...accounts.slice(1)])],
  '/api/v1/source-proxies': [proxies, []],
  '/api/v1/styles': [styles, [], [{ ...styles[2], name: long.slice(0, 120) }, ...styles]],
  '/api/v1/skills': [skills, [], [{ ...skills[0], name: long.slice(0, 120) }, ...skills]],
  '/api/v1/gallery': [gallery, []],
  '/api/v1/gallery/publish-requests': [requests, []],
  '/api/v1/admin/gallery/candidates': [candidates, []],
};

Bun.serve({
  hostname: '127.0.0.1', port: Number(process.env.THOTH_OFFLINE_PORT ?? 5187),
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const from = new URL(request.headers.get('referer') ?? url.href);
    const state = from.searchParams.get('state');
    const studio = studioResponse(request.method, path, state);
    if (studio) return studio;
    // A made-up draft; `slow` never answers, `error` refuses.
    if (request.method === 'POST' && path === '/api/v1/styles/generate') {
      if (state === 'slow') return new Promise<Response>(() => {});
      return state === 'error' ? Response.json({ detail: { code: 'style_generate_unavailable' } }, { status: 503 }) : Response.json({ template: draft, summary: draft });
    }
    if (request.method !== 'GET') return new Response(null, { status: 405 });
    const styleId = path.match(/^\/api\/v1\/styles\/(\w+)$/)?.[1];
    if (styleId && styleId !== 'harness') return Response.json(styles.find((item) => item.template_id === styleId) ?? null);
    if (path === '/auth/me' && state === 'unreachable') return new Response(null, { status: 503 });
    if (path === '/auth/me') return Response.json({ user_id: 'editor', display_name: 'Field editor', email: 'editor@example.com', platform_admin: true, scopes: ['read', 'write', 'admin'], workspace_id: 'demo',
      workspace: { name: 'Field newsroom' }, locale: request.headers.get('accept-language')?.startsWith('id') ? 'id' : 'en' });
    if (path === '/api/v1/projects') return Response.json({ items: [project] });
    if (path === '/auth/providers') return Response.json({ providers: state === 'empty' ? [] : state === 'one' ? ['password'] : ['password', 'google'] });
    if (pages[path]) {
      // The inbox also feeds the bell on every page; only its own page fails with it.
      if (state === 'error' && (path !== '/api/v1/inbox' || from.pathname === '/inbox')) return new Response(null, { status: 503 });
      const [full, empty, named] = pages[path];
      return Response.json(state === 'empty' ? empty : state === 'long' ? named ?? full : full);
    }
    if (path === '/api/v1/workflows/metrics' && state === 'empty') return Response.json({ runs_this_week: 0, median_run_seconds: null, success_rate: null, content_sets: 0 });
    if (path === '/api/v1/workflows/metrics') return Response.json({ runs_this_week: 12, median_run_seconds: 240, success_rate: .92, content_sets: 9 });
    const [, id = '', rest] = path.match(/^\/api\/v1\/workflows\/state-([a-z]+)(?:\/(.*))?$/) ?? [];
    if (states[id]) {
      const { content, ...run } = states[id].run as { content?: string };
      if (rest === 'steps') return Response.json({ steps: states[id].steps.filter((item) => (item as { seq: number }).seq > Number(url.searchParams.get('after') ?? 0)) });
      if (rest?.startsWith('cards/') || rest?.startsWith('media/')) return rest.includes('clip') ? new Response(null, { status: 404 }) : card(rest.split('/').at(-1)!);
      if (rest === 'artifacts/content') return Response.json(contentSets[content ?? 'bare']);
      if (rest === 'artifacts/report') return Response.json({ post: { owner_handle: 'newsroom' }, media: [{}, {}], comments: [{ card: {} }, {}, { card: {} }] });
      if (rest === undefined) return Response.json({
        workflow_id: 'state-' + id, project_id: 'demo', owner_handle: 'newsroom', history_expired: false, created_at: ago(400), updated_at: ago(10),
        source: { display_url: 'https://example.com/story/' + id, platform: 'youtube' }, ...run,
        artifacts: [{ artifact_id: 'report', kind: 'source_report', label: 'Source report' }, ...(content ? [{ artifact_id: 'content', kind: 'content_set', label: 'Content set' }] : [])],
      });
    }
    if (path === '/api/v1/workflows/run-0') return Response.json({
      ...items[0], artifacts: [{ artifact_id: 'content', kind: 'content_set', label: 'Content set' }],
    });
    if (path === '/api/v1/workflows/run-0/artifacts/content') return Response.json({
      attribution_verdict: 'none', main: { title: 'Harbor dispatch', owner_handle: 'newsroom', platform: 'youtube', kind: 'card' },
      comments: [{ author: 'morning_rail_reader_with_a_long_handle', text: 'A long comment with an unbroken identifier that must fit: ' + 'a'.repeat(50), likes: 2345 }],
      footage: [], figures: [],
    });
    if (path === '/api/v1/workflows/run-2') return Response.json({
      ...items[2], title: null, artifacts: [],
      source: { display_url: 'https://example.com/archives/very-long-run-identifier-for-the-failed-clip', platform: 'youtube' },
    });
    if (path === '/api/v1/workflows/run-1') return Response.json({
      ...items[1],
      artifacts: [],
      stages: [
        { id: 'source', label: 'Fetch the source', status: 'completed', started_at: updated, finished_at: updated },
        { id: 'approval', label: 'Review', status: 'waiting', waiting_since: updated },
      ],
    });
    if (/^\/api\/v1\/workflows\/run-[02]\/steps$/.test(path)) return Response.json({ steps: [] });
    if (path === '/api/v1/workflows/run-1/steps') return Response.json({ steps: [
      { seq: 1, stage: 'source', at: updated, attempt: 1, kind: 'info', code: 'source.started' },
    ] });
    if (path === '/api/v1/style-presets') return Response.json([{ preset_id: 'news', label: 'News vertical', description: '' }]);
    if (path.endsWith('/workflows') && path.startsWith('/api/')) {
      const statuses = url.searchParams.getAll('status');
      if (state === 'error') return new Response(null, { status: 503 });
      const listed = state === 'empty' ? [] : state === 'long' ? [{ ...items[0], title: long }, ...items] : items.map((item, i) => ({ ...item, stages: listStages[i] }));
      return Response.json({ items: listed.filter(item => !statuses.length || statuses.includes(item.status)), next_cursor: state === 'long' ? 'more' : null });
    }
    if (path === '/api/v1/projects/demo/edit-documents/harbor') return Response.json(document);
    if (path.startsWith('/api/') || path.startsWith('/auth/')) {
      if (process.env.THOTH_OFFLINE_LOG) console.log('404', path);
      return new Response(null, { status: 404 });
    }
    const file = resolve(dist, '.' + decodeURIComponent(path));
    if (file !== dist && !file.startsWith(dist + sep)) return new Response(null, { status: 404 });
    const asset = Bun.file(file);
    if (file !== dist && await asset.exists()) return new Response(asset);
    return new Response(Bun.file(resolve(dist, 'index.html')));
  },
});
