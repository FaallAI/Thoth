// A full Studio draft and a style workshop, with the media of the repository's own style probe.
import { resolve } from 'node:path';

const ASSETS = resolve(import.meta.dir, '../../packages/remotion-composition/probes/style-probe-v1/assets');
const MEDIA: Record<string, [file: string, type: string]> = {
  asset_main: ['video.mp4', 'video/mp4'], asset_footage_1: ['landscape.mp4', 'video/mp4'], asset_footage_2: ['video.mp4', 'video/mp4'],
  asset_card: ['image.png', 'image/png'], asset_comment: ['image.png', 'image/png'], asset_voice: ['audio.wav', 'audio/wav'], asset_score: ['audio.wav', 'audio/wav'],
  asset_spare_video: ['landscape.mp4', 'video/mp4'], asset_spare_image: ['image.png', 'image/png'],
};
/** In the project, but in no clip of the draft. */
const SPARE = ['asset_spare_video', 'asset_spare_image'];
/** The picture of the library is missing on purpose: its row has to stay. */
const LIBRARY: Record<string, string> = { whoosh: 'asset_voice', bed: 'asset_score', clip: 'asset_main' };
const at = '2026-12-10T09:00:00Z';
const BASE = '/api/v1/projects/demo/';
const DOC = BASE + 'edit-documents/desk';
const IMPORT = BASE + 'studio-imports/documents/desk';

const ref = (asset_id: string) => {
  const [file, media_type] = MEDIA[asset_id]!;
  const kind = media_type.split('/')[0];
  const [width, height] = file === 'landscape.mp4' ? [640, 360] : file === 'image.png' ? [540, 960] : [360, 640];
  return { asset_id, project_id: 'demo', kind, media_type, has_audio: file === 'video.mp4' || kind === 'audio', validation_state: 'ready',
    ...(kind === 'audio' ? { duration_in_frames: 120 } : { width, height }), ...(kind === 'video' ? { fps: 30, duration_in_frames: 60 } : {}) };
};
const clip = (clip_id: string, kind: string, track_id: string, from_frame: number, duration_in_frames: number, more = {}) =>
  ({ clip_id, kind, track_id, scene_id: null, from_frame, duration_in_frames, ownership: 'ai_managed', hidden: false, locked: false, ...more });
const video = (id: string, track: string, from: number, length: number, asset_id: string, source_role: string, more = {}) =>
  clip(id, 'video', track, from, length, { asset_id, source_role, source_from_frame: 0, fit: 'cover', background: 'blur_fill', ...more });
const clips = [
  video('clip_main_000', 'track_main_video', 0, 210, 'asset_main', 'main', { scene_id: 'scene_main', hold_after_source: true }),
  video('clip_footage_000', 'track_main_video', 210, 60, 'asset_footage_1', 'footage', { scene_id: 'scene_footage' }),
  video('clip_footage_001', 'track_main_video', 270, 60, 'asset_footage_2', 'footage', { scene_id: 'scene_footage', dim: .2, crop: { left: .1, top: 0, width: .85, height: 1 }, position: { x: .05, y: 0, scale: 1.1 },
    moves: [{ frame: 0, scale: 1, x: 0, y: 0, ease: 'linear' }, { frame: 59, scale: 1.12, x: 0, y: 0, ease: 'linear' }],
    emphasis: { highlight: false, arrow: false, marks: [{ kind: 'box', x: .35, y: .35, w: .3, h: .3, side: 'top', from_frame: 0, to_frame: 60, color: 'accent' }] } }),
  video('clip_post_card_000', 'track_b_roll', 90, 60, 'asset_card', 'post_card', { scene_id: 'scene_main', fit: 'contain' }),
  video('clip_comment_card_000', 'track_b_roll', 150, 60, 'asset_comment', 'comment_card', { scene_id: 'scene_main', fit: 'contain', locked: true }),
  clip('clip_hook', 'text', 'track_text', 0, 90, { source_role: 'hook', heading: 'The harbor opens again', body: 'Two ferries, one new pier', style_slot: 'title_top' }),
  clip('clip_caption', 'caption', 'track_caption', 90, 240, { style_slot: 'kinetic', cues: [
    { from_frame: 0, duration_in_frames: 120, text: 'The first crossing left at nine.' }, { from_frame: 120, duration_in_frames: 120, text: 'The second ferry follows at noon.' }] }),
  ...['hook', 'main', 'evidence'].map((beat, i) => clip('clip_narration_' + beat, 'audio', 'track_narration', i * 100, 90, { asset_id: 'asset_voice', volume: 1, fade_in_frames: 0, fade_out_frames: 0, source_from_frame: 0 })),
  clip('clip_score', 'audio', 'track_score', 0, 120, { asset_id: 'asset_score', volume: .3, fade_in_frames: 15, fade_out_frames: 15, source_from_frame: 0 }),
];
const track = (track_id: string, kind: string, label: string, order: number, more = {}) =>
  ({ track_id, kind, label, order, hidden: false, muted: false, locked: false, clip_ids: clips.filter((item) => item.track_id === track_id).map((item) => item.clip_id), ...more });
