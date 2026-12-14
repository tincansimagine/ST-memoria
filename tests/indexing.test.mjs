import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime, memory } from './runtime.mjs';

async function setup(t, count) {
    const a = await runtime({ extra: ['bulkIndexChat', 'mesHashOf', 'rememberQuietPrompt', 'tagSideMessage',
        'isSideMessage', 'requiredStepsFor', 'qrRecoveryCandidates', 'recoverQrReplies'] });
    const jq = globalThis.$;
    const progress = [], successes = [];
    const rows = [];
    const list = { length: 1, is: () => true, empty() { rows.length = 0; }, append() {} };
    globalThis.$ = Object.assign(q => {
        if (q === '#memoria_bulk_progress') return { text: v => progress.push(v) };
        if (q === '#memoria_activity_list') return list;
        if (typeof q === 'string' && q.includes('memoria__activity--')) rows.push(q);
        return jq(q);
    }, jq);
    t.mock.method(globalThis.toastr, 'success', v => successes.push(v));
    t.after(() => {
        globalThis.$ = jq;
        rmSync(a.dir, { recursive: true, force: true });
    });
    Object.assign(a.getSettings(), { enabled: true, summaryLanguage: 'hybrid', recordDelay: 0, chunkTurns: 8,
        keepTurns: 10, recordBatch: 1, storyClock: false, defaultPerspective: '__narrator__' });
    const chat = a.context.chat;
    chat.length = 0;
    for (let i = 0; i < count; i++) chat.push({ name: '여행', mes: i + '일째. 은수와 유진은 기차를 타고 바다로 향했다.', extra: {} });
    let calls = 0;
    a.llm = () => JSON.stringify({ digest: 'They met on day ' + (++calls), memories: [
        { kind: 'event', summary: 'The train stopped at station ' + calls, entities: ['은수'] },
    ] });
    return { a, chat, store: a.getStore(), rows, progress, successes, calls: () => calls };
}

test('풀사칭 #0~10에서 해시만 남은 아홉 턴을 채우고, 정상 기록과 수동 기억은 유지한다', async t => {
    const { a, chat, store, progress, calls } = await setup(t, 11);
    for (const m of chat) m.mes += '하늘은 흐렸다. 은수는 입을 열었다. “내일도 여기에 와 줄래?” 유진이 고개를 끄덕였다. 바람은 바다를 향했다.\n'.repeat(100);
    await a.bulkIndexChat({ from: 0, to: 1 });
    const original = store.turns.map(x => x.summary);
    assert.equal(original.length, 2);
    store.memories.push(memory('secret', { turnIndex: 2, kind: 'secret', visibility: 'secret', owner: '은수', knowers: '유진', guessers: '서윤', summary: 'The letter in the box' }));
    for (let i = 2; i <= 10; i++) store.turns.push({ id: 'old-' + i, turnIndex: ++store.turnCounter,
        mesId: i, mesHash: a.mesHashOf(chat[i]), summary: '', importance: 0.4 });
    store.memories.push(memory('manual', { turnIndex: 3, mesId: 2, manual: true, summary: '직접 적은 기억' }));
    const range = { from: 0, to: 10, includeHidden: true };
    await a.bulkIndexChat(range);
    assert.equal(progress.at(-1), '기록 9/9 · 이미 기록 2개');
    assert.deepEqual(store.turns.slice(0, 2).map(x => x.summary), original);
    assert.deepEqual(store.turns.map(x => x.mesId), chat.map((_, i) => i));
    assert.ok(store.turns.every(x => x.summary && !x.failed && store.memories.some(m => m.mesId === x.mesId && !m.manual)));
    assert.ok(store.memories.some(m => m.id === 'manual'));
    assert.deepEqual(store.memories.find(m => m.id === 'secret').knowers, ['유진']);
    const before = calls();
    await a.bulkIndexChat(range);
    assert.equal(calls(), before);
    assert.equal(progress.at(-1), '이미 기록 11개');
});

