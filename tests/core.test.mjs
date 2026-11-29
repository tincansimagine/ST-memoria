// Memoria — Copyright (c) 2026 tincansimagine. All rights reserved.
// 수정 · 재배포 · 재업로드 금지. 허락 범위는 LICENSE 참고.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime, memory } from './runtime.mjs';

async function app() {
    const a = await runtime();
    a.getStore();
    return a;
}

test('extraction keeps only real spoken lines, sized feelings, and who knows a secret', async () => {
    const a = await app();
    const reply = '아리아는 문을 반만 열었다. "늦었네요." 그녀는 열쇠를 건넸다.';
    const out = a.run('sanitizeExtraction')({
        digest: '아리아가 열쇠를 맡겼다.', weight: 0.8,
        memories: [{ kind: 'secret', summary: '아리아는 편지를 숨겼다', visibility: 'secret', owner: '아리아', known_by: ['보라', ''] }],
        bonds: [{ from: '아리아', to: '여행자', stage: '마지못한 신뢰', basis: '열쇠를 맡겼다', calls: 'null', unsaid: '' },
            { from: '아리아', to: '아리아', stage: '자기 자신' }, { from: '아리아', to: '보라' }],
        cast: [{ name: '아리아', core: '약속을 무겁게 여긴다', line: '"늦었네요."', growth: 'n/a', voice: '짧은 존댓말' },
            { name: '보라', line: '지어낸 대사입니다' }],
        settled: ['p1', { tag: 'P2', how: '편지를 읽어 주었다' }],
    }, '문을 두드렸다.', reply);
    assert.deepEqual(JSON.parse(JSON.stringify(out.bonds)), [{ from: '아리아', to: '여행자', stage: '마지못한 신뢰', basis: '열쇠를 맡겼다', calls: '', unsaid: '' }]);
    assert.equal(out.characters[0].line, '늦었네요.');
    assert.equal(out.characters[0].growth, null);
    assert.equal(out.characters[1].line, null, 'an invented line is dropped');
    assert.deepEqual([...out.memories[0].knowers], ['보라']);
    assert.deepEqual([...out.settledPledges], ['p1', 'p2']);
    assert.equal(out.settledHow.p2, '편지를 읽어 주었다');
});

test('core characterization is written once; growth and lines accumulate and roll back with their turn', async () => {
    const a = await app();
    const store = a.getStore();
    const upsert = a.run('upsertCharacter');
    upsert(store, { name: '아리아', core: '약속을 무겁게 여긴다', line: '늦었네요.', traits: [] }, 1);
    upsert(store, { name: '아리아', core: '사실은 수다스럽다', line: '가지 마세요.', growth: '반지를 받은 뒤 날짜를 먼저 묻는다', traits: [] }, 2);
    const card = store.characters[0];
    assert.equal(card.core, '약속을 무겁게 여긴다', 'a later scene cannot rewrite the core');
    assert.deepEqual([...card.lines.map(l => l.text)], ['늦었네요.', '가지 마세요.']);
    assert.equal(card.growth.length, 1);

    a.removeDerivedForTurn(store, 2);
    assert.deepEqual([...card.lines.map(l => l.text)], ['늦었네요.']);
    assert.equal(card.growth.length, 0);
    assert.equal(card.core, '약속을 무겁게 여긴다');
    a.removeDerivedForTurn(store, 1);
    assert.equal(card.core, null, 'the core goes with the turn that wrote it');
});

test('the player character gets no voice samples outside novel mode; locked cards keep their core', async () => {
    const a = await app();
    const store = a.getStore();
    const upsert = a.run('upsertCharacter');
    upsert(store, { name: '여행자', line: '안녕하세요.', traits: [] }, 1);
    assert.equal(store.characters[0].lines.length, 0);
    upsert(store, { name: '보라', traits: [] }, 1);
    store.characters[1].locked = true;
    upsert(store, { name: '보라', core: '새로 쓴 캐해', line: '오랜만이야.', traits: [] }, 2);
    assert.equal(store.characters[1].core ?? null, null);
    assert.deepEqual([...store.characters[1].lines.map(l => l.text)], ['오랜만이야.'], 'samples are evidence, not profile');
});

test('a bond keeps its path, folds rewordings into one step, and steps back when a turn is rolled back', async () => {
    const a = await app();
    const store = a.getStore();
    const upsert = a.run('upsertBond');
    const line = a.run('formatBondLine');
    upsert(store, { from: '아리아', to: '여행자', stage: '경계', basis: '문을 반만 열었다', calls: '손님' }, 1);
    upsert(store, { from: '아리아', to: '여행자', stage: '경계', basis: '', calls: '' }, 2);
    assert.equal(store.bonds[0].log.length, 1, 'restating the same stage files nothing');
    upsert(store, { from: '아리아', to: '여행자', stage: '마지못한 신뢰', basis: '열쇠를 맡겼다', calls: '' }, 10);
    upsert(store, { from: '아리아', to: '여행자', stage: '떠나보내기 싫음', basis: '반지를 받았다', calls: '', unsaid: '가지 말라는 말' }, 20);
    assert.equal(store.bonds.length, 1);
    assert.equal(store.bonds[0].log.at(-1).calls, '손님', 'an omitted address is inherited, not erased');
    assert.match(line(store.bonds[0]), /아리아 → 여행자: 떠나보내기 싫음 \| shown by: 반지를 받았다 \| calls them: 손님 \| unsaid: 가지 말라는 말 \| path: 경계 → 마지못한 신뢰 → now/);

    // 몇 턴 안에 말만 바꿔 다시 적은 것은 새 계단이 아니다
    upsert(store, { from: '아리아', to: '여행자', stage: '붙잡고 싶은 사람', basis: '소매를 잡았다' }, 22);
    assert.equal(store.bonds[0].log.length, 3, 'a quick rewording refines the current step');
    assert.equal(store.bonds[0].log.at(-1).stage, '붙잡고 싶은 사람');
    a.removeDerivedForTurn(store, 22);
    assert.equal(store.bonds[0].log.at(-1).stage, '떠나보내기 싫음', 'rolling back restores the wording it replaced');

    a.removeDerivedForTurn(store, 20);
    assert.equal(store.bonds[0].log.at(-1).stage, '마지못한 신뢰');
    a.removeDerivedForTurn(store, 10);
    a.removeDerivedForTurn(store, 1);
    assert.equal(store.bonds.length, 0);
    assert.equal(upsert(store, { from: '아리아', to: '아리아', stage: 'x' }, 1), null);

    // 이미 잘게 쌓인 계단은 불러올 때 한 번 접힌다
    const row = { from: 'A', to: 'B', log: [{ turn: 3, stage: '흥미와 낯선 유화' }, { turn: 4, stage: '노골적인 호기심과 은근한 스킨십' }, { turn: 5, stage: '짓궂은 스킨십과 은근한 배려' }, { turn: 40, stage: '연인' }] };
    assert.equal(a.run('compactBondLog')(row), true);
    assert.deepEqual([...row.log.map(e => e.stage)], ['짓궂은 스킨십과 은근한 배려', '연인']);
});

test('a secret reaches the people listed as knowing it, and the ledger says who they are', async () => {
    const a = await app();
    const store = a.getStore();
    store.turnCounter = 10;
    store.memories.push(memory('s1', { kind: 'secret', summary: '등대 창고 열쇠는 우물 아래에 있다', visibility: 'secret', owner: '보라', knowers: ['아리아'], pinned: true }));
    store.memories.push(memory('s2', { kind: 'secret', summary: '보라만 아는 다른 비밀', visibility: 'secret', owner: '보라', pinned: true }));
    const packet = (await a.buildPacketWithinBudget('열쇠', null)).text;
    assert.match(packet, /\[secret:보라 · also known to 아리아\] 등대 창고 열쇠/);
    assert.doesNotMatch(packet, /보라만 아는 다른 비밀/);
    assert.match(packet, /1 more entries sealed/);
});

