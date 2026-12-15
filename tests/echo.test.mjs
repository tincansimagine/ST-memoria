import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime, memory } from './runtime.mjs';

test('주입 뒤 반복·이름·스와이프는 강화하지 않고 직접 꺼낸 단서만 강화한다', async t => {
    const a = await runtime({ extra: ['scoreRecallUse','directRecallInput'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const s = a.getStore(), summary = 'mina kept the amber compass under a wooden table';
    const m = memory('m', { summary, entities: ['mina'], echoes: 9 });
    s.memories.push(m);
    const score = (user, reply = summary) => a.scoreRecallUse(s, ['m'], reply, user, 3);
    score(''); score('mina');
    assert.equal(m.importance, .5);
    assert.equal(m.userEchoes, undefined);
    score('amber compass'); score('mina amber compass');
    assert.equal(m.importance, .5);
    score('amber wooden compass'); score('amber wooden compass');
    assert.equal(m.importance, .52);
    assert.equal(m.userEchoes, 1);
    for (let i = 0; i < 4; i++) score('', 'the train arrived');
    assert.equal(m.importance, .5);
    a.context.chat.push({ mes: 'amber compass', is_user: true, extra: { model: 'slash command' } });
    assert.equal(a.directRecallInput(1), '');
});

test('최종 장부의 특성·마음은 해당 답에만 적용하고 다른 방향과 새 변화는 보존한다', async t => {
    const a = await runtime({ extra: ['shownEvidence','noteShown','skipRepeatedEvidence'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const s = a.getStore(), mes = { mes: '항구에서 기다렸다.' };
    a.context.chat.length = 0;
    a.context.chat.push(mes);
    const evidence = a.shownEvidence({ characters: [{name:'준', traits:['다정함','섬세함']}], feelings:[{from:'준',to:'진',now:'신뢰'}], minds:[{name:'준',lines:['그리움']}] }, '다정함 신뢰 그리움');
    a.noteShown(s, mes, 0, { evidence }, 1);
    const run = () => {
        const e = { characters:[{name:'준',traits:['다정함','섬세함']}], memories:[{kind:'impression',owner:'준',summary:'그리움'}] };
        const ties = { pivots:['진','민'].map(x=>({who:'준',with:x,way:'heart',now:'신뢰'})) };
        a.skipRepeatedEvidence(s, [{ mes, mesId:0 }], e, ties);
        return [e.characters[0].traits, e.memories.length, ties.pivots.length];
    };
    assert.deepEqual(run(), [['섬세함'],0,1]);
    mes.swipe_id = 1;
    assert.deepEqual(run(), [['다정함','섬세함'],1,2]);
});

test('한국어 직접 언급은 이름을 빼고 서로 다른 내용어 세 개를 확인한다', async t => {
    const a = await runtime({ extra: ['scoreRecallUse'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const s = a.getStore(), summary = '유진은 항구에서 은반지와 나침반을 발견했다.';
    const m = memory('kr', { summary, entities: ['유진'] });
    s.memories.push(m);
    a.scoreRecallUse(s, ['kr'], summary, '유진은 항구에서 나침반을 나침반을', 1);
    assert.equal(m.importance, .5);
    a.scoreRecallUse(s, ['kr'], summary, '항구에서 은반지와 나침반을 찾았지?', 2);
    assert.equal(m.importance, .52);
});
