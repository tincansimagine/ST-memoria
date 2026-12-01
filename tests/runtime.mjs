// 서고(index.js)를 실리태번 없이 Node 에서 그대로 돌리는 틀. 모델 호출 없음(사서 답은 llm 으로 끼워 넣는다).
//   const { runtime, memory } = await import('tests/runtime.mjs'); const a = await runtime();
// 지금 폴더의 코드로 만든다. 다른 폴더(옛 판)를 재려면 그 폴더에 이 tests/ 를 복사해 쓴다.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import os from 'node:os'; import fs from 'node:fs';
const here = fileURLToPath(new URL('.', import.meta.url));
const EXPORTS = ['getStore', 'getSettings', 'buildPacketSections', 'renderPacket', 'retrieveMemories', 'embedText', 'encodeVec', 'memoryIndexText', 'summarizeChunks', 'maybeConsolidateArcs', 'maybeFoldEras', 'regroupChunksIntoArcs', 'upsertEntityState', 'upsertWorldRule'];
export async function runtime({ root = resolve(here, '..'), extra = [] } = {}) {
    const out = fs.mkdtempSync(join(os.tmpdir(), 'memoria-rt-'));
    execFileSync(process.execPath, [join(here, 'setup.mjs'), root, out, [...EXPORTS, ...extra].join(',')], { stdio: 'ignore' });
    await import(pathToFileURL(join(out, 'globals.mjs')).href);
    const st = (globalThis.__st ??= { n: 0, chat: [], llm: async () => '' });
    const quiet = console.debug; console.debug = () => {};
    const mod = await import(pathToFileURL(join(out, 'scripts/extensions/third-party/memoria/index.js')).href);
    const host = await import(pathToFileURL(join(out, 'script.js')).href);
    console.debug = quiet;
    return { ...mod.__t, context: { chat: st.chat }, run: (code) => host.__eval(code), set llm(f) { st.llm = f; }, dir: out };
}
export function memory(id, f = {}) {
    return { id, kind: 'event', summary: '', excerpt: '', importance: 0.5, entities: [], tags: [], visibility: 'public', turnIndex: 1, mesId: 1, ...f };
}
