import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime } from './runtime.mjs';
import { repairBad } from '../audit-engine.mjs';

const bullets = n => Array.from({ length: n }, (_, i) => `- 유진은 ${i + 1}번째 등대에서 편지를 읽고 다음 배를 기다리며 오래 망설였다`).join('\n');

test('잘린 요약을 고친 글은 맺는 줄까지 갖췄으면 조금 짧아도 받는다', () => {
    const cut = 'WHEN: 밤\nPLOT:\n' + bullets(60);
    const fixed = 'WHEN: 밤\nPLOT:\n' + bullets(40) + '.\nSHIFTS: 유진은 떠나기로 함\nOPEN: 편지의 주인';
    assert.ok(fixed.length < cut.length);
    assert.equal(repairBad(cut, fixed, true), '');
    assert.equal(repairBad(cut, 'WHEN: 밤\nPLOT:\n' + bullets(20), true), 'shrunk');
});

test('새 요약이 맺는 줄 없이 끊기면 한 번 더 써 달래서 끝까지 받은 글을 쓴다', async t => {
    const a = await runtime();
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const store = a.getStore(), chat = a.context.chat;
    Object.assign(a.getSettings(), { chunkTurns: 8, summaryLanguage: 'auto' });
    for (let i = 1; i <= 8; i++) {
        chat.push({ mes: '파도가 쳤다.' });
        store.turns.push({ turnIndex: ++store.turnCounter, mesId: i - 1, summary: `유진이 ${i}번째 등대에 갔다` });
    }
    const asks = [];
    a.llm = ({ prompt }) => {
        asks.push(prompt.map(p => p.content).join('\n'));
        return asks.length === 1 ? 'PLOT:\n' + bullets(4) + '\n- 유진은 마지막으로' : 'PLOT:\n' + bullets(4) + '.\nSHIFTS: 유진은 떠나기로 함\nOPEN: 편지의 주인\nCLOSED: none';
    };
    await a.summarizeChunks(store, { flushAll: true, strict: true });
    assert.equal(asks.length, 2);
    assert.match(asks[1], /stopped mid-sentence/);
    assert.match(store.chunkSummaries[0].text, /OPEN: 편지의 주인/);
});

test('사서 답이 상한 안에 안 오면 그만 기다린다', async t => {
    const a = await runtime({ extra: ['callAuxLLM'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    a.getSettings().auxTimeoutSec = 1;
    a.llm = () => new Promise(() => {});
    const at = Date.now(), keep = setInterval(() => {}, 100);
    t.after(() => clearInterval(keep));
    await assert.rejects(a.callAuxLLM('sys', 'user', { task: 'summary' }), e => e.cancelled === true);
    assert.ok(Date.now() - at < 3000);
});
