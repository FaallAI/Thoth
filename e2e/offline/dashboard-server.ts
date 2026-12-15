// Serve the built branch and read-only synthetic responses for the visual test.
import { resolve, sep } from 'node:path';

const dist = resolve(import.meta.dir, '../../dashboard/dist');
const updated = '2026-12-10T09:00:00Z';
const project = { project_id: 'demo', name: 'Field newsroom', created_at: updated, updated_at: updated };
const items = ['A morning at the harbor', 'The overnight rail service', 'Inside the city archive'].map((title, i) => ({
  title, workflow_id: 'run-' + i, project_id: 'demo', status: ['succeeded', 'awaiting_approval', 'failed'][i],
  source: { display_url: 'https://example.com/story/' + i, platform: 'youtube' },
  stages: [], created_at: updated, updated_at: updated, artifact_count: 1,
}));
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
