// The brief form shown in the chat (an MCP App): Claude's questions, each with choices and its suggested
// default, plus a voice picker with previews. Submitting posts the answers in the person's name.
import { App } from '@modelcontextprotocol/ext-apps/app-with-deps';

type Option = { label: string; description?: string };
type Question = { id: string; question: string; options: Option[]; default?: string };
type Brief = { id: string; title: string; findings?: string; questions?: Question[]; language?: string; voice?: string; samples?: boolean; answered?: string };
type Voice = { id: string; name: string; description: string };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const app = new App({ name: 'showhow brief', version: '1' }, {}, { autoResize: true });
let brief: Brief | undefined;
let voice: Voice | undefined;
let audio: HTMLAudioElement | undefined;

app.ontoolresult = (params) => {
  brief = params.structuredContent as Brief | undefined;
  if (!brief) return;
  $('title').textContent = brief.title;
  if (brief.answered) {
    $('findings').textContent = brief.answered;
    document.body.classList.add('ready', 'summary');
    return;
  }
  if (brief.samples || !brief.questions) {
    $('findings').textContent = 'Listen to the voices; you will choose one in the next question.';
    document.body.classList.add('ready', 'samples');
    void loadVoices();
    return;
  }
  $('findings').textContent = brief.findings ?? '';
  $('questions').innerHTML = brief.questions!.map((q) => {
    const def = q.default ?? q.options[0]?.label;
    const opts = q.options.map((o) => `<label class="opt"><input type="radio" name="${esc(q.id)}" value="${esc(o.label)}" ${o.label === def ? 'checked' : ''}><span><b>${esc(o.label)}</b>${o.description ? `<i>${esc(o.description)}</i>` : ''}</span></label>`).join('');
    return `<fieldset><legend>${esc(q.question)}</legend>${opts}<label class="opt other"><input type="radio" name="${esc(q.id)}" value="__other"><input type="text" placeholder="Other…" data-other="${esc(q.id)}"></label></fieldset>`;
  }).join('');
  document.querySelectorAll<HTMLInputElement>('input[data-other]').forEach((t) => (t.oninput = () => {
    (document.querySelector(`input[name="${CSS.escape(t.dataset.other!)}"][value="__other"]`) as HTMLInputElement).checked = true;
  }));
  document.body.classList.add('ready');
  void loadVoices();
};

app.onhostcontextchanged = (ctx) => (document.documentElement.dataset.theme = ctx?.theme === 'dark' ? 'dark' : 'light');

async function loadVoices() {
  const r = await app.callServerTool({ name: 'showhow_voices', arguments: { language: brief?.language ?? '' } });
  const voices = ((r.structuredContent as { voices?: Voice[] } | undefined)?.voices ?? []);
  if (!voices.length) {
    $('voices').innerHTML = `<div class="muted">${esc((r.content?.[0] as { text?: string })?.text ?? 'No voices available.')}</div>`;
    return;
  }
  voice = voices.find((v) => v.id === brief?.voice || v.name === brief?.voice) ?? voices[0];
  $('voices').innerHTML = voices.map((v) => `<div class="voice${v.id === voice!.id ? ' on' : ''}" data-id="${esc(v.id)}"><button class="play" data-play="${esc(v.id)}" title="Listen">▶</button><div><b>${esc(v.name)}</b><i>${esc(v.description)}</i></div></div>`).join('');
  document.querySelectorAll<HTMLElement>('.voice').forEach((el) => (el.onclick = (e) => {
    if ((e.target as HTMLElement).dataset.play) return;
    voice = voices.find((v) => v.id === el.dataset.id);
    document.querySelectorAll('.voice').forEach((x) => x.classList.toggle('on', x === el));
  }));
  document.querySelectorAll<HTMLButtonElement>('button[data-play]').forEach((b) => (b.onclick = () => void preview(b)));
}

async function preview(b: HTMLButtonElement) {
  audio?.pause();
  b.textContent = '…';
  const r = await app.callServerTool({ name: 'showhow_voice_preview', arguments: { voice: b.dataset.play! } });
  const data = (r.structuredContent as { data?: string } | undefined)?.data;
  b.textContent = '▶';
  if (!data) return;
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  audio = new Audio(URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' })));
  void audio.play();
}

$<HTMLButtonElement>('submit').onclick = async () => {
  if (!brief) return;
  const lines = brief.questions!.map((q) => {
    const picked = document.querySelector<HTMLInputElement>(`input[name="${CSS.escape(q.id)}"]:checked`)?.value;
    const answer = picked === '__other' ? document.querySelector<HTMLInputElement>(`input[data-other="${CSS.escape(q.id)}"]`)?.value.trim() || '(no answer)' : picked ?? '(no answer)';
    return `- ${q.question} ${answer}`;
  });
  if (voice) lines.push(`- Voice: ${voice.name} (ElevenLabs voice id ${voice.id})`);
  const notes = $<HTMLTextAreaElement>('notes').value.trim();
  if (notes) lines.push(`- Notes: ${notes}`);
  await app.sendMessage({ role: 'user', content: [{ type: 'text', text: `My answers for "${brief.title}" (${brief.id}):\n${lines.join('\n')}` }] });
  audio?.pause();
  document.body.classList.add('answered');
};

await app.connect();
document.documentElement.dataset.theme = app.getHostContext()?.theme === 'dark' ? 'dark' : 'light';
