import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime, memory } from './runtime.mjs';

async function setup(t) {
    const a = await runtime();
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const entities = ['서윤', '해원'];
    const s = a.getStore();
    s.characters = [...entities, '도현'].map(name => ({ name }));
    s.turnCounter = 118;
    s.turns = [{ turnIndex: 118, mesId: 118, summary: '서윤은 해원과의 첫 만남 날로 회귀하고 도현을 찾았다.' }];
    s.memories = ['해원이 우산을 들고 수선집에 들어와 서윤에게 지도를 건넸다.', '서윤이 해원에게 가는 길을 알려줬다.'].map((summary,i) => memory(String(i), { entities, summary, turnIndex:i+1, mesId:i }));
    return { a, s, get: async q => (await a.retrieveMemories(q, [])).trace.get('0')?.mode === 'opening' };
}

test('첫 만남과 다음 사건을 함께 찾고 회상 상한을 따른다', async t => {
    const {a} = await setup(t);
    const query = '서윤과 해원이 처음 만났을 때 무슨 일이 있었어?';
    assert.deepEqual((await a.retrieveMemories(query, [])).selected.map(m=>m.id), ['0','1']);
    a.getSettings().topK = 1;
    assert.deepEqual((await a.retrieveMemories(query, [])).selected.map(m=>m.id), ['0']);
});

test('회귀 직후 짧은 후속 입력에도 첫 사건을 싣고 두 턴 뒤 해제한다', async t => {
    const {a,s,get} = await setup(t);
    s.turns[0].rewind = true;
    const p = await a.buildPacketSections('그 뒤는?');
    assert.equal(p.publicRecall[0].id, '0');
    assert.match(a.renderPacket(p), /Opening scene reference/);
    s.turnCounter += 2;
    assert.equal(await get('그 뒤는?'), false);
});

test('장소가 맞는 진입 직전 회귀만 보강하고 다른 인물·평상시·숨긴 단서는 제외한다', async t => {
    const {s,get} = await setup(t);
    assert.equal(await get('서윤은 해원이 수선집에 들어오기 직전으로 회귀했다'), true);
    assert.equal(await get('서윤은 해원이 도서관에 들어오기 직전으로 회귀했다'), false);
    assert.equal(await get('서윤과 해원이 수선집에 들어갔다'), false);
    assert.equal(await get('서윤과 도현의 첫 만남'), false);
    s.recallMute = ['우산'];
    assert.equal(await get('서윤과 해원의 첫 만남'), false);
    s.recallMute = [];
    s.memories[0].visibility = 'private';
    assert.equal(await get('서윤과 해원의 첫 만남'), false);
});
