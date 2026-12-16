import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime } from './runtime.mjs';

const reply = '*창밖으로 빗소리가 들렸다.* 서윤은 식은 찻잔을 내려놓고 "오늘은 연락하지 말라고 했잖아"라며 해원을 바라보았다.<br><div class="status">📍 서재 · 밤 11시</div>';

test('서식이 바뀌거나 한 덩어리로 합쳐도 원문은 보인 것으로 본다', async t => {
    const a = await runtime({ extra: ['chatVisibleIn'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const recent = [{ mes: reply }];
    // 정규식이 별표 · 따옴표 · 상태창을 바꾸고, 프리셋이 대화를 user 하나로 합친 경우
    const altered = '창밖으로 빗소리가 들렸다. 서윤은 식은 찻잔을 내려놓고 「오늘은 연락하지 말라고 했잖아」라며 해원을 바라보았다.';
    assert.equal(a.chatVisibleIn(recent, [{ role: 'system', content: 'rules' }, { role: 'user', content: `<chat>\n${altered}\n</chat>` }]), true);
    assert.equal(a.chatVisibleIn(recent, [{ role: 'user', content: [{ type: 'text', text: reply }] }]), true);
    assert.equal(a.chatVisibleIn(recent, [{ role: 'assistant', content: '...' }]), true);
    // 사서 호출처럼 원문이 없는 프롬프트
    assert.equal(a.chatVisibleIn(recent, [{ role: 'system', content: 'You are an archivist.' }, { role: 'user', content: '[t72] 서윤이 해원에게 연락을 끊자고 했다.' }]), false);
    assert.equal(a.chatVisibleIn([{ mes: '응.' }], [{ role: 'user', content: 'x' }]), null);
});