test('banned phrases are scrubbed from the ledger and a quote containing one is dropped whole', async () => {
    const a = await app();
    const store = a.getStore();
    store.turnCounter = 10;
    a.getSettings().bannedPhrases = '나지막이\n입꼬리가 미세하게';
    store.worldRules.push({ id: 'r1', scope: 'world', key: 'habit', value: '아리아는 나지막이 웃는다', turnIndex: 1 });
    store.memories.push(memory('m1', { summary: '아리아가 등대 계단에서 웃었다', excerpt: '입꼬리가 미세하게 올라갔다', pinned: true }));
    store.memories.push(memory('m2', { summary: '아리아가 약속을 했다', excerpt: '꼭 돌아와요', pinned: true }));
    const packet = (await a.buildPacketWithinBudget('등대', null)).text;
    assert.doesNotMatch(packet, /나지막이|입꼬리가 미세하게/);
    assert.match(packet, /habit = 아리아는 웃는다/);
    assert.match(packet, /"꼭 돌아와요"/);
    a.getSettings().banTell = true;
    assert.match((await a.buildPacketWithinBudget('등대', null)).text, /Overused phrasings — do not write these in the reply: 입꼬리가 미세하게 · 나지막이/);
    a.getSettings().recallQuotes = false;
    assert.doesNotMatch((await a.buildPacketWithinBudget('등대', null)).text, /"꼭 돌아와요"/);
});

