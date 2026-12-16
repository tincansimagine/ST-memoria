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
    assert.equal(a.chatVisibleIn(recent, [{ role: 'assistant', content: '...' }]), false);
    // 사서 호출처럼 원문이 없는 프롬프트
    assert.equal(a.chatVisibleIn(recent, [{ role: 'system', content: 'You are an archivist.' }, { role: 'user', content: '[t72] 서윤이 해원에게 연락을 끊자고 했다.' }]), false);
    assert.equal(a.chatVisibleIn([{ mes: '응.' }], [{ role: 'user', content: 'x' }]), null);
});

test('문장 부호 변경·번역·보조 요청이 겹쳐도 부족 팝업을 띄우지 않는다', async t => {
    const a = await runtime({ extra: ['chatVisibleIn','setChatGenerating','hideBannedPhrases','noteChatCoverage'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    a.context.chat.length = 0;
    const mes = '그는 “기다려.”라고 말했다. “어디로 가?” “아직 몰라.” 그녀가 모자를 썼다. “밖에 비가 와.” “응.” 문이 닫혔다.';
    a.context.chat.push({ mes });
    assert.equal(a.chatVisibleIn([{mes}], [{content:mes.replace(/[.?]/g,'')}]),true);
    a.getSettings().enabled = true;
    const calls = [];
    const old = globalThis.toastr;
    globalThis.toastr = new Proxy({}, {get: (_, k) => () => calls.push(k)});
    t.after(() => { globalThis.toastr = old; });
    const data = {chat:[{role:'system',content:`<memoria_ledger>${mes}</memoria_ledger>`},{role:'user',content:'The door closed.'}]};
    const before = JSON.stringify(data);
    for (let i=0;i<3;i++) {
        a.setChatGenerating(true,'normal');
        a.hideBannedPhrases({chat:[{role:'user',content:'summarize'}]});
        assert.equal(a.noteChatCoverage({ ...data, dryRun: true }), undefined);
        assert.equal(a.noteChatCoverage(data), i === 0 ? true : undefined);
        a.hideBannedPhrases(data);
        a.hideBannedPhrases(data);
        a.setChatGenerating(false);
    }
    assert.deepEqual(calls,[]);
    assert.equal(JSON.stringify(data),before);
});

test('추천 예산을 넘는 계산 결과는 예상치로만 표시한다', async t => {
    const a = await runtime({extra:['fitEstimate']});
    t.after(() => rmSync(a.dir,{recursive:true,force:true}));
    const text = a.fitEstimate({level:'short',values:{keepTurns:8,tokenBudget:9000}});
    assert.match(text,/예상/);
    assert.doesNotMatch(text,/모자라요|줄여 주세요|부족/);
});
