import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime } from './runtime.mjs';

test('사건 저장과 회상에서 근거가 있는 의미만 붙이고 짧은 출력에선 뺀다', async t => {
    const a = await runtime({ extra: ['commitTurns', 'formatMemoryLine'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    a.getSettings().storyClock = false;
    const basis = '도현은 처음으로 하린을 믿었다.';
    a.context.chat.push({ name: '도현', mes: '하린이 밤새 곁을 지켰다. ' + basis });
    a.llm = () => JSON.stringify({ digest: basis, memories: [{ kind: 'event', summary: '하린이 밤새 곁을 지켰다.', importance: .9,
        entities: ['도현'], meaning: '도현에게 첫 신뢰', forWhom: '도현', basis }] });
    await a.commitTurns([0]);
    const m = a.getStore().memories.find(x => x.meaning);
    assert.ok(m);
    assert.match(a.formatMemoryLine(m, true), /도현에게 첫 신뢰/);
    assert.doesNotMatch(a.formatMemoryLine(m, false), /첫 신뢰/);
});