test('호출 준비 중에 예외가 나면 성공 처리하지 않고 다음 색인에서 같은 본문을 재시도한다', async t => {
    const { a, store, rows, progress, successes } = await setup(t, 4);
    await a.bulkIndexChat({ to: 1 });
    successes.length = 0;
    t.mock.method(console, 'error', () => {});
    Object.defineProperty(store, 'recCache', { configurable: true, get() { throw new TypeError('테스트 비공개 내용'); } });
    await a.bulkIndexChat();
    assert.deepEqual(store.turns.map(x => x.failed), [false, false, true, true]);
    assert.equal(successes.length, 0);
    assert.match(progress.at(-1), /기록 0\/2 · 못 적음 2개/);
    const log = rows.join('\n');
    assert.match(log, /#2 기록 도중 오류 — TypeError/);
    assert.doesNotMatch(log, /테스트 비공개 내용/);
    delete store.recCache;
    await a.bulkIndexChat();
    assert.equal(progress.at(-1), '기록 2/2 · 이미 기록 2개');
    assert.ok(store.turns.every(x => !x.failed && x.summary));
});

test('숨김 포함은 막간과 생성 중인 답을 건드리지 않고, 기억만 있는 턴도 중복 호출하지 않는다', async t => {
    const { a, chat, store, progress, calls } = await setup(t, 5);
    chat[1].is_user = true;
    chat[2].is_system = true;
    chat[3].extra.memoria_side = true;
    chat[4].extra.bg_reply = true;
    store.turns.push({ id: 't0', turnIndex: ++store.turnCounter, mesId: 0, mesHash: a.mesHashOf(chat[0]), summary: '' });
    store.memories.push(memory('m0', { mesId: 0, turnIndex: 1, summary: '바다로 떠났다.' }));
    await a.bulkIndexChat();
    assert.equal(calls(), 0);
    assert.match(progress.at(-1), /이미 기록 1개 · 내 메시지 1개 · 막간 · OOC 1개 · 생성 중인 답 1개 · 숨김 1개/);
    await a.bulkIndexChat({ includeHidden: true });
    assert.deepEqual(store.turns.map(x => x.mesId), [0, 2]);
    assert.equal(calls(), 1);
});

test('묶음 응답에서 빠진 한 턴은 원문 발췌만으로 완료되지 않는다', async t => {
    const { a, store, progress, successes } = await setup(t, 3);
    a.getSettings().recordBatch = 3;
    a.llm = () => JSON.stringify({ digests: [{ n: 1, digest: 'They left.' }, { n: 3, digest: 'They arrived.' }] });
    await a.bulkIndexChat();
    assert.deepEqual(store.turns.map(x => x.failed), [false, true, false]);
    assert.equal(successes.length, 0);
    assert.equal(progress.at(-1), '기록 2/3 · 못 적음 1개');
    a.llm = () => JSON.stringify({ digest: 'They took the train.' });
    await a.bulkIndexChat();
    assert.equal(progress.at(-1), '기록 1/1 · 이미 기록 2개');
    assert.ok(store.turns.every(x => !x.failed && x.summary));
});

// /gen → /sendas. 실제 주제와 생성 결과는 보관하지 않는다.
const topicPrompt = '<System>\nPause the current scenario. You are an adaptive content generator.\n<Topic Analysis>…</Topic Analysis>\n<Structure Generation Rules>…</Structure Generation Rules>\n</System>';
const slash = () => ({ model: 'slash command' });

test('자동사냥으로 받은 글은 첫 사용자 입력 전에도 이야기로 기록하고 실제 막간과 구분한다', async t => {
    const { a, chat, store } = await setup(t, 5);
    a.getSettings().qrMode = 'side';
    assert.equal(a.requiredStepsFor(0), 1);
    for (const [i, prompt] of [[1, topicPrompt], [2, 'Pause the current scenario. Analyze the characters.'], [3, '이야기를 멈추고 관계를 분석해 줘.'], [4, topicPrompt]]) {
        chat[i].extra = slash();
        a.rememberQuietPrompt(prompt);
        a.tagSideMessage(i, 'command');
    }
    assert.equal(a.requiredStepsFor(4), 0);
    assert.deepEqual(chat.map(m => a.isSideMessage(m)), [false, false, true, true, false]);
    await a.bulkIndexChat();
    assert.deepEqual(store.turns.map(x => x.mesId), [0, 1, 4]);
    a.getSettings().recordDelay = 2;
    assert.equal(a.requiredStepsFor(4), 2);
    a.getSettings().qrMode = 'all';
    assert.equal(a.isSideMessage(chat[4]), true);
    a.getSettings().qrMode = 'keep';
    assert.equal(a.isSideMessage(chat[2]), false);
});

test('예전 자동사냥 #2~10을 골라 되살리고 범위 밖의 막간과 정상 기록은 그대로 둔다', async t => {
    const { a, chat, store, progress, calls } = await setup(t, 12);
    for (const m of chat.slice(2)) m.extra = { ...slash(), memoria_side: true };
    const range = { from: 0, to: 10, includeHidden: true };
    await a.bulkIndexChat(range);
    assert.equal(progress.at(-1), '기록 2/2 · 막간 · OOC 9개');
    const first = store.turns.map(x => x.id);
    const candidates = a.qrRecoveryCandidates(range);
    assert.equal(candidates.length, 9);
    await a.recoverQrReplies(range, candidates);
    assert.equal(progress.at(-1), '기록 9/9');
    assert.deepEqual(store.turns.map(x => x.mesId), Array.from({ length: 11 }, (_, i) => i));
    assert.deepEqual(store.turns.slice(0, 2).map(x => x.id), first);
    assert.equal(a.isSideMessage(chat[11]), true);
    assert.equal(a.qrRecoveryCandidates(range).length, 0);
    const before = calls();
    await a.bulkIndexChat(range);
    assert.equal(calls(), before);
});

test('QR 답 복구는 선택한 답만 바꾸고, 미완성·댓글·OOC·사용자·바뀐 원문은 건드리지 않는다', async t => {
    const { a, chat, store, calls } = await setup(t, 9);
    for (const m of chat.slice(1)) m.extra = { ...slash(), memoria_side: true };
    chat[3].is_system = true;
    chat[4].extra.memoria_ooc = true;
    chat[5].is_user = true;
    chat[6].extra.bg_reply = true;
    chat[7].extra.type = 'comment';
    delete chat[8].extra.model;
    const range = { from: 0, to: 8, includeHidden: false };
    const found = a.qrRecoveryCandidates(range);
    assert.deepEqual(found.map(r => r.i), [1, 2]);
    assert.deepEqual(a.qrRecoveryCandidates({ ...range, includeHidden: true }).map(r => r.i), [1, 2, 3]);
    chat[1].mes += '이후의 이야기.';
    await a.recoverQrReplies(range, found);
    assert.equal(calls(), 0);
    assert.ok(chat.slice(1).every(m => m.extra.memoria_side));
    await a.recoverQrReplies(range, [found[1]]);
    assert.deepEqual(store.turns.map(x => x.mesId), [2]);
    assert.equal(chat[1].extra.memoria_side, true);
    assert.equal(chat[2].extra.memoria_side, false);
});