test('split injection freezes the stable block and carries changes as updates until it must be rewritten', async () => {
    const a = await app();
    const store = a.getStore();
    const settings = a.getSettings();
    settings.splitInjection = true;
    store.turnCounter = 10;
    store.worldRules.push({ id: 'r1', scope: 'world', key: 'lighthouse', value: '등대는 귀환을 알린다', turnIndex: 1 });
    store.memories.push(memory('m1', { summary: '아리아가 반지를 받았다', pinned: true }));

    const first = await a.buildPacketWithinBudget('반지', null);
    assert.ok(first.stableText.startsWith('<memoria_ledger>'));
    assert.match(first.stableText, /lighthouse = 등대는 귀환을 알린다/);
    assert.doesNotMatch(first.stableText, /## Recalled Moments/);
    assert.match(first.nowText, /^<memoria_now>[\s\S]*## Recalled Moments[\s\S]*<\/memoria_now>$/);
    assert.equal(first.diagnostics.split.refreshed, true);

    store.memories.push(memory('m2', { summary: '아리아가 편지를 숨겼다', pinned: true }));
    const second = await a.buildPacketWithinBudget('편지', null);
    assert.equal(second.stableText, first.stableText, 'new recall does not touch the cached block');
    assert.equal(second.diagnostics.split.refreshed, false);

    store.worldRules[0].value = '등대는 꺼졌다';
    store.worldRules.push({ id: 'r2', scope: 'world', key: 'harbor', value: '항구는 닫혔다', turnIndex: 10 });
    const third = await a.buildPacketWithinBudget('편지', null);
    assert.equal(third.stableText, first.stableText);
    assert.match(third.nowText, /## Archive Updates[\s\S]*- \[Canon\] \(world\) lighthouse = 등대는 꺼졌다[\s\S]*- \[Canon\] \(world\) harbor = 항구는 닫혔다/);

    store.worldRules.shift();
    const fourth = await a.buildPacketWithinBudget('편지', null);
    assert.notEqual(fourth.stableText, first.stableText, 'a removed entry forces a fresh block');
    assert.doesNotMatch(fourth.stableText, /lighthouse/);
    assert.doesNotMatch(fourth.nowText, /Archive Updates/);

    await a.updateInjection();
    const [stableCall, nowCall] = a.prompts.slice(-2);
    assert.equal(stableCall[0], 'memoria_archive');
    assert.equal(stableCall[1], fourth.stableText);
    assert.equal(nowCall[0], 'memoria_ledger');
    assert.ok(nowCall[1].startsWith('<memoria_now>'));

    settings.splitInjection = false;
    await a.updateInjection();
    const [stableOff, whole] = a.prompts.slice(-2);
    assert.equal(stableOff[1], '', 'the stable slot is cleared when the mode is turned off');
    assert.match(whole[1], /^<memoria_ledger>[\s\S]*## Recalled Moments/);
});

test('recall wait: a slow embedding call is abandoned and the reply is not held hostage', async () => {
    const a = await app();
    const never = () => new Promise(() => {});
    a.run('recallDeadlineAt = Date.now() + 30; recallTimedOut = false;');
    const began = Date.now();
    assert.equal(await a.run('withinRecallWait')(never, 'fallback'), 'fallback');
    assert.ok(Date.now() - began < 1000);
    assert.equal(a.run('recallTimedOut'), true);
    // 채팅을 열기만 했을 때(이미 지난 상한)는 네트워크를 아예 부르지 않는다
    let called = false;
    a.run('recallDeadlineAt = 1;');
    assert.equal(await a.run('withinRecallWait')(() => { called = true; return Promise.resolve('x'); }, null), null);
    assert.equal(called, false);
    a.run('recallDeadlineAt = 0;');
    assert.equal(await a.run('withinRecallWait')(() => Promise.resolve('x'), null), 'x');
});

test('default prompts carry the new shelves, and a customised prompt survives the revision', async () => {
    const a = await app();
    const prompts = a.getSettings().prompts;
    assert.match(prompts.archivist, /THE SIX SHELVES[\s\S]*bonds —[\s\S]*PEOPLE STAY THEMSELVES[\s\S]*"known_by"[\s\S]*"bonds":\[/);
    assert.match(prompts.chunk, /WHEN:[\s\S]*PLOT:[\s\S]*★/);
    assert.match(prompts.arc, /never flatten or reinterpret a personality/);

    const b = await runtime();
    b.context.extension_settings.memoria = { ...JSON.parse(JSON.stringify(a.getSettings())), promptRev: 22, prompts: { ...prompts, archivist: '내가 직접 쓴 사서 프롬프트' } };
    const migrated = b.getSettings();
    assert.equal(migrated.prompts.archivist, '내가 직접 쓴 사서 프롬프트');
    assert.equal(migrated.promptOutdated.archivist, a.getSettings().promptRev);
    assert.equal(migrated.prompts.chunk, prompts.chunk);
});

test('summary sanitiser keeps the WHEN line and still cuts a continued scene', async () => {
    const a = await app();
    const clean = a.run('sanitizeRecordOutput');
    const out = clean('WHEN: 3일째 저녁 · 항구\nPLOT:\n- 아리아가 열쇠를 맡겼다.\nSHIFTS: 아리아 → 여행자: 마지못한 신뢰\n\n***\n\n아리아는 창밖을 보았다. 바람이 불었다. 그녀는 오래 서 있었다.');
    assert.match(out, /^WHEN: 3일째 저녁 · 항구\nPLOT:\n- 아리아가 열쇠를 맡겼다\.\nSHIFTS:/);
    assert.doesNotMatch(out, /창밖/);
    assert.equal(a.run('digestTag')({ turnIndex: 5, importance: 0.9, when: '3일째 저녁', where: '항구' }), 't5 ★ · 3일째 저녁 · 항구');
});

test('a recorded turn files bonds, voice samples and scene stamp end to end, and waits while a reply is generating', async () => {
    const a = await app();
    const reply = '아리아는 문을 반만 열었다. "늦었네요." 그녀는 한참 망설이다 창고 열쇠를 여행자의 손에 쥐여 주었다.';
    a.context.chat.push({ is_user: true, mes: '등대 문을 두드린다.', name: '여행자' }, { is_user: false, mes: reply, name: '아리아' });
    let calls = 0;
    a.context.generateRaw = async ({ prompt }) => {
        calls++;
        assert.match(prompt[0].content, /The cast shelf is empty/);
        return JSON.stringify({
            digest: '아리아가 망설이다 여행자에게 창고 열쇠를 맡겼다.', weight: 0.8, time_passed: '0', clock: { day: 1 },
            memories: [{ kind: 'event', summary: '아리아가 여행자에게 창고 열쇠를 맡겼다', importance: 0.7, entities: ['아리아', '여행자'], visibility: 'public' }],
            status: [{ entity: 'scene', slot: 'location', value: '등대 현관' }, { entity: 'scene', slot: 'date', value: '3일째' }, { entity: 'scene', slot: 'present', value: '아리아, 여행자' }],
            bonds: [{ from: '아리아', to: '여행자', stage: '마지못한 신뢰', basis: '창고 열쇠를 맡겼다', calls: '손님' }],
            cast: [{ name: '아리아', core: '약속을 무겁게 여긴다', voice: '짧은 존댓말', line: '늦었네요.', traits: [] }],
        });
    };
    // 답변 생성 중에는 기록을 시작하지 않는다
    a.run('setChatGenerating(true, "normal")');
    const pending = a.run('commitTurn')(1, { silent: true });
    await new Promise(r => setTimeout(r, 60));
    assert.equal(calls, 0);
    a.run('setChatGenerating(false)');
    assert.equal(await pending, true);
    assert.equal(calls, 1);

    const store = a.getStore();
    assert.equal(store.turns[0].when, '3일째');
    assert.equal(store.turns[0].where, '등대 현관');
    assert.equal(store.bonds[0].log[0].stage, '마지못한 신뢰');
    assert.equal(store.characters[0].core, '약속을 무겁게 여긴다');
    assert.equal(store.characters[0].lines[0].text, '늦었네요.');
    assert.ok(a.run('activityLog').list().some(r => r.kind === 'defer'));

    const packet = (await a.buildPacketWithinBudget('열쇠', null)).text;
    assert.match(packet, /## Bonds[\s\S]*아리아 → 여행자: 마지못한 신뢰/);
    assert.match(packet, /## Scene Now — place: 등대 현관 · date: 3일째 · present: 아리아, 여행자/);
    assert.match(packet, /## Voices[\s\S]*- 아리아: "늦었네요\."/);

    // 다른 확장이 화면만 다시 그렸으면 아무 일도 없고, 본문이 바뀌었으면 그 턴을 다시 기록한다
    assert.equal(store.turns[0].mesHash, a.mesHashOf(a.context.chat[1]));
    a.invalidateTurnByMesId(1);
    assert.equal(store.bonds.length, 0, 'the bond filed by that turn goes with it');
});

test('the latest status bar is carried into Scene Now and stamps the turn; side pieces are ignored', async () => {
    const a = await app();
    const store = a.getStore();
    a.context.chat.push(
        { is_user: true, mes: '문을 연다.', name: '여행자' },
        { is_user: false, mes: '[ 오후 8:15 · 12월 9일 (목) · 호그와트 → 병동 · 눈발, -1°C ]\n\n병동은 조용했다.', name: '아리아' },
        { is_user: false, mes: '[ 오전 9:00 · 1월 1일 · 퀴즈쇼 스튜디오 · 맑음 ]\n\n오늘의 퀴즈!', name: '아리아', extra: { memoria_side: true } },
    );
    store.memories.push(memory('m1', { summary: '병동에 도착했다', pinned: true }));
    store.turnCounter = 5;
    const packet = (await a.buildPacketWithinBudget('병동', null)).text;
    assert.match(packet, /## Scene Now — latest status bar: 오후 8:15 12월 9일 \(목\) · 호그와트 → 병동 · 눈발, -1°C/);
    assert.doesNotMatch(packet, /퀴즈쇼/);
    assert.equal(a.run('statusTrail')().length, 1);
    a.getSettings().statusMode = 'off';
    assert.doesNotMatch((await a.buildPacketWithinBudget('병동', null)).text, /latest status bar/);
});

test('QR results are sorted into side pieces by the pause wording of their prompt, and never recorded', async () => {
    const a = await app();
    const tag = a.run('tagSideMessage');
    a.context.chat.push(
        { is_user: true, mes: '안녕', name: '여행자' },
        { is_user: false, mes: '오늘의 운세: 뜻밖의 손님이 찾아옵니다. 행운의 색은 은색.', name: '아리아', extra: { model: 'slash command' } },
        { is_user: false, mes: '사흘 뒤, 그는 다시 그 문 앞에 섰다. 바람이 차가웠다.', name: '아리아', extra: { model: 'slash command' } },
        { is_user: true, mes: '<System>Pause the roleplay. Quiz time.</System>', name: '여행자' },
        { is_user: false, mes: '퀴즈! 등대는 몇 층일까요? 정답을 맞혀 보세요.', name: '아리아' },
    );
    a.run('quietAsk = { says: "<System>STOP the role-play and write a horoscope</System>", when: Date.now() }');
    assert.equal(tag(1, 'command'), true);
    a.run('quietAsk = { says: "Skip three days ahead and continue the scene.", when: Date.now() }');
    assert.equal(tag(2, 'command'), false, 'a scene-skip QR is story');
    assert.equal(tag(4, 'normal'), true, 'the reply to a pause message is a side piece');
    assert.equal(a.context.chat[3].extra.memoria_side, true);
    let calls = 0;
    a.context.generateRaw = async () => { calls++; return '{}'; };
    assert.equal(await a.run('commitTurn')(1, {}), false);
    assert.equal(calls, 0);
    a.getSettings().qrMode = 'keep';
    assert.equal(a.run('isSideMessage')(a.context.chat[1]), false);
});

test('reply check keeps only warnings that quote the reply, and drops them when the text changes', async () => {
    const a = await app();
    a.getSettings().replyCheck = true;
    const reply = '아리아는 차갑게 식은 콜라를 한 모금 마셨다. 창밖으로 눈이 내렸다. 그녀는 말이 없었다.';
    a.context.chat.push(
        { is_user: false, mes: '아리아는 김이 나는 커피를 두 손으로 감쌌다.', name: '아리아' },
        { is_user: true, mes: '창밖을 본다.', name: '여행자' },
        { is_user: false, mes: reply, name: '아리아' },
    );
    let seen = '';
    a.context.generateRaw = async ({ prompt, systemPrompt }) => {
        seen = prompt[0].content;
        assert.match(systemPrompt, /newest source wins/);
        return JSON.stringify({ issues: [
            { quote: '차갑게 식은 콜라를 한 모금', evidence: '김이 나는 커피를 두 손으로 감쌌다', source: '#0', problem: '커피가 콜라로 바뀌었어요' },
            { quote: '없는 인용', evidence: 'x', problem: '지어낸 경고' },
        ] });
    };
    await a.run('checkReply')(2);
    assert.match(seen, /<recent_messages>[\s\S]*\[#0\] 아리아: 아리아는 김이 나는 커피/);
    const mes = a.context.chat[2];
    assert.equal(mes.extra.memoria_check.issues.length, 1);
    assert.equal(a.run('checkOf')(mes).issues[0].problem, '커피가 콜라로 바뀌었어요');
    mes.mes = '아리아는 따뜻한 커피를 한 모금 마셨다. 창밖으로 눈이 내렸다. 그녀는 말이 없었다.';
    assert.equal(a.run('checkOf')(mes), null, 'an old warning never sticks to edited text');
});

test('summaries close settled threads in the same call, stale threads go dormant, and old eras fold into one', async () => {
    const a = await app();
    const store = a.getStore();
    const settings = a.getSettings();
    settings.chunkTurns = 3;
    settings.consolidateEvery = 0; settings.arcConsolidateEvery = 0;
    store.turnCounter = 3;
    store.turns = [1, 2, 3].map(n => ({ id: `t${n}`, mesId: n, mesHash: n, turnIndex: n, summary: `${n}번째 일이 있었다.`, importance: 0.5 }));
    store.locks.push(
        { id: 'l1', kind: 'loose_end', summary: '빵집에 들르기로 했다', status: 'active', priority: 3, turnIndex: 1 },
        { id: 'l2', kind: 'foreshadow', summary: '북문 너머의 불빛', status: 'active', priority: 2, turnIndex: 1 },
        { id: 'l3', kind: 'keep_unresolved', summary: '직접 적은 떡밥', status: 'active', priority: 2, turnIndex: 1, manual: true },
        { id: 'l4', kind: 'keep_secret', summary: '아리아만 편지의 발신인을 안다', status: 'active', priority: 1, turnIndex: 1 },
    );
    let asked = '';
    a.context.generateRaw = async ({ prompt, systemPrompt }) => {
        asked = `${systemPrompt}\n${prompt[0].content}`;
        return 'PLOT:\n- 빵집에 들러 빵을 샀다.\nOPEN: 북문 너머의 불빛\nCLOSED: o1, o3';
    };
    assert.equal(await a.run('maybeSummarizeChunk')(store), 1);
    assert.match(asked, /THREAD CHECK[\s\S]*\[o1\] 빵집에 들르기로 했다/);
    assert.doesNotMatch(asked, /아리아만 편지/, 'standing pledges are not offered for closing');
    assert.doesNotMatch(store.chunkSummaries[0].text, /CLOSED/);
    assert.equal(store.locks[0].status, 'resolved');
    assert.equal(store.locks[1].status, 'active');
    assert.equal(store.locks[2].status, 'active', 'a hand-written thread is only suggested');
    assert.equal(store.locks[2].suggestResolved, true);

    assert.equal(a.run('sleepStaleThreads')(store.locks, 70, 60), 1);
    assert.equal(store.locks[1].status, 'dormant');
    assert.equal(store.locks[3].status, 'active', 'secrets never sleep');

    settings.eraKeep = 3;
    store.arcSummaries = [1, 2, 3, 4, 5].map(n => ({ id: `a${n}`, fromTurn: n * 10, toTurn: n * 10 + 9, text: `PLOT:\n- ${n}번째 시대` }));
    a.context.generateRaw = async ({ systemPrompt }) => { assert.match(systemPrompt, /OLDEST records of a long story/); return 'PLOT:\n- 처음 만났다.\n- 약속했다.'; };
    assert.equal(await a.run('maybeFoldEras')(store), true);
    assert.equal(store.arcSummaries.length, 2, 'folds a little past the limit so it does not refold every turn');
    const saga = store.arcSummaries.find(x => x.saga);
    assert.equal(saga.fromTurn, 10);
    assert.equal(saga.toTurn, 49);
    a.context.generateRaw = async () => '';
    store.arcSummaries.push({ id: 'a6', fromTurn: 60, toTurn: 69, text: 'x' }, { id: 'a7', fromTurn: 70, toTurn: 79, text: 'y' });
    assert.equal(await a.run('maybeFoldEras')(store), false, 'a failed fold leaves the records untouched');
    assert.equal(store.arcSummaries.length, 4);
});

test('the ledger carries only live, relevant threads and items, and keeps OPEN on the newest summary only', async () => {
    const a = await app();
    const store = a.getStore();
    store.turnCounter = 100;
    a.context.chat.push({ is_user: true, mes: '북문 너머의 불빛이 다시 보인다.', name: '여행자' });
    store.locks.push(
        { id: 'old', kind: 'loose_end', summary: '시장에서 사과를 사기로 했다', status: 'active', priority: 3, turnIndex: 10 },
        { id: 'hit', kind: 'foreshadow', summary: '북문 너머의 불빛', status: 'active', priority: 2, turnIndex: 12 },
        { id: 'new', kind: 'loose_end', summary: '내일 선장을 만나기로 했다', status: 'active', priority: 2, turnIndex: 95 },
        { id: 'sec', kind: 'keep_secret', summary: '아리아만 발신인을 안다', status: 'active', priority: 1, turnIndex: 5 },
        { id: 'zzz', kind: 'loose_end', summary: '잠든 떡밥', status: 'dormant', priority: 2, turnIndex: 5 },
    );
    store.items.push(
        { id: 'i1', name: '낡은 우산', meaning: '첫날 빌린 것', holder: '선장', status: 'kept', firstTurn: 3, updatedTurn: 3 },
        { id: 'i2', name: '은빛 반지', meaning: '약속의 증표', holder: '아리아', status: 'kept', firstTurn: 90, updatedTurn: 90 },
        { id: 'i3', name: '깨진 등불', meaning: '', holder: null, status: 'broken', firstTurn: 40, updatedTurn: 40 },
    );
    store.chunkSummaries.push(
        { id: 'c1', fromTurn: 1, toTurn: 8, text: 'PLOT:\n- 처음 만났다.\nOPEN: 옛 미해결' },
        { id: 'c2', fromTurn: 9, toTurn: 16, text: 'PLOT:\n- 약속했다.\nOPEN: 지금 미해결' },
    );
    const packet = (await a.buildPacketWithinBudget('북문 너머의 불빛이 다시 보인다.', null)).text;
    assert.match(packet, /\[foreshadow\] 북문 너머의 불빛/);
    assert.match(packet, /내일 선장을 만나기로 했다/);
    assert.match(packet, /\[keep_secret\] 아리아만 발신인을 안다/);
    assert.doesNotMatch(packet, /사과를 사기로|잠든 떡밥/);
    assert.match(packet, /은빛 반지/);
    assert.doesNotMatch(packet, /낡은 우산|깨진 등불/);
    assert.match(packet, /OPEN: 지금 미해결/);
    assert.doesNotMatch(packet, /옛 미해결/);
});

test('batched recording: several exchanges cost one librarian call, yet every turn keeps its own digest and memories', async () => {
    const a = await app();
    const chat = a.context.chat;
    const lines = ['아리아가 문을 열었다. "늦었네요."', '아리아가 창고 열쇠를 건넸다.', '둘은 등대 계단을 올랐다.', '아리아가 편지를 서랍에 넣었다.'];
    lines.forEach((l, i) => chat.push({ is_user: true, mes: `${i + 1}번째 행동`, name: '여행자' }, { is_user: false, mes: `${l} 바람이 불었고 파도 소리가 들렸다.`, name: '아리아' }));
    const settings = a.getSettings();
    assert.equal(settings.recordBatch, 4);

    // 묶음이 차기 전에는 사서를 부르지 않는다
    assert.deepEqual([...a.run('pendingSettledMesIds')()], [1, 3, 5, 7]);
    chat.length = 6;
    assert.equal(a.run('commitPendingBatch')(), null);
    lines.slice(3).forEach((l, i) => chat.push({ is_user: true, mes: '4번째 행동', name: '여행자' }, { is_user: false, mes: `${l} 바람이 불었고 파도 소리가 들렸다.`, name: '아리아' }));

    let calls = 0;
    let system = '';
    let body = '';
    a.context.generateRaw = async ({ prompt, systemPrompt }) => {
        calls++; system = systemPrompt; body = prompt[0].content;
        return JSON.stringify({
            digests: [1, 2, 3, 4].map(n => ({ n, digest: `${n}번째 교환의 요약.`, weight: n === 2 ? 0.9 : 0.4, time_passed: n === 3 ? '1d' : '0', day: n >= 3 ? 2 : 1 })),
            memories: [
                { n: 2, kind: 'event', summary: '아리아가 여행자에게 창고 열쇠를 맡겼다', importance: 0.8, entities: ['아리아', '여행자'] },
                { n: 4, kind: 'secret', summary: '아리아가 편지를 숨겼다', importance: 0.6, visibility: 'secret', owner: '아리아' },
                { kind: 'fact', summary: '번호 없는 기억은 마지막 턴에 매단다', importance: 0.4 },
            ],
            status: [{ entity: 'scene', slot: 'location', value: '등대 꼭대기' }],
            bonds: [{ from: '아리아', to: '여행자', stage: '마지못한 신뢰', basis: '열쇠를 맡겼다' }],
            cast: [{ name: '아리아', core: '약속을 무겁게 여긴다', line: '늦었네요.', traits: [] }],
        });
    };
    await a.run('commitPendingBatch')();
    assert.equal(calls, 1, 'four exchanges, one call');
    assert.match(system, /BATCH FILING: the file below holds 4 consecutive exchanges/);
    assert.match(body, /<exchange n="1">[\s\S]*<exchange n="4">/);

    const store = a.getStore();
    assert.deepEqual([...store.turns.map(t => t.summary)], [1, 2, 3, 4].map(n => `${n}번째 교환의 요약.`));
    assert.equal(store.turns[1].importance, 0.9);
    assert.equal(store.turns[2].elapsedDays, 1);
    assert.ok(store.turns.every(t => !t.failed));
    const of = (text) => store.memories.find(m => m.summary.includes(text));
    assert.equal(of('창고 열쇠를 맡겼다').mesId, 3);
    assert.equal(of('편지를 숨겼다').mesId, 7);
    assert.equal(of('번호 없는').mesId, 7);
    assert.equal(store.memories.filter(m => (m.tags || []).includes('episode_raw')).length, 4, 'each turn keeps its source evidence');
    assert.equal(store.bonds[0].log[0].turn, 4, 'run-level records hang on the last turn');
    assert.equal(store.characters[0].lines[0].text, '늦었네요.');
    assert.equal(store.turns[3].where, '등대 꼭대기');
    assert.deepEqual([...a.run('pendingSettledMesIds')()], []);

    // 한 턴만 되돌려도 그 턴의 기억만 사라진다
    a.invalidateTurnByMesId(3);
    assert.equal(of('창고 열쇠를 맡겼다'), undefined);
    assert.ok(of('편지를 숨겼다'));
});

test('batched recording: an unparsable or changed run is not half-filed', async () => {
    const a = await app();
    const chat = a.context.chat;
    for (let i = 0; i < 2; i++) chat.push({ is_user: true, mes: '행동', name: '여행자' }, { is_user: false, mes: `아리아가 ${i}번째로 대답했다. 바람이 불었고 파도 소리가 들렸다.`, name: '아리아' });
    a.context.generateRaw = async () => { chat[3].mes = '아리아의 대답이 통째로 고쳐졌다. 전혀 다른 장면이 되었다.'; return JSON.stringify({ digests: [{ n: 1, digest: '첫 요약.', day: 1 }, { n: 2, digest: '둘째 요약.', day: 1 }] }); };
    assert.equal(await a.run('commitTurns')([1, 3]), false);
    assert.equal(a.getStore().turns.length, 0, 'a run that changed underfoot is dropped whole and re-batched later');
    assert.equal(a.getStore().memories.length, 0);
});

test('a sent input never sits right after a stale ledger, and replies still on screen are not "recalled"', async () => {
    const a = await app();
    const store = a.getStore();
    const chat = a.context.chat;
    for (let i = 0; i < 30; i++) chat.push({ is_user: false, mes: `아리아의 ${i}번째 장면. 바람이 불었다.`, name: '아리아' });
    store.turns = [{ id: 't1', mesId: 5, mesHash: 1, turnIndex: 1, summary: '오래전 장면' }, { id: 't2', mesId: 25, mesHash: 2, turnIndex: 2, summary: '최근 장면' }];
    store.turnCounter = 6;
    store.memories.push(
        memory('old', { summary: '아리아가 등대 열쇠를 숨겼다', mesId: 5, turnIndex: 1, pinned: false, trigger: '열쇠' }),
        memory('recent', { summary: '아리아가 열쇠를 다시 꺼냈다', mesId: 25, turnIndex: 2, pinned: false, trigger: '열쇠' }),
    );
    store.entityStates.push({ id: 's', entity: 'scene', slot: 'location', value: '등대', turnIndex: 2 });

    await a.updateInjection();
    const noInput = a.prompts.at(-1);
    assert.equal(noInput[3], 1, 'continuing without input keeps the configured depth');
    assert.match(noInput[1], /recorded 4 replies ago — the latest replies in the chat are newer and win/);
    assert.match(noInput[1], /등대 열쇠를 숨겼다/);
    assert.doesNotMatch(noInput[1], /열쇠를 다시 꺼냈다/, 'a reply still visible in the chat is not repeated as a recall');

    chat.push({ is_user: true, mes: '열쇠는 어디 있어?', name: '여행자' });
    await a.updateInjection();
    assert.equal(a.prompts.at(-1)[3], 2, 'with an input the ledger goes above the latest reply: [ledger] [reply] [input]');
});

test('a character the story has changed: the opening temperament is labelled as how they began, and the change as how they are now', async () => {
    const a = await runtime();
    const store = a.getStore();
    a.getSettings().autoHide = false;
    store.turnCounter = 5;
    store.characters.push(
        { id: 'c1', name: '도겸', aliases: [], traits: [], relationships: [], lines: [], firstTurn: 1, updatedTurn: 5, core: '확고한 이성애자다', growth: [{ text: '이성애자라는 자기규정을 버림', turn: 4 }] },
        { id: 'c2', name: '보라', aliases: [], traits: [], relationships: [], lines: [], firstTurn: 1, updatedTurn: 5, core: '말수가 적다', growth: [] });
    const text = (await a.buildPacketWithinBudget('도겸 보라', null)).text;
    assert.match(text, /- 도겸 — core \(how they were when the story began — where "changed in this story" differs, that is how they are now\): 확고한 이성애자다 \| changed in this story \(how they are now — this outranks the core\): 이성애자라는 자기규정을 버림/);
    assert.match(text, /- 보라 — core \(constant — the story does not rewrite this\): 말수가 적다/);
    assert.match(text, /## Cast \(who they are — how they began, their voice, and what the story has changed; where the story has changed someone, that is how they are now\)/);
});

test('messages Memoria hid are brought back when it is switched off — ones the user hid stay hidden', async () => {
    const a = await runtime();
    a.getStore();
    const chat = a.context.chat;
    for (let i = 0; i < 10; i++) chat.push({ is_user: i % 2 === 0, is_system: i < 6, mes: `${i}`, name: 'x', extra: i < 6 && i !== 2 ? { memoria_hidden: true } : {} });
    const calls = [];
    a.run('hideChatMessageRange = async (from, to, unhide) => { for (let i = from; i <= to; i++) chat[i].is_system = !unhide; __calls.push([from, to, unhide]); };');
    a.context.__calls = calls;
    assert.equal(await a.run('unhideMemoriaHidden')(), 5);
    assert.deepEqual(calls.map(c => [...c]), [[0, 1, true], [3, 5, true]], 'each run of Memoria-hidden messages, skipping the one the user hid');
    assert.equal(chat[2].is_system, true, 'hidden by the user — left alone');
    assert.ok(chat.every((m, i) => i === 2 || !m.is_system));
    assert.ok(chat.every(m => !m.extra?.memoria_hidden));
    assert.equal(await a.run('unhideMemoriaHidden')(), 0);
});

test('auto-hide keeps the latest replies in view and hides older ones in blocks, never what no summary covers, and brings back what an older rule hid', async () => {
    const a = await runtime();
    const store = a.getStore();
    const s = a.getSettings();
    s.autoHide = true; s.preserveRecent = 6;
    assert.deepEqual([s.keepTurns, s.hideUnit], [40, 20]);
    const chat = a.context.chat;
    a.run('hideChatMessageRange = async (from, to, unhide) => { for (let i = from; i <= to; i++) chat[i].is_system = !unhide; };');
    const replies = (n) => { chat.length = 0; for (let i = 0; i < n; i++) chat.push({ is_user: false, mes: `${i}번째 답변`, name: '아리아', extra: {} }); };
    const end = () => a.run('autoHideEnd')(store);
    store.turns = Array.from({ length: 130 }, (_, i) => ({ id: `t${i + 1}`, mesId: i, turnIndex: i + 1, summary: `${i + 1}` }));
    store.chunkSummaries = [{ id: 'c', fromTurn: 1, toTurn: 128, text: '요약' }];

    replies(59);
    assert.equal(end(), -1, 'under 60 replies nothing is hidden');
    replies(60);
    assert.equal(end(), 19, '60 → the oldest 20, 40 in view');
    replies(79);
    assert.equal(end(), 19, '79 → still 20, 59 in view');
    replies(80);
    assert.equal(end(), 39, '80 → 40, 40 in view');
    replies(129);
    assert.equal(end(), 79, '129 → 80, 49 in view — the visible window stays between 40 and 59');
    store.chunkSummaries = [{ id: 'c', fromTurn: 1, toTurn: 12, text: '요약' }];
    assert.equal(end(), 11, 'never past what a summary covers');
    store.chunkSummaries = [{ id: 'c', fromTurn: 1, toTurn: 128, text: '요약' }];

    // 예전 규칙이 최근 6개 빼고 다 숨겨 둔 채팅 — 맞추면 오래된 20개만 숨은 채로 남는다
    replies(65);
    chat.forEach((m, i) => { if (i < 59) { m.is_system = true; m.extra.memoria_hidden = true; } });
    chat[50].extra = {};   // 사용자가 직접 숨긴 것
    await a.run('applyAutoHide')();
    assert.equal(chat.filter(m => m.is_system).length, 21);
    assert.ok(chat.slice(0, 20).every(m => m.is_system));
    assert.equal(chat[50].is_system, true, 'one the user hid stays hidden');
});

test('auto-hide leaves replies the archive never recorded in view, and they are counted as unrecorded', async () => {
    const a = await runtime();
    const store = a.getStore();
    const s = a.getSettings();
    s.autoHide = true; s.preserveRecent = 6;
    const chat = a.context.chat;
    a.run('hideChatMessageRange = async (from, to, unhide) => { for (let i = from; i <= to; i++) chat[i].is_system = !unhide; };');
    chat.length = 0;
    chat.push({ is_user: false, mes: '그리팅', name: '아리아', extra: {} });
    for (let i = 1; i < 130; i++) chat.push({ is_user: i % 2 === 1, mes: `${i}`, name: i % 2 ? '나' : '아리아', extra: {} });
    // 이 확장을 #23 뒤에 켰다 — #24부터의 답만 기록됨
    store.turns = [];
    for (let i = 24, t = 1; i < chat.length; i += 2, t++) store.turns.push({ id: `t${t}`, mesId: i, turnIndex: t, summary: `${i}` });
    store.turnCounter = store.turns.length;
    store.chunkSummaries = [{ id: 'c', fromTurn: 1, toTurn: store.turnCounter - 4, text: '요약' }];
    await a.run('applyAutoHide')();
    assert.ok(chat.slice(0, 23).every(m => !m.is_system), 'nothing the archive lacks is hidden');
    assert.ok(chat.slice(23, 39).every(m => m.is_system), 'recorded and summarized turns are hidden, with the message that called them');
    assert.equal(a.run('unrecordedReplyCount')(store), 12);
});

test('auto-hide leaves summary gaps in view, and a side message never hides a story prompt for an unrecorded reply', async () => {
    const a = await runtime();
    const store = a.getStore();
    const s = a.getSettings();
    s.autoHide = true; s.preserveRecent = 6;
    const chat = a.context.chat;
    a.run('hideChatMessageRange = async (from, to, unhide) => { for (let i = from; i <= to; i++) chat[i].is_system = !unhide; };');
    chat.length = 0;
    chat.push({ is_user: false, mes: '그리팅', name: '아리아', extra: {} });
    for (let i = 1; i < 130; i++) chat.push({ is_user: i % 2 === 1, mes: `${i}`, name: i % 2 ? '나' : '아리아', extra: {} });
    // #3(내 말)과 #4(미기록 이야기 답) 사이에 QR 막간을 하나 끼워 넣는다
    chat.splice(4, 0, { is_user: false, mes: '상태 메모', name: '아리아', extra: { memoria_side: true } });
    // #0~#5는 미기록, #6~#20(t1~t8)은 기록됐지만 요약 빠짐(gap), #22부터(t9~)만 요약 덮임
    store.turns = [];
    for (let i = 7, t = 1; i < chat.length; i += 2, t++) store.turns.push({ id: `t${t}`, mesId: i, turnIndex: t, summary: `${i}` });
    store.turnCounter = store.turns.length;
    store.chunkSummaries = [{ id: 'c', fromTurn: 9, toTurn: store.turnCounter - 4, text: '요약' }];
    await a.run('applyAutoHide')();
    assert.ok(chat.slice(0, 6).every(m => !m.is_system), 'unrecorded opening and its user prompt with a side note stay visible');
    assert.ok(chat.slice(6, 22).every(m => !m.is_system), 'recorded turns inside a summary gap stay visible');
    assert.ok(chat.slice(22, 40).every(m => m.is_system), 'only recorded turns actually inside a summary span are hidden');
});

test('unrecordedReplyCount ignores normal batch-waiting tail and unrecordable replies, but counts stranded front replies', async () => {
    const a = await runtime();
    const store = a.getStore();
    const s = a.getSettings();
    s.autoRecord = true; s.recordBatch = 4; s.recordDelay = 0;
    const chat = a.context.chat;
    chat.length = 0;
    // 새 채팅에서 3턴(묶음 4 미만) 대기 중 — 정상 대기라 미기록 경고 0
    chat.push(
        { is_user: false, mes: '그리팅', name: '아리아', extra: {} },
        { is_user: true, mes: '안녕', name: '나', extra: {} },
        { is_user: false, mes: '반가워', name: '아리아', extra: {} },
        { is_user: true, mes: '가자', name: '나', extra: {} },
        { is_user: false, mes: '응', name: '아리아', extra: {} },
        { is_user: false, mes: '(OOC: 메모)', name: '아리아', extra: {} },
        { is_user: false, mes: '반쪽', name: '아리아', extra: { bg_reply: true } },
    );
    assert.equal(a.run('unrecordedReplyCount')(store), 0, 'under recordBatch at the tail is normal waiting, not missing');
    // 꼬리에 묶음 크기(4) 이상 쌓였으면 색인 대상으로 센다 (OOC-only · 반쪽 답은 제외)
    chat.push({ is_user: true, mes: '더', name: '나', extra: {} }, { is_user: false, mes: '넷째 답', name: '아리아', extra: {} });
    assert.equal(a.run('unrecordedReplyCount')(store), 4);
    // 뒤쪽 턴 하나가 이미 기록돼 있으면, 그 앞의 미기록 답은 개수와 무관하게 갇힌 미기록으로 센다 (꼬리 대기분 1개는 제외)
    store.turns = [{ id: 't1', mesId: 4, turnIndex: 1, summary: '응' }];
    assert.equal(a.run('unrecordedReplyCount')(store), 2, 'only #0 and #2 stranded before #4 are counted; tail #8 waits for batch');
    // 캐시 무효화: OOC만 있던 답의 본문이 이야기로 바뀌거나 skipOoc를 끄면 즉시 다시 판정한다
    chat[5].mes = '이야기 본문으로 수정됨';
    assert.equal(a.run('unrecordedReplyCount')(store), 2, 'edited tail reply #5 still waits inside batch (< 4)');
    chat[5].mes = '(OOC: 메모)';
    s.skipOoc = false;
    assert.equal(a.run('hasRecordableProse')(chat[5]), true, 'cache invalidates when skipOoc toggles');
    s.skipOoc = true;
    assert.equal(a.run('hasRecordableProse')(chat[5]), false);
});

test('bulk indexing unrecorded front turns defers gap filling until the loop ends so summaries stay chunk-sized', async () => {
    const a = await app();
    const store = a.getStore();
    const s = a.getSettings();
    s.recordBatch = 1; s.chunkTurns = 8; s.storyClock = false; s.consolidateEvery = 0; s.arcConsolidateEvery = 0;
    const chat = a.context.chat;
    chat.length = 0;
    for (let i = 0; i < 20; i++) chat.push({ is_user: i % 2 === 1, mes: `장면 ${i}`, name: i % 2 ? '나' : '아리아', extra: {} });
    // 뒤쪽 4개 답(#12, #14, #16, #18)은 이미 기록·요약됨; 앞쪽 6개 답(#0, #2, #4, #6, #8, #10)은 미기록
    store.turns = [12, 14, 16, 18].map((mesId, k) => ({ id: `t${k + 1}`, mesId, mesHash: a.run('mesHashOf')(chat[mesId]), turnIndex: k + 1, summary: `기록 ${mesId}` }));
    store.turnCounter = 4;
    store.chunkSummaries = [{ id: 'tail', fromTurn: 1, toTurn: 4, text: '뒤쪽 요약' }];
    store.summaryCursor = 4;

    let summaryCalls = 0;
    a.context.generateRaw = async ({ prompt }) => {
        const text = Array.isArray(prompt) ? prompt.map(p => p.content).join('\n') : String(prompt || '');
        if (text.includes('Turn digests to weave:')) {
            summaryCalls++;
            return 'WHEN: 초반\nPLOT:\n- 앞부분 사건을 한 번에 묶어 요약함';
        }
        return JSON.stringify({ digest: '앞부분 장면 기록', weight: 0.5, memories: [], worldRules: [], entityStates: [], locks: [] });
    };

    await a.run('bulkIndexChat')();
    assert.equal(store.turns.length, 10, 'all 6 front replies indexed alongside the 4 existing ones');
    assert.equal(summaryCalls, 1, 'front gap t1–t6 is woven once at the end, not once per turn');
    assert.deepEqual(store.chunkSummaries.map(c => [c.fromTurn, c.toTurn]), [[1, 6], [7, 10]]);
});

test('stored cards lose folded traits and shifted fields once, locked cards stay as written', async () => {
    const rt = await runtime();
    const store = rt.getStore();
    store.characters = [
        { id: 'c1', name: '도겸', traits: ['다혈질', '불같은 다혈질', '체념', '체념적'], aliases: ['겸이', '직업: 대리'], age: '특성: 다정함', growth: [{ text: '남긴 말: "형"', turn: 3 }, { text: '옥상 고백 뒤로 시온에게 농담으로 넘기지 않는다', turn: 5 }] },
        { id: 'c2', name: '유원', traits: ['다혈질', '불같은 다혈질'], locked: true },
    ];
    assert.equal(rt.run('cleanCastFields(getStore())'), 1);
    const [a, b] = store.characters;
    assert.deepEqual([...a.traits], ['불같은 다혈질', '체념']);
    assert.deepEqual([...a.aliases], ['겸이']);
    assert.equal(a.age, undefined);
    assert.equal(a.growth.length, 1);
    assert.equal(b.traits.length, 2, 'a locked card is not rewritten');
    assert.match(rt.run('formatCharacterLine(getStore().characters[1])'), /— 불같은 다혈질$/, 'the ledger still shows the locked card once per trait');
});

test('a pinned turning point survives when the ledger has to shrink', async () => {
    const rt = await runtime();
    const parts = {
        rules: [], characters: [], bonds: [], items: [], summaries: [], locks: [], banned: [], states: [], publicRecall: [], protectedRecall: [],
        milestones: [
            { id: 'm1', title: '정체가 드러났다', turnIndex: 2, pinned: true },
            { id: 'm2', title: '두 번째 일', turnIndex: 20 },
            { id: 'm3', title: '세 번째 일', turnIndex: 30 },
        ],
    };
    const text = rt.renderPacket(parts, { extraLimit: 2 });
    assert.match(text, /정체가 드러났다/);
    assert.match(text, /세 번째 일/);
    assert.doesNotMatch(text, /두 번째 일/);
});

test('UI mode defaults to simple, switches cleanly to dev and back, and conflict count cache invalidates on persist', async () => {
    const a = await app();
    const s = a.getSettings();
    assert.equal(a.run('currentUiMode')(), 'simple', 'fresh install starts in beginner mode');
    s.uiMode = 'dev';
    assert.equal(a.run('currentUiMode')(), 'dev');
    s.uiMode = 'simple';
    assert.equal(a.run('currentUiMode')(), 'simple');

    const store = a.getStore();
    assert.equal(a.run('cachedConflictCount')(store), 0);
    store.characters.push({ id: 'c1', name: '아리아', age: '20' });
    store.memories.push({ id: 'm1', kind: 'fact', entities: ['아리아'], summary: '아리아는 28살이다.', turnIndex: 2 });
    assert.equal(a.run('cachedConflictCount')(store), 1, 'cache invalidates when store records grow');
    store.characters[0].age = '28';
    a.run('persistStore')();
    assert.equal(a.run('cachedConflictCount')(store), 0, 'cache invalidates on persistStore');

    const sample = 'Header note\n## Story So Far\n- a long summary\n## Cast\n- Aria\n## Recalled Moments\n- ring\n## Scene Now — Harbor\n- night';
    const breakdown = a.run('packetBudgetBreakdown')(sample, 1000);
    assert.equal(breakdown.reduce((sum, x) => sum + x.tokens, 0), 1000, 'segment tokens sum exactly to totalTokens');
    assert.deepEqual([...breakdown.map(x => x.key)], ['summary', 'world', 'recall', 'scene', 'guide']);
});

test('branch detection and executeRewindAfter unpack arcs, prune future cast/items, reopen locks, unhide boundary, and save undo checkpoint', async () => {
    const a = await app();
    const store = a.getStore();
    const chat = a.context.chat;
    a.run('hideChatMessageRange = async (from, to, unhide) => { for (let i = from; i <= to; i++) chat[i].is_system = !unhide; };');
    chat.length = 0;
    // 현재 분기된 채팅은 #0~#23 (답 12개), 서고에는 #35(t18)까지의 기억이 복사돼 있음
    for (let i = 0; i < 24; i++) chat.push({ is_user: i % 2 === 0, mes: `대화 ${i}`, name: i % 2 ? '아리아' : '나', is_system: i < 20, extra: i < 20 ? { memoria_hidden: true } : {} });
    store.turns = Array.from({ length: 18 }, (_, k) => ({ id: `t${k + 1}`, mesId: k * 2 + 1, turnIndex: k + 1, summary: `요약 ${k + 1}` }));
    store.turnCounter = 18;
    store.arcSummaries = [{
        id: 'arc1', fromTurn: 1, toTurn: 16, text: '전체 연대기',
        sourceChunks: [
            { fromTurn: 1, toTurn: 8, text: '앞부분 챕터' },
            { fromTurn: 9, toTurn: 16, text: '경계 걸친 챕터' },
        ],
    }];
    store.chunkSummaries = [];
    store.memories = [
        { id: 'm1', kind: 'fact', turnIndex: 3, mesId: 5, summary: '초반 사실' },
        { id: 'm2', kind: 'fact', turnIndex: 15, mesId: 29, summary: '뒷이야기 사실' },
    ];
    store.characters = [
        { id: 'c1', name: '아리아', firstTurn: 1, updatedTurn: 5 },
        { id: 'c2', name: '미래인물', firstTurn: 14, updatedTurn: 16 },
    ];
    store.items = [
        { id: 'i1', name: '초반열쇠', firstTurn: 2, updatedTurn: 4 },
        { id: 'i2', name: '미래검', firstTurn: 15, updatedTurn: 15 },
    ];
    store.locks = [{ id: 'l1', kind: 'promise', summary: '약속', status: 'resolved', createdTurn: 2, turnIndex: 2, resolvedTurn: 15 }];
    store.packetPin = { text: '미래 고정 장부', turn: 16 };

    const detected = a.run('detectBranchMismatch')(store);
    assert.ok(detected, 'branch mismatch is detected');
    assert.equal(detected.keepMesId, 23);
    assert.equal(detected.cutCount, 6, 'turns 13..18 (#25..#35) are past chat.length=24');
    assert.equal(detected.splitArcs, 1, 'arc spanning across cut will unpack sourceChunks');
    assert.equal(detected.boundaryTurns.length, 4, 'turns 9..12 straddle the split arc');
    assert.equal(detected.droppedChars, 1);
    assert.equal(detected.droppedItems, 1);
    assert.equal(detected.reopenLocks, 1);

    // 그대로 두기 서명이 있으면 다시 묻지 않는다
    store.branchDismiss = detected.sig;
    assert.equal(a.run('detectBranchMismatch')(store), null);
    delete store.branchDismiss;

    const cut = await a.run('executeRewindAfter')(24, { label: '분기 정리' });
    assert.equal(cut, 6);
    assert.equal(store.turns.length, 12);
    assert.equal(store.arcSummaries.length, 0, 'straddling arc dropped');
    assert.deepEqual(store.chunkSummaries.map(c => [c.fromTurn, c.toTurn]), [[1, 8]], 'pre-branch chunk revived from sourceChunks');
    assert.deepEqual(store.memories.map(m => m.id), ['m1'], 'future memory removed');
    assert.deepEqual(store.characters.map(c => c.name), ['아리아'], 'future-only character pruned');
    assert.deepEqual(store.items.map(i => i.name), ['초반열쇠'], 'future-only item pruned');
    assert.equal(store.locks[0].status, 'active', 'lock resolved in future reopened');
    assert.equal(store.packetPin, null, 'future pinned ledger cleared');
    assert.ok(store.checkpoints?.length >= 1, 'checkpoint automatically saved for 1-click undo');
    assert.ok(chat.slice(16, 20).every(m => !m.is_system), 'boundary messages (#16..#19) unhidden after straddling summary dropped');
});

test('opt-in misbeliefs pass scene, relevance and cooldown gates without leaking into unrelated scenes, and storyPace adds guidance only when non-normal', async () => {
    const a = await app();
    const store = a.getStore();
    const s = a.getSettings();
    const chat = a.context.chat;
    chat.length = 0;
    for (let i = 0; i < 30; i++) chat.push({ is_user: i % 2 === 0, mes: i < 28 ? `지난 대화 ${i}` : '오늘 점심 뭐 먹을까? 날씨 좋네.', name: i % 2 ? '아리아' : '나', extra: {} });
    store.characters = [{ id: 'c1', name: '아리아', firstTurn: 1, updatedTurn: 10 }];
    store.turns = [{ id: 't1', mesId: 1, turnIndex: 1, summary: '초반 대화' }, { id: 't14', mesId: 27, turnIndex: 14, summary: '최근 대화' }];
    store.turnCounter = 14;
    store.memories = [{
        id: 'mb1', kind: 'impression', visibility: 'private', owner: '아리아', misbelief: true,
        turnIndex: 1, mesId: 1, summary: '여행자가 동정심 때문에 등대에 남아 있다고 믿는다',
        entities: ['아리아', '여행자'], tags: ['misbelief'], hints: ['동정심', '등대'],
        importance: 0.72, pinned: false, disabled: false, manual: false,
    }];

    // 기본값(OFF)에서는 오해도 서사 호흡 지시도 0줄
    assert.equal(s.misbeliefTracking, false);
    assert.equal(s.storyPace, 'normal');
    let p = await a.run('buildPacketWithinBudget')('아리아, 동정심 때문에 등대에 남은 게 아니야', null);
    assert.doesNotMatch(p.text, /Quiet Misreadings/, 'off by default');
    assert.doesNotMatch(p.text, /Pacing \(/, 'normal pace adds zero guidance');

    // 켜더라도 무관한 일상 장면(점심/날씨)에서는 끌려 나오지 않는다 (게이트 2: 주제 관련성)
    s.misbeliefTracking = true;
    s.storyPace = 'slow';
    p = await a.run('buildPacketWithinBudget')('아리아, 오늘 점심 뭐 먹을까?', null);
    assert.doesNotMatch(p.text, /Quiet Misreadings/, 'unrelated lunch scene does not pull in misbelief');
    assert.match(p.text, /Pacing \(slow burn\)/, 'slow pace guidance appears when enabled');

    // 장면에 인물이 있고 화제가 실제로 닿으면 Quiet Misreadings로 조용히 주입된다
    p = await a.run('buildPacketWithinBudget')('아리아, 내가 동정심으로 등대에 남아 있는 거 아니야', null);
    assert.match(p.text, /Quiet Misreadings/);
    assert.match(p.text, /동정심 때문에 등대에 남아 있다고 믿는다/);
    assert.ok(p.ids.includes('mb1'), 'injected misbelief is tracked for recall cooldown');

    // 직전 턴에 실렸으면 쿨다운이 걸려, 유저가 직접 다시 꺼내지 않은 주변 언급에는 쉬어간다 (게이트 3: 반복 방지)
    a.run('noteRecallHistory')(a.context.getCurrentChatId(), 14, ['mb1']);
    chat[29].mes = '아리아가 등대 난간에 기대어 바다를 바라봤다.';
    p = await a.run('buildPacketWithinBudget')('아리아, 바다 바람이 차갑네', null);
    assert.doesNotMatch(p.text, /Quiet Misreadings/, 'cooldown rests recently shown misbelief unless user raises it directly');
});
