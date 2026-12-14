import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime } from './runtime.mjs';

test('원문과 맞춘 꾸민 물음은 오답 카드에만 남고 서고와 누락 목록에는 들어가지 않는다', async t => {
    const a = await runtime({ extra: ['sweepForgotten', 'forgotHtml'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const store = a.getStore(), chat = a.context.chat;
    a.getSettings().autoHide = false;
    const proof = '도현이 파란 우산을 건넸다.';
    chat.push({ mes: proof }, ...Array.from({ length: 50 }, () => ({ mes: '집에 돌아왔다.' })));
    store.turns.push({ turnIndex: ++store.turnCounter, mesId: 0, summary: proof });
    const replies = [
        { facts: [{ scene: 'S1', fact: proof, ask: '도현이 뭘 건넸지?', trap: '도현이 빨간 우산을 줬지?', proof }] },
        { replies: [{ id: 'A1', said: proof }, { id: 'A2', said: '응, 빨간 우산.' }] },
        { judgments: [{ id: 'A1', held: 'kept' }, { id: 'A2', held: 'wrong' }] },
    ];
    let calls = 0;
    a.llm = () => JSON.stringify(replies[calls++]);
    await a.sweepForgotten();
    assert.equal(calls, 3);
    assert.equal(store.forgot.holes.length, 0);
    assert.equal(store.memories.length, 0);
    assert.equal(store.forgot.quiz.errors[0].proof, proof);
    assert.match(a.forgotHtml(store, a.getSettings()), /기억 1\/1 · 꾸민 물음 0\/1 안 넘어감/);
});
