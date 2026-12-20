import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime, memory } from './runtime.mjs';

async function scene(t) {
    const a = await runtime({ extra: ['buildPacketWithinBudget'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const s = a.getStore();
    s.turnCounter = 1200;
    s.characters = ['서윤', '해원', '하진'].map(name => ({ name }));
    const add = (id, turnIndex, summary, extra = {}) => s.memories.push(memory(id, {
        turnIndex, mesId: turnIndex, summary, entities: ['서윤', '해원'], ...extra,
    }));
    add('visit', 231, '서윤과 해원이 수선집에서 은색 나침반을 맡겼다.', {
        importance: 0.1, tags: ['episode_raw'], excerpt: '원문 전체를 그대로 넣지 않는다.',
    });
    for (let i = 0; i < 90; i++) add('recent' + i, 1000 + i, '서윤과 해원이 수선집에서 커피를 마셨다.');
    Object.assign(a.getSettings(), { topK: 1, tokenBudget: 2000, splitInjection: false });
    const ask = async q => {
        a.context.chat.splice(0, Infinity, { is_user: true, mes: q });
        return a.buildPacketSections(q);
    };
    return { a, s, ask, add };
}

test('오래된 사건을 한 칸 안에 남기고 회귀한 시점과 그 뒤 일을 구별한다', async t => {
    const { a, ask } = await scene(t);
    const q = '수선집에서 나침반을 맡기기 직전으로 회귀했다.';
    const p = await ask(q);
    assert.equal(p.trace.get('visit')?.mode, 'episode');
    assert.deepEqual(p.publicRecall.map(m => m.id), ['visit']);
    const packet = await a.buildPacketWithinBudget(q);
    assert.ok(packet.tokens <= 2000);
    assert.match(packet.text, /나침반/);
    assert.match(packet.text, /point of return/);
    assert.doesNotMatch(packet.text, /원문 전체/);
    assert.ok(packet.ids.includes('visit'));
    a.getSettings().ledgerOff = ['recall'];
    assert.doesNotMatch(a.renderPacket(await ask(q)), /point of return/);
});

test('같은 사건의 반복 회상보다 당시 기록을 우선하고 모호할 때는 강제하지 않는다', async t => {
    const { ask, add } = await scene(t);
    const q = '나침반 기억나?';
    add('later', 900, '이전 시간선 수선집에서 나침반을 본 기억을 되찾았다.');
    const p = await ask('수선집에서 나침반을 맡겼던 일 기억해?');
    assert.equal(p.publicRecall[0]?.id, 'visit');
    assert.notEqual((await ask(q)).trace.get('visit')?.mode, 'episode');
    assert.notEqual((await ask('수선집에 가자.')).trace.get('visit')?.mode, 'episode');
});

test('일반 회귀 직후 짧은 후속 질문만 보강하고 다른 화제에는 끼우지 않는다', async t => {
    const { ask, s } = await scene(t);
    s.turns = [{ turnIndex: 1200, mesId: 1200, rewind: true, summary: '수선집에서 나침반을 맡기기 직전으로 회귀했다.' }];
    assert.equal((await ask('그 뒤는?')).trace.get('visit')?.mode, 'episode');
    assert.notEqual((await ask('오늘 뭐 먹을까?')).trace.get('visit')?.mode, 'episode');
});

test('비공개·비활성·오해·금지 단어·인물이 다른 사건은 보강하지 않는다', async t => {
    const { ask, s } = await scene(t);
    const original = s.memories[0];
    for (const flag of [{visibility:'private'}, {disabled:true}, {misbelief:true}, {retired:true}, {entities:['하진']}, {trigger:'only-on-command'}]) {
        s.memories[0] = { ...original, ...flag };
        const p = await ask('서윤이 수선집에서 나침반을 맡겼던 일 기억해?');
        assert.notEqual(p.trace.get('visit')?.mode, 'episode', JSON.stringify(flag));
    }
    s.memories[0] = original;
    s.recallMute = ['나침반'];
    assert.equal((await ask('나침반 기억나?')).publicRecall.some(m => m.id === 'visit'), false);
});

test('현재 상태 질문, 회상 다듬기 끄기, 인물이 다른 조합에는 우선권을 주지 않는다', async t => {
    const { a, ask } = await scene(t);
    for (const q of ['수선집의 나침반은 지금 어디 있더라?', '서윤과 하진이 수선집에서 나침반을 맡긴 날 기억나?']) {
        assert.notEqual((await ask(q)).trace.get('visit')?.mode, 'episode');
    }
    a.getSettings().recallTune = false;
    assert.notEqual((await ask('수선집에 맡겼던 나침반 기억나?')).trace.get('visit')?.mode, 'episode');
});

test('첫 장면 이후에 처음 등장한 두 사람도 명시된 첫 만남을 찾는다', async t => {
    const { ask, add } = await scene(t);
    add('late', 540, '해원과 하진이 도서관에서 처음 만났다.', { entities: ['해원', '하진'] });
    const p = await ask('해원과 하진의 첫 만남 기억나?');
    assert.equal(p.publicRecall[0]?.id, 'late');
    assert.equal(p.trace.get('late')?.mode, 'opening');
});