const desk = {
  schema_version: 2, project_id: 'demo', document_id: 'desk', label: 'The harbor opens again', revision: 7, template: { template_id: 'vertical_text_story', version: 1 },
  canvas: { width: 1080, height: 1920, fps: 30, duration_in_frames: 330 },
  scenes: [
    { scene_id: 'scene_main', role: 'source', start_frame: 0, duration_in_frames: 210, clip_ids: ['clip_main_000', 'clip_post_card_000', 'clip_comment_card_000'] },
    { scene_id: 'scene_footage', role: 'source', start_frame: 210, duration_in_frames: 120, clip_ids: ['clip_footage_000', 'clip_footage_001'] },
  ],
  tracks: [track('track_main_video', 'main_video', 'Main video', 0), track('track_b_roll', 'b_roll', 'B-roll', 1), track('track_text', 'overlay', 'Text', 2), track('track_caption', 'caption', 'Captions', 3),
    track('track_narration', 'narration', 'Narration', 4), track('track_score', 'music', 'Music', 5, { muted: true })],
  clips, asset_refs: Object.keys(MEDIA).filter((id) => !SPARE.includes(id)).map((id) => { const { media_type: _, ...rest } = ref(id); return rest; }),
};

const item = (item_id: string, role: string, media_kind: string, disposition: string, more = {}) => ({ item_id, role, order: 0, label: item_id, platform: 'youtube', media_kind, scene_id: null, reason: null, disposition, ...more });
const inventory = (open: boolean) => ({ document_id: 'desk', revision: 7, source_key: 'a'.repeat(64), items: [
  item('main_000', 'main', 'video', 'attached', { asset_id: 'asset_main' }), item('post_card_000', 'post_card', 'image', 'attached', { asset_id: 'asset_card' }),
  item('comment_card_000', 'comment_card', 'image', 'attached', { asset_id: 'asset_comment' }), item('footage_000', 'footage', 'video', 'attached', { asset_id: 'asset_footage_1', platform: 'tiktok' }),
  item('footage_001', 'footage', 'video', 'attached', { asset_id: 'asset_footage_2', platform: 'tiktok' }), item('comment_card_001', 'comment_card', 'image', open ? 'unresolved' : 'excluded', { reason: open ? 'asset_missing' : null }),
] });
const materials = { document_id: 'desk', provenance_available: true, figures: [{ name: 'Harbor Authority', type: 'organization', role: 'Operates the crossing' }],
  items: [
    item('main_000', 'main', 'video', 'attached', { asset_id: 'asset_main', owner_handle: 'newsroom', description: 'The first ferry leaves the new pier.', said: [{ start_seconds: 0, end_seconds: 2, text: 'We are finally moving.' }] }),
    item('post_card_000', 'post_card', 'image', 'attached', { asset_id: 'asset_card', owner_handle: 'newsroom', caption: 'A morning at the harbor' }),
    item('comment_card_000', 'comment_card', 'image', 'attached', { asset_id: 'asset_comment', author: 'morning_rail_reader_with_a_long_handle', likes: 2345, ocr_text: 'The second ferry leaves at nine.' }),
    item('comment_card_001', 'comment_card', 'image', 'excluded', { author: 'reader', likes: 12 }),
    item('footage_000', 'footage', 'video', 'attached', { asset_id: 'asset_footage_1', owner_handle: 'clip1', platform: 'tiktok', query: 'ferry pier opening', shows_object: 'yes', story_score: .8 }),
    item('footage_001', 'footage', 'video', 'attached', { asset_id: 'asset_footage_2', owner_handle: 'clip2', platform: 'tiktok', query: 'harbor morning', shows_object: 'partly', story_score: .6 }),
  ] };

