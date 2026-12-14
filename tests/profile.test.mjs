import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime } from './runtime.mjs';

test('갑작스러운 반전으로 인물 바탕과 특성을 덮지 않는다', async t => {
    const a = await runtime({ extra: ['commitTurns'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    Object.assign(a.getSettings(), { storyClock: false, characterTracking: true });
    const s = a.getStore();
    a.context.chat.push({ name: '도현', mes: '도현은 우산을 건넸다.' }, { name: '도현', mes: '도현이 말했다. 사실 다 연기였다.' });
    const cast = [{ name: '도현', core: '다정한 사람', traits: ['친절'] }];
    a.llm = () => JSON.stringify({ digest: '도현이 우산을 건넸다.', cast });
    await a.commitTurns([0]);
    a.llm = () => JSON.stringify({ digest: '도현이 연기였다고 말했다.', cast: [{ name: '도현', core: '냉혹', reversal: '다 연기였다', traits: ['냉혹'] }] });
    await a.commitTurns([1]);
    assert.equal(s.characters[0].core, '다정한 사람');
    assert.deepEqual(s.characters[0].traits, ['친절']);
    assert.equal(s.turns[1].claims[0].text, '다 연기였다');
});
