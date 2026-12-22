// The video player shown in the chat (an MCP App). The sandbox cannot read local files, so the video
// comes from the server in base64 chunks (showhow_video_chunk, a tool only this view calls) and plays
// from a blob: URL, which the host's media policy allows.
import { App } from '@modelcontextprotocol/ext-apps/app-with-deps';

type Info = { path: string; size: number; title?: string; duration?: number; subtitle?: string };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>('video');
const status = $('status');
const bar = $('bar');
const title = $('title');
const sub = $('sub');
const open = $<HTMLButtonElement>('open');
const folder = $<HTMLButtonElement>('folder');

const app = new App({ name: 'showhow player', version: '1' }, {}, { autoResize: true });
let info: Info | undefined;
let loading = false;

app.ontoolresult = (params) => {
  const s = params.structuredContent as Info | undefined;
  if (params.isError || !s?.path) {
    status.textContent = textOf(params) || 'No video to play.';
    return;
  }
  void load(s);
};

app.onhostcontextchanged = (ctx) => applyTheme(ctx?.theme);

function textOf(r: { content?: unknown[] }): string {
  return (r.content ?? []).map((c) => (c as { type: string; text?: string }).text ?? '').join('\n').trim();
}

function applyTheme(theme: string | undefined) {
  document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
}

async function load(s: Info) {
  if (loading) return;
  loading = true;
  info = s;
  title.textContent = s.title ?? s.path.split('/').pop() ?? 'Video';
  sub.textContent = s.subtitle ?? '';
  const chunks: BlobPart[] = [];
  const size = s.size;
  const step = 1_500_000;
  try {
    for (let offset = 0; offset < size; offset += step) {
      const r = await app.callServerTool({ name: 'showhow_video_chunk', arguments: { path: s.path, offset, length: step } });
      const data = (r.structuredContent as { data?: string } | undefined)?.data;
      if (r.isError || !data) throw new Error(textOf(r) || 'could not read the video');
      const bin = atob(data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      chunks.push(bytes);
      const done = Math.min(size, offset + step);
      bar.style.width = `${((done / size) * 100).toFixed(1)}%`;
      status.textContent = `Loading ${(done / 1e6).toFixed(1)} / ${(size / 1e6).toFixed(1)} MB…`;
    }
    video.src = URL.createObjectURL(new Blob(chunks, { type: 'video/mp4' }));
    document.body.classList.add('ready');
    status.textContent = `${(size / 1e6).toFixed(1)} MB · ${s.path}`;
  } catch (err) {
    status.textContent = `Could not load the video: ${err instanceof Error ? err.message : err}`;
  } finally {
    loading = false;
  }
}

open.onclick = () => info && app.callServerTool({ name: 'showhow_open', arguments: { path: info.path } });
folder.onclick = () => info && app.callServerTool({ name: 'showhow_open', arguments: { path: info.path.split('/').slice(0, -1).join('/') || '.' } });

await app.connect();
applyTheme(app.getHostContext()?.theme);