const script = { headline: 'The harbor opens again', sfx_cues: [], beats: [
  { beat: 'hook', text: 'After two years, the harbor opens again.' }, { beat: 'main', text: 'The first ferry left the new pier at nine this morning, with two hundred people on board.' },
  { beat: 'evidence', text: 'The newsroom posted the crossing as it happened.', card_line: 'Posted at nine' }, { beat: 'reactions', text: 'Readers ask when the second ferry starts.' },
  { beat: 'footage', text: 'These pictures show the pier before and after the work.' }, { beat: 'outro', text: 'Would you take the first boat?' }] };
const narration = (state: string | null) => {
  const base = { workflow_id: 'narration-1', document_id: 'desk', edited_beats: [], stale_beats: [], unsupported: {}, failure_code: null, script, estimate: { characters: 412, provider: 'elevenlabs', voice_id: 'voice-demo', usd: .12 } };
  if (state === 'approve') return { ...base, status: 'awaiting_approval', unsupported: { main: ['two hundred people'] } };
  if (state === 'voicing') return { ...base, status: 'voicing' };
  if (state === 'failed') return { ...base, status: 'failed', script: null, estimate: null, failure_code: 'voice_failed' };
  return { ...base, status: 'completed', stale_beats: ['evidence'] };
};

const job = (render_job_id: string, status: string, more = {}) => ({ render_job_id, status, project_id: 'demo', document_id: 'desk', document_revision: 7, preset_id: 'standard_vertical_mp4_v1', renderer_version: 'renderer-demo', template_id: 'vertical_text_story', template_version: 1, created_at: at, ...more });
const jobs = (state: string | null) => [
  ...(state === 'rendering' ? [job('render-3', 'rendering', { render_stage: 'rendering', progress_percent: 42, rendered_frames: 139, total_frames: 330, started_at: at })] : []),
  job('render-2', 'completed', { started_at: at, finished_at: '2026-12-10T09:02:00Z', progress_percent: 100, output: { media_type: 'video/mp4', width: 1080, height: 1920, fps: 30, duration_seconds: 11, has_audio: true, size_bytes: 8_400_000, checksum: 'sha256:' + 'b'.repeat(64) } }),
  job('render-1', 'failed', { document_revision: 5, finished_at: '2026-12-10T08:02:00Z', failure_code: 'render_asset_unavailable' }),
];
const actor = { actor_id: 'editor', actor_type: 'user', display_name: 'Field editor' };
const review = { project_id: 'demo', document_id: 'desk', created_at: at, actor };

const run = (id: string, status: string, more = {}) => ({ run_id: 'shr_' + id.repeat(24), template_id: 'mine', workspace_id: 'demo', kind: 'edit', prompt: 'Make the captions larger and keep the heading calm.', base_revision: 1, provider_id: 'demo', model_id: 'writer', cap_usd: 5,
  estimate_usd: 1.25, spent_usd: .84, rounds: 3, status, preview: {}, result_revision: null, summary: '', failure_code: null, created_at: at, updated_at: at,
  events: [['message', 'I will raise the caption size and leave the heading slot alone.'], ['tool', 'write_slot caption'], ['check', 'The caption slot compiles.'], ['probe', 'Rendered 6 probe frames.'], ['critique', 'The last word touches the safe zone. Moving the line up by 40 px.'], ['error', 'The heading slot reads the clock.'], ['saved', 'Saved revision 2.']]
    .map(([kind, text]) => ({ kind, text, at })), ...more });
