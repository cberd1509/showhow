// The plan card shown in the chat (an MCP App): the brief and the beat table, with buttons that answer
// in the person's name, so the decision is theirs and visible in the conversation.
import { App } from '@modelcontextprotocol/ext-apps/app-with-deps';

type Beat = { beat: string; says: string; tool: string };
type Plan = { id: string; title: string; brief: Record<string, string>; beats: Beat[]; questions?: string[] };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const app = new App({ name: 'showhow plan', version: '1' }, {}, { autoResize: true });
let plan: Plan | undefined;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

app.ontoolresult = (params) => {
  plan = params.structuredContent as Plan | undefined;
  if (!plan?.beats) return;
  $('title').textContent = plan.title;
  $('brief').innerHTML = Object.entries(plan.brief)
    .filter(([, v]) => v)
    .map(([k, v]) => `<div class="kv"><span>${esc(k)}</span><b>${esc(v)}</b></div>`)
    .join('');
  $('beats').innerHTML = plan.beats
    .map((b, i) => `<tr><td class="n">${i + 1}</td><td><b>${esc(b.beat)}</b><div class="says">${esc(b.says)}</div></td><td class="tool">${esc(b.tool)}</td></tr>`)
    .join('');
  const q = plan.questions ?? [];
  $('questions').innerHTML = q.length ? `<h3>Open questions</h3><ol>${q.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : '';
  document.body.classList.add('ready');
};

app.onhostcontextchanged = (ctx) => (document.documentElement.dataset.theme = ctx?.theme === 'dark' ? 'dark' : 'light');

async function say(text: string) {
  await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] });
  document.body.classList.add('answered');
  $('done').textContent = text.startsWith('Approved') ? 'Approved: Claude will record it.' : 'Sent: Claude will revise the plan.';
}

$<HTMLButtonElement>('approve').onclick = () => plan && say(`Approved: go ahead with the plan "${plan.title}" (${plan.id}).`);
$<HTMLButtonElement>('change').onclick = () => {
  document.body.classList.add('editing');
  $<HTMLTextAreaElement>('notes').focus();
};
$<HTMLButtonElement>('send').onclick = () => {
  const notes = $<HTMLTextAreaElement>('notes').value.trim();
  if (plan && notes) void say(`Change the plan "${plan.title}" (${plan.id}): ${notes}`);
};

await app.connect();
document.documentElement.dataset.theme = app.getHostContext()?.theme === 'dark' ? 'dark' : 'light';
