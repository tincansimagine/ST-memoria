// 서고를 Node 에서 돌리기 위한 틀: 실리태번 대역 모듈 + 내부 함수를 내보내는 index 사본
import fs from 'node:fs'; import path from 'node:path';
const repo = process.argv[2], out = process.argv[3];
const ext = path.join(out, 'scripts/extensions/third-party/memoria');
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(ext, { recursive: true });
for (const f of fs.readdirSync(repo)) if (/\.(mjs|json)$/.test(f)) fs.copyFileSync(path.join(repo, f), path.join(ext, f));
let src = fs.readFileSync(path.join(repo, 'index.js'), 'utf8');
// import 표에서 대역 모듈 만들기
const need = new Map();
for (const m of src.matchAll(/^import\s*\{([^}]*)\}\s*from\s*["'](\.\.\/[^"']+)["'];/gms)) {
  const file = path.normalize(path.join(ext, m[2]));
  const names = m[1].split(',').map(s => s.trim().split(/\s+as\s+/)[0]).filter(Boolean);
  need.set(file, [...(need.get(file) || []), ...names]);
}
// import * as x from '…' 꼴 — 이름을 미리 알 수 없으니 빈 대역을 둔다
for (const m of src.matchAll(/^import\s*\*\s*as\s+\w+\s+from\s*["'](\.\.\/[^"']+)["'];/gm)) {
  const file = path.normalize(path.join(ext, m[1]));
  if (!need.has(file)) need.set(file, []);
}
const VAL = { chat: '[]', chat_metadata: '{}', characters: '[]', extension_settings: '{}', oai_settings: '{}', power_user: '{}', selected_group: 'null', name1: '""', name2: '""',
  event_types: 'new Proxy({}, { get: (_, k) => String(k) })', extension_prompt_roles: '{ SYSTEM: 0, USER: 1, ASSISTANT: 2 }', extension_prompt_types: '{ NONE: -1, IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 }',
  eventSource: '{ on() {}, once() {}, emit: async () => {}, removeListener() {}, makeLast() {}, makeFirst() {} }', ARGUMENT_TYPE: '{}', MacrosParser: '{ registerMacro() {}, unregisterMacro() {} }',
  SlashCommandParser: '{ addCommandObject() {} }', SlashCommand: '{ fromProps: (x) => x }', SlashCommandArgument: '{ fromProps: (x) => x }' };
const FN = { getCurrentChatId: '() => "bench"', getContext: '() => ({ extensionPrompts: globalThis.__st.prompts, chat: globalThis.__st.chat, maxContext: globalThis.__st.maxContext || 0 })', uuidv4: '() => "id-" + (++globalThis.__st.n)', getStringHash: '(s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return h; }',
  getTokenCountAsync: 'async (s) => Math.ceil(String(s || "").length / 2)', getSortedEntries: 'async () => []', generateRaw: 'async (...a) => globalThis.__st.llm(...a)', getRequestHeaders: '() => ({})' };
for (const [file, names] of need) {
  const lines = ['globalThis.__st ??= { n: 0, chat: [], llm: async () => "" };'];
  for (const n of new Set(names)) {
    if (n === 'chat') lines.push('export const chat = globalThis.__st.chat;');
    else if (n === 'name1' || n === 'name2') lines.push(`export let ${n} = "";`);
    else if (n in VAL) lines.push(`export const ${n} = ${VAL[n]};`);
    else lines.push(`export const ${n} = ${FN[n] || '() => {}'};`);
  }
  if (names.includes('name1')) lines.push('export const __eval = (c) => eval(c);');
  if (/secrets\.js$/.test(file)) lines.push('export const secret_state = (globalThis.__st.secrets ??= {});');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.join('\n') + '\n');
}
// 내부 함수 내보내기
const want = (process.argv[4] || '').split(',').filter(Boolean);
src += `\nexport const __t = { ${want.filter(w => new RegExp(`^(?:async )?function ${w}\\b`, 'm').test(src)).join(', ')} };\n`;
fs.writeFileSync(path.join(ext, 'index.js'), src);
fs.writeFileSync(path.join(out, 'globals.mjs'), `
const chain = new Proxy(function () {}, { get: (_, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : chain), apply: () => chain });
globalThis.jQuery = globalThis.$ = Object.assign((x) => chain, { get: async () => '', getJSON: async () => ({}), ajax: async () => ({}) });
globalThis.toastr = { info() {}, success() {}, warning() {}, error() {}, clear() {} };
globalThis.document = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, appendChild() {}, setAttribute() {} }), body: {}, head: { appendChild() {} }, documentElement: { style: {} } };
globalThis.window = globalThis; globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);
`);
console.log('ok', ext);
