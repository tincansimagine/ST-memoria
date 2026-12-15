import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime, memory } from './runtime.mjs';

test('한 번에 고치기는 선택한 수정만 적용하고 중복·비밀·바뀐 원문을 건너뛴다', async t => {
    const a = await runtime({ extra: ['planForgotten', 'applyForgotten'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const s = a.getStore();
    a.context.chat.push({ mes: '역에서 만났다.' }, { mes: '다시 만났다.' });
    const m = memory('a', { summary: '집에서 만났다.' });
    s.memories.push(m);
    const h = { turn: 1, to: 0, cause: 'unfiled', fact: '역에서 만났다.' };
    s.forgot = { holes: [h, { ...h }, { ...h, kind: 'secret' }, { ...h, to: 1, fact: '재회' },
        { ...h, cause: 'misread', src: { kind: 'memory', id: 'a' }, fact: '공원에서 만났다.' }] };
    const rows = a.planForgotten(s);
    assert.equal(rows.length, 4);
    a.context.chat[1].mes = '변경';
    assert.equal(await a.applyForgotten(s, rows.slice(0, 3)), 1);
    assert.equal(m.summary, '집에서 만났다.');
    assert.equal(await a.applyForgotten(s, rows), 1);
    assert.equal(m.summary, '공원에서 만났다.');
    assert.equal(s.memories.length, 2);
});

test('긴 원문은 양끝만 보여 주고 짧은 원문과 이모지는 그대로 둔다', async t => {
    const a = await runtime({ extra: ['reviewExcerpt'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    assert.equal(a.reviewExcerpt('첫 줄\n끝 줄'), '첫 줄\n끝 줄');
    const head = '가'.repeat(299) + '🌙', tail = '끝'.repeat(300);
    assert.equal(a.reviewExcerpt(head + '중간'.repeat(7000) + tail), head + '\n… 중간 생략 …\n' + tail);
});
