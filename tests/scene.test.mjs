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

test('기록 실패로 빠진 턴이 다시 기록되면 그 구간만 다시 요약하고 겹치거나 건너뛰지 않는다', async t => {
    const a = await runtime();
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const store = a.getStore(), chat = a.context.chat, seen = [];
    Object.assign(a.getSettings(), { chunkTurns: 8, summaryLanguage: 'auto' });
    a.llm = ({ prompt }) => { seen.push(prompt.map(p => p.content).join('\n')); return 'PLOT:\n- 유진은 등대지기에게 편지를 맡기고 마지막 배를 기다렸다.\nCLOSED: none'; };
    for (let i = 1; i <= 16; i++) {
        chat.push({ mes: '파도가 쳤다.' });
        store.turns.push({ turnIndex: ++store.turnCounter, mesId: i - 1, summary: i === 4 ? '' : `턴${i} 기록`, ...(i === 4 ? { failed: true } : {}) });
    }
    const spans = () => [...store.chunkSummaries].sort((x, y) => x.fromTurn - y.fromTurn).map(x => [x.fromTurn, x.toTurn]);
    await a.summarizeChunks(store, { flushAll: true, strict: true });
    assert.deepEqual(spans(), [[1, 8], [9, 16]]);
    assert.deepEqual(store.chunkSummaries.find(x => x.fromTurn === 1).missing, [4]);
    assert.equal(seen.length, 2);
    // 다시 요약해도 아무 일 없다 — 같은 구간을 두 번 만들지 않는다
    await a.summarizeChunks(store, { flushAll: true, strict: true });
    assert.equal(seen.length, 2);
    // 턴 4가 재색인되면 그 구간만 새로 만든다
    Object.assign(store.turns[3], { failed: false, summary: '턴4 기록' });
    const later = store.chunkSummaries.find(x => x.fromTurn === 9);
    await a.summarizeChunks(store, { flushAll: true, strict: true });
    assert.deepEqual(spans(), [[1, 8], [9, 16]]);
    assert.equal(seen.length, 3);
    assert.match(seen[2], /턴4 기록/);
    assert.ok(!store.chunkSummaries.find(x => x.fromTurn === 1).missing);
    assert.equal(store.chunkSummaries.find(x => x.fromTurn === 9), later);
    assert.equal(store.summaryCursor, 16);
    // 아직 실패인 턴은 요약 재료에 들어가지 않는다
    Object.assign(store.turns[11], { failed: true, summary: '깨진 기록' });
    store.chunkSummaries = store.chunkSummaries.filter(x => x.fromTurn !== 9);
    await a.summarizeChunks(store, { flushAll: true, strict: true, gapLimit: 50 });
    assert.doesNotMatch(seen.at(-1), /깨진 기록/);
    assert.deepEqual(store.chunkSummaries.find(x => x.fromTurn === 9).missing, [12]);
});

test('회귀 앞뒤가 섞인 옛 요약을 찾아 경계대로 다시 만들고, 실패하면 원래 요약을 둔다', async t => {
    const a = await runtime({ extra: ['rewindNotice', 'rewindMixed', 'resplitAtRewind', 'summaryIssues'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const store = a.getStore(), chat = a.context.chat;
    Object.assign(a.getSettings(), { chunkTurns: 8, summaryLanguage: 'auto' });
    for (let i = 1; i <= 10; i++) {
        chat.push({ mes: '파도가 쳤다.' });
        store.turns.push({ turnIndex: ++store.turnCounter, mesId: i - 1, summary: `턴${i} 기록`, ...(i === 6 ? { rewind: true } : {}) });
    }
    const old = { id: 'old', fromTurn: 1, toTurn: 10, text: '회귀 전후가 섞인 요약' };
    store.chunkSummaries.push(old);
    store.summaryCursor = 10;
    const found = a.rewindMixed(store);
    assert.equal(a.rewindNotice([]),'');
    assert.match(a.rewindNotice([...found,{type:'rewind',arc:true},{type:'date'}]),/섞인 요약 2개 · 1개는/);
    assert.doesNotMatch(a.rewindNotice([{type:'rewind',arc:true}]),/다시 만들/);
    assert.deepEqual(found.map(x => [x.sum, x.turn, x.fix]), [['old', 6, 'resplit']]);
    assert.ok(a.summaryIssues(store).list.some(i => i.type === 'rewind'));
    // 모델이 답하지 않으면 원래 요약을 되돌린다
    a.llm = () => '';
    assert.equal(await a.resplitAtRewind(store, 'old'), 0);
    assert.deepEqual(store.chunkSummaries.map(x => x.id), ['old']);
    a.llm = () => 'PLOT:\n- 유진은 등대지기에게 편지를 맡기고 마지막 배를 기다렸다.\nCLOSED: none';
    assert.equal(await a.resplitAtRewind(store, 'old'), 2);
    assert.deepEqual(store.chunkSummaries.map(x => [x.fromTurn, x.toTurn]), [[1, 5], [6, 10]]);
    assert.deepEqual(a.rewindMixed(store), []);
    // 직접 고친 요약은 걷어 내지 않는다
    store.chunkSummaries = [{ ...old, edited: true }];
    assert.equal(a.rewindMixed(store)[0].fix, '');
    assert.equal(await a.resplitAtRewind(store, 'old'), 0);
});