const runs = (state: string | null) => state === 'empty' ? [] : [
  state === 'running' ? run('a', 'running') : state === 'capped' ? run('a', 'stopped_cap', { spent_usd: 5 }) : state === 'failed' ? run('a', 'failed', { failure_code: 'provider_timeout' })
    : run('a', 'finished', { result_revision: 2, summary: 'Captions are 20% larger and sit above the safe zone.\nThe heading did not change.' }),
  run('b', 'cancelled', { prompt: 'Try a serif heading.', spent_usd: .2 }),
];

/** The synthetic answer, or undefined when the path is not one of these. */
export function studioResponse(method: string, path: string, state: string | null): Response | undefined {
  const json = (body: unknown) => Response.json(body);
  if (method === 'POST') {
    // Two requests that read: a short-lived media address and a price. Neither leaves this machine.
    if (/^\/api\/v1\/projects\/demo\/editor-assets\/\w+\/preview-capability$/.test(path)) return json({ preview_url: path.replace(/-capability$/, ''), expires_at: '2099-01-01T00:00:00Z' });
    if (path === '/api/v1/styles/harness/estimate') return json({ estimate_usd: 1.25, default_cap_usd: 5, min_cap_usd: 1, max_cap_usd: 10 });
    return undefined;
  }
  const media = MEDIA[path.match(/^\/api\/v1\/projects\/demo\/editor-assets\/(\w+)\/preview$/)?.[1]
    ?? LIBRARY[path.match(/^\/api\/v1\/library\/(\w+)\/media$/)?.[1] ?? ''] ?? ''];
  if (media) return new Response(Bun.file(resolve(ASSETS, media[0])), { headers: { 'content-type': media[1] } });
  switch (path) {
    case DOC: return json(desk);
    case DOC + '/narration': return state === 'unvoiced' ? new Response(null, { status: 404 }) : json(narration(state));
    case DOC + '/review-comments': return json({ comments: [{ ...review, comment_id: 'c1', document_revision: 7, frame: 90, text: 'Hold the post card a little longer.' }, { ...review, comment_id: 'c2', document_revision: 6, frame: null, text: 'The music is too loud under the first line.' }], next_cursor: null });
    case DOC + '/review-decisions': return json({ decisions: [{ ...review, decision_id: 'd1', document_revision: 6, decision: 'changes_requested', reason: 'The music is too loud.' }], next_cursor: null });
    case IMPORT: return json(inventory(state === 'resolve'));
    case IMPORT + '/materials': return json(materials);
    case BASE + 'editor-assets': return json({ assets: Object.keys(MEDIA).map(ref), next_cursor: null });
    case BASE + 'render-capability': return json({ available: state !== 'norender', preset_id: 'standard_vertical_mp4_v1', renderer_version: 'renderer-demo', reason: state === 'norender' ? 'renderer_not_configured' : null });
    case BASE + 'render-jobs': return json({ jobs: jobs(state), next_cursor: null });
    case BASE + 'styles': return json(['Explainer A', 'Kinetic news'].map((name, i) => ({ template_id: ['style_a', 'style_b'][i], name, origin: 'built_in', editable: false, revision: 1, description: 'Short sentences over full-frame footage.' })));
    case '/api/v1/styles/harness/models': return json(state === 'nomodel' ? [] : [{ provider_id: 'demo', model_id: 'writer', label: 'Demo writer' }, { provider_id: 'demo', model_id: 'writer-2', label: 'Demo writer, second model' }]);
    case '/api/v1/styles/mine/harness/runs': return json(runs(state));
    case '/api/v1/styles/harness/runs/shr_' + 'a'.repeat(24): return json(runs(state)[0]);
  }
  return undefined;
}
