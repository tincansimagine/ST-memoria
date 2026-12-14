import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime } from './runtime.mjs';

test('장면을 나눠도 색인 번호와 원문은 그대로이고 반복 구분선에는 주기를 유지한다', async t => {
    const a = await runtime();
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const store = a.getStore(), chat = a.context.chat;
    Object.assign(a.getSettings(), { chunkTurns: 8, summaryLanguage: 'auto' });
    let calls = 0;
    a.llm = () => { calls++; return 'PLOT:\n- 바닷가에서 유진은 끝내 전하지 못한 편지를 다시 읽고 역으로 돌아갔다.\nCLOSED: none'; };
    for (let i = 1; i <= 14; i++) {
        const mes = (i === 7 ? '다음 날 아침, ' : '') + '바다를 보았다.';
        chat.push({ mes });
        store.turns.push({ turnIndex: ++store.turnCounter, mesId: i - 1, summary: mes });
    }
    const original = JSON.stringify(chat);
    await a.summarizeChunks(store, { flushAll: true, strict: true });
    assert.deepEqual(store.chunkSummaries.map(x => [x.fromTurn, x.toTurn]), [[1, 6], [7, 14]]);
    assert.equal(calls, 2);
    assert.equal(JSON.stringify(chat), original);
    assert.equal(store.turns.length, 14);
    store.summaryCursor = 0;
    store.chunkSummaries = [];
    for (const m of chat) m.mes = '---\n' + m.mes;
    await a.summarizeChunks(store, { flushAll: true, strict: true });
    assert.deepEqual(store.chunkSummaries.map(x => [x.fromTurn, x.toTurn]), [[1, 8], [9, 14]]);
});
