// Serve the built branch and read-only synthetic responses for the visual test.
import { resolve, sep } from 'node:path';

const dist = resolve(process.env.THOTH_OFFLINE_DIST ?? resolve(import.meta.dir, '../../dashboard/dist'));
const updated = '2026-12-10T09:00:00Z';
const project = { project_id: 'demo', name: 'Field newsroom', created_at: updated, updated_at: updated };
const items = ['A morning at the harbor', 'The overnight rail service', 'Inside the city archive'].map((title, i) => ({
  title, workflow_id: 'run-' + i, project_id: 'demo', status: ['succeeded', 'awaiting_approval', 'failed'][i],
  source: { display_url: 'https://example.com/story/' + i, platform: 'youtube' },
  stages: [], created_at: updated, updated_at: updated, artifact_count: 1,
}));
// One run per state of the run page. Times are relative to the server's start, so waits still count down.
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
const plan = (...states: [string, string?, number?, number?][]) => states.map(([id, status = 'queued', from, to], i) => ({
  id: ['source', 'approval', 'attribution', 'footage', 'assembly'][i], label: id, status,
  started_at: from === undefined ? null : ago(from), finished_at: to === undefined ? null : ago(to),
}));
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

Bun.serve({
  hostname: '127.0.0.1', port: Number(process.env.THOTH_OFFLINE_PORT ?? 5187),
  async fetch(request) {
    if (request.method !== 'GET') return new Response(null, { status: 405 });
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/auth/me') return Response.json({ user_id: 'editor', display_name: 'Field editor',
      workspace: { name: 'Field newsroom' }, locale: request.headers.get('accept-language')?.startsWith('id') ? 'id' : 'en' });
    if (path === '/api/v1/projects') return Response.json({ items: [project] });
    if (path === '/api/v1/library') return Response.json([{
      asset_id: 'photo', name: 'Ferry departure', kind: 'image', media_type: 'image/png', labels: {},
      width: 1200, height: 800, byte_size: 1024, has_audio: false, created_at: updated, updated_at: updated,
    }]);
    if (path === '/api/v1/inbox') return Response.json({ approvals: [], failures: [], accounts: [] });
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
    if (path === '/api/v1/styles') return Response.json([]);
    if (path.endsWith('/workflows') && path.startsWith('/api/')) {
      const statuses = url.searchParams.getAll('status');
      return Response.json({ items: items.filter(item => !statuses.length || statuses.includes(item.status)), next_cursor: null });
    }
    if (path === '/api/v1/projects/demo/edit-documents') return Response.json({ items: [
      { ...document, state: 'draft', updated_at: updated, imported: false, source_has_post_card: false },
    ], next_cursor: null });
    if (path === '/api/v1/projects/demo/edit-documents/harbor') return Response.json(document);
    if (path.startsWith('/api/') || path.startsWith('/auth/')) return new Response(null, { status: 404 });
    const file = resolve(dist, '.' + decodeURIComponent(path));
    if (file !== dist && !file.startsWith(dist + sep)) return new Response(null, { status: 404 });
    const asset = Bun.file(file);
    if (file !== dist && await asset.exists()) return new Response(asset);
    return new Response(Bun.file(resolve(dist, 'index.html')));
  },
});
