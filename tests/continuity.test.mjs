import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime, memory } from './runtime.mjs';
import { recordLanguageMismatch } from '../craft-engine.mjs';
import { chapterBonds, parseRecord } from '../scene-engine.mjs';
import { chapterQuote, readingHtml } from '../story-view.mjs';

async function setup(t) {
    const a = await runtime({ extra: ['supervisorRecent', 'mesHashOf', 'buildPacketWithinBudget', 'storyBranchStart', 'commitTurns', 'recallWindow', 'currentRecallQuery', 'recallHistoryEnd', 'setChatGenerating', 'weaveSpan', 'keyFactsBlock'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    a.context.chat.length = 0;
    a.llm = () => { throw new Error('unexpected request'); };
    return a;
}
const user = mes => ({ is_user: true, mes });
const narrator = '__narrator__';

test('다시 쓰는 답과 막간, 숨긴 글은 짧은 입력의 보조 질의에도 남지 않는다', async t => {
    const a = await setup(t);
    a.context.chat.push(user('테이프는?'), { mes: '온실의 라디오' }, user('응.'), user('OOC: 뒷이야기'), { mes: '감춤', is_system: true }, { mes: '옛 답' });
    for (const type of ['swipe', 'regenerate']) {
        a.setChatGenerating(true, type);
        assert.deepEqual(a.recallWindow(), { query: '응.', user: true, earlier: ['테이프는?'], scene: '온실의 라디오' });
        assert.equal(a.recallHistoryEnd(), 5);
    }
    a.setChatGenerating(false);
    assert.equal(a.recallWindow().query, '옛 답');
    assert.equal(a.recallHistoryEnd(), 6);
    a.setChatGenerating(true, 'continue');
    assert.equal(a.recallHistoryEnd(), 5);
});

test('직접 보낸 짧은 대사는 풀사칭에서도 회상에 쓴다', async t => {
    const a = await setup(t);
    const chat = a.context.chat, scene = '그는 피아노에서 손을 떼고 물었다. “여기서 멈출까?”';
    chat.push({ mes: scene });
    for (const mode of [narrator, '']) {
        a.getSettings().defaultPerspective = mode;
        for (const line of ['계속', '계속해줘', '계속해 줘…', '이어 줘.', 'Please continue', '続けて！', '繼續寫', '继续',
            '“계속해 줘.”', '계속 쓰되 서윤은 돌아가지 않는다.', 'I remember when we met.']) {
            chat.push(user(line));
            assert.deepEqual(a.recallWindow(), { query: line, user: true, scene, earlier: [] });
            chat.pop();
        }
    }
});

test('입력 없이 이어 받을 때는 마지막 장면을, 다시 뽑을 때는 직전 대사를 쓴다', async t => {
    const a = await setup(t);
    a.getSettings().defaultPerspective = narrator;
    const chat = a.context.chat, scene = '그때 나는 처음으로 그를 불렀다.';
    chat.push(user('기차역에서 기다린다.'), ...Array.from({ length: 20 }, () => ({ mes: '눈이 내렸다.' })), { mes: scene });
    a.setChatGenerating(true, 'continue');
    assert.deepEqual(a.recallWindow(), { query: scene, user: false, scene, earlier: [] });
    chat.push(user('   '));
    assert.deepEqual(a.recallWindow(), { query: scene, user: false, scene, earlier: [] });
    chat.pop();
    chat.push(user('계속해줘'), { mes: '그는 자리를 떠났다.' });
    for (const type of ['swipe', 'regenerate']) {
        a.setChatGenerating(true, type);
        assert.deepEqual(a.recallWindow(), { query: '계속해줘', user: true, scene, earlier: [] });
    }
});

test('주인공이 쓴 질문과 서술 중의 시간 표현에 서로 다른 회상 가중치를 준다', async t => {
    const a = await setup(t), s = a.getStore();
    s.turnCounter = 400;
    s.memories.push(memory('1', { summary: '온실에서 엽서를 주웠다.', mesId: -1 }));
    for (const mode of ['', narrator]) {
        a.getSettings().defaultPerspective = mode;
        for (const [cue, intent] of [['그때 기억나?', 'history'], ['覚えてる？', 'history'], ['還記得嗎？', 'history'], ['說了什麼？', 'detail'], ['What did he say?', 'detail'], ['She refused to leave.', '']]) {
            a.context.chat.splice(0, Infinity, { mes: cue });
            assert.equal((await a.buildPacketSections(a.currentRecallQuery(), null)).recallIntent, '', cue);
            a.context.chat.push(user(cue));
            assert.equal((await a.buildPacketSections(a.currentRecallQuery(), null)).recallIntent, intent, cue);
        }
    }
});

test('번역할 필요가 없는 고유명사와 대사, 짧은 기록에는 재요청하지 않는다', () => {
    const en = 'PLOT:\n- At the station he handed over a letter without looking back.';
    assert.equal(recordLanguageMismatch(en, 'ko'), true);
    assert.equal(recordLanguageMismatch(en, 'ja'), true);
    assert.equal(recordLanguageMismatch(en, 'auto'), false);
    assert.equal(recordLanguageMismatch('PLOT: 「At the station he handed over a letter without looking back.」', 'ko'), false);
    assert.equal(recordLanguageMismatch('PLOT: Charlotte Alexandra Charlotte Alexandra Charlotte Alexandra', 'ko', ['charlotte alexandra']), false);
    assert.equal(recordLanguageMismatch('PLOT: 再会', 'ja'), false);
    assert.equal(recordLanguageMismatch('PLOT: ふたりは駅で別れたあと、それぞれの家へ帰った。', 'zh'), true);
    assert.equal(recordLanguageMismatch('PLOT: 그는 뒤도 돌아보지 않고 한밤중에 기차역을 떠났다.', 'hybrid'), true);
});

test('관계와 호칭은 그 구간 양끝만 비교하고 일방적인 마음의 방향을 지킨다', async t => {
    const a = await setup(t), s = a.getStore();
    s.bonds.push({ from: '해원', to: '서윤', log: [
        { turn: 2, stage: '낯선 사람' }, { turn: 6, stage: '호감', calls: '서윤 씨', unsaid: '아직 모르는 편지' },
        { turn: 7, stage: '꿈속의 결혼', backstory: true }, { turn: 9, stage: '이별' },
    ] });
    assert.deepEqual(chapterBonds(s.bonds, 4, 8), [{ from: '해원', to: '서윤', turn: 6, was: '낯선 사람', stage: '호감', calls: '서윤 씨' }]);
    for (const [i, flags] of [{ visibility: 'private' }, { kind: 'secret' }, { misbelief: true }, { when: 'dream' }, { disabled: true }].entries()) {
        s.memories.push(memory(String(i), { ...flags, importance: 1, summary: '제외할 기록', turnIndex: 5 }));
    }
    const facts = a.keyFactsBlock(s, 4, 8, '');
    assert.match(facts, /해원 toward 서윤: 낯선 사람 → 호감/);
    assert.doesNotMatch(facts, /제외할|결혼|모르는 편지|이별|서윤 toward 해원/);
});

const wrong = 'WHEN: Morning\nPLOT:\n- She left a letter at the station and went back to the greenhouse.';
const fixed = 'WHEN: 아침\nPLOT:\n- 역에 편지를 두고 온실로 돌아갔다.';
async function summarize(t, replies, lang = 'ko') {
    const a = await setup(t), s = a.getStore(), prompts = [];
    a.getSettings().summaryLanguage = lang;
    s.turnCounter = 1;
    s.turns.push({ turnIndex: 1, mesId: 0, summary: '역에 편지를 두고 온실로 돌아갔다.' });
    s.locks.push({ kind: 'loose_end', status: 'active', turnIndex: 1, summary: '누가 보냈나' },
        { kind: 'loose_end', status: 'active', turnIndex: 1, latest: { turn: 18, text: '미래의 단서' }, summary: '누가 열었나' });
    a.llm = ({ prompt }) => {
        const out = replies[prompts.length];
        prompts.push(prompt[0].content);
        if (out instanceof Error) throw out;
        return out;
    };
    await a.summarizeChunks(s, { flushAll: true, strict: true });
    return { a, s, row: s.chunkSummaries[0], prompts };
}

test('언어와 숫자를 한 번에 재검수하고 채택한 응답의 서약만 처리한다', async t => {
    const { prompts, row, s } = await summarize(t, [wrong + ' 7654\nCLOSED: o1', fixed + '\nCLOSED: none']);
    assert.equal(prompts.length, 2);
    assert.match(prompts[1], /wrong language/);
    assert.match(prompts[1], /7654/);
    assert.doesNotMatch(prompts[1], /미래의 단서/);
    assert.equal(row.text, fixed);
    assert.equal(row.unverified, undefined);
    assert.equal(s.locks[0].status, 'active');
});

for (const [why, retry] of [['본문 없음', 'WHEN: 아침\nPLOT:\nOPEN: 행방'], ['새 숫자', fixed + ' 4567'], ['통신 실패', new Error('offline')], ['언어 그대로', wrong]]) {
    test('재검수가 불충분하면 첫 요약과 경고를 남긴다 · ' + why, async t => {
        const { prompts, row } = await summarize(t, [wrong, retry]);
        assert.equal(prompts.length, 2);
        assert.equal(row.text, wrong);
        assert.deepEqual(row.unverified, ['요약 언어']);
    });
}

test('정상·자동 언어는 한 번만 호출하고 빈 구간 복구에도 같은 검수를 쓴다', async t => {
    const { a, prompts, s } = await summarize(t, [wrong, wrong, fixed], 'auto');
    assert.equal(prompts.length, 1);
    a.getSettings().summaryLanguage = 'ko';
    const restored = await a.weaveSpan(s, 1, 1);
    assert.equal(prompts.length, 3);
    assert.equal(restored.text, fixed);
    assert.doesNotMatch(prompts[1], /Previous summaries|Open threads on file/);
});

test('이전 채팅이나 원문에 없는 인용은 읽기에 보이지 않는다', () => {
    const page = { fromTurn: 3, toTurn: 6, text: 'PLOT: 동백꽃을 받았다.' };
    const row = { by: '혜진', turnIndex: 5, mesId: 8, visibility: 'public', excerpt: '「また明日ね」' };
    assert.deepEqual(chapterQuote([row], page, () => 7), { line: 'また明日ね', by: '혜진', mesId: 7 });
    assert.equal(chapterQuote([row], page, () => null), null);
    assert.equal(chapterQuote([row], { ...page, carried: true }, () => 8), null);
    for (const opt of [{ turnIndex: 7 }, { by: '' }, { disabled: true }, { visibility: 'secret' }, { when: 'dream' }]) {
        assert.equal(chapterQuote([{ ...row, ...opt }], page, () => 8), null);
    }
});

test('기존 요약과 다른 언어의 머리말도 끝까지 읽히고 HTML은 글로만 보인다', () => {
    assert.equal(parseRecord('문장입니다. '.repeat(17)).beats.length, 17);
    const text = '**時間：**夜\n劇情：他離開了。\n變化：鎖上門；帶走信\n未解決：<script>？';
    assert.deepEqual(parseRecord(text).shifts, ['鎖上門', '帶走信']);
    const html = readingHtml([{ id: '" onclick="', level: 'chunk', fromTurn: 1, toTurn: 8, text }], 0, { mark: '<img>' });
    assert.doesNotMatch(html, /<script>|<img>|" onclick="/);
    assert.match(html, /&lt;script&gt;/);
    assert.match(html, /他離開了/);
});

test('소설 속 다른 인물의 장면에 채팅 말머리의 두 사람을 목격자로 붙이지 않는다', async t => {
    const a = await setup(t);
    a.run('name1 = "서윤"; name2 = "해원"');
    Object.assign(a.getSettings(), { defaultPerspective: narrator, storyClock: false });
    a.context.chat.push({ name: '해원', mes: '열차가 역을 떠난 뒤 미나와 준은 우체국에 들어갔다. 미나가 준에게 편지를 건넸다.' });
    a.llm = () => JSON.stringify({
        digest: '미나와 준이 우체국에 들어갔다.',
        status: [{ entity: 'scene', slot: 'present', value: '미나, 준' }],
        memories: [{ kind: 'event', summary: '미나가 준에게 편지를 건넸다.', entities: ['미나', '준'], visibility: 'public' }],
    });
    assert.ok(await a.commitTurns([0]));
    const s = a.getStore();
    assert.deepEqual(s.turns[0].present, ['미나', '준']);
    assert.ok(s.memories.length);
    for (const m of s.memories) {
        assert.deepEqual(m.witnesses, ['미나', '준']);
        assert.ok(!m.entities.includes('해원'));
    }
});

test('인물 도감 없는 긴 대화에서 맞장구에는 배경을 빼고 직접 물은 옛 장면은 찾는다', async t => {
    const a = await setup(t), s = a.getStore(), chat = a.context.chat;
    s.turnCounter = 1200;
    s.cuesRev = 4;
    const places = ['여관', '정거장', '바닷가', '역무실', '서재', '정원', '시장', '카페', '대합실', '복도', '옛 성', '아파트', '음반 가게', '광장', '화원'];
    const events = ['차를 마셨다', '유리창을 고쳤다', '사진을 찍었다', '오래된 라디오를 켰다', '엽서를 골랐다', '꽃을 샀다', '달을 보았다', '저녁을 함께 먹었다', '창가에서 비를 피했다', '기차를 기다렸다', '가게에서 책을 샀다', '나란히 걸었다', '편지를 읽었다'];
    const questions = [
        [17, '서윤이 유리 온실에서 해원에게 동백꽃 엽서를 건넸다.', '그때 유리 온실에서 건넨 동백꽃 엽서 기억나?'],
        [55, 'Haewon stored the amber music box under the spiral staircase.', 'Remember when we hid the amber music box under the spiral staircase?'],
        [114, '蓮は時計塔の裏で翡翠の鍵を拾った。', '時計塔の裏で拾った翡翠の鍵を覚えてる？'],
        [136, '他把一把银色钥匙藏在旧剧院的钢琴里。', '還記得舊劇院鋼琴裡的銀色鑰匙嗎？'],
        [139, 'Haewon put a white lily between the pages of an atlas.', '그때 세계지도책에 끼워 둔 흰 백합 기억나?', ['세계지도책', '백합', '흰 백합']],
        [204, '해원이 폐역의 물품 보관함에 푸른 스카프를 감췄다.', 'Do you remember when we hid the blue scarf in the station locker?', ['blue scarf', 'station locker', 'locker']],
    ];
    for (let i = 1; i <= s.turnCounter; i++) {
        const target = questions.find(([id]) => id === i);
        const summary = target?.[1] || `서윤과 해원이 ${places[i % places.length]}에서 ${events[i % events.length]}.`;
        const m = memory(String(i), { summary, turnIndex: i, mesId: i - 1, entities: ['서윤', '해원'], hints: target?.[3] || [] });
        m.vec = a.encodeVec(a.embedText(a.memoryIndexText(m, s)));
        s.memories.push(m);
        s.turns.push({ turnIndex: i, summary, mesId: i - 1 });
        chat.push({ mes: summary, is_system: i <= 1150, extra: i <= 1150 ? { memoria_hidden: true } : {} });
    }
    const recall = async () => (await a.buildPacketSections(a.currentRecallQuery(), null)).publicRecall;
    for (const [id, , query] of questions) {
        chat.push(user(query));
        assert.equal((await recall())[0]?.id, String(id), query);
        chat.pop();
    }
    a.setChatGenerating(true, 'normal');
    try {
        for (const [id, , query] of questions) {
            globalThis.__st.prompts = { script_inject_plot: { scan: true, value: query } };
            assert.equal((await recall())[0]?.id, String(id));
        }
    } finally { delete globalThis.__st.prompts; a.setChatGenerating(false); }
    chat.push({ mes: '라디오를 껐다.' }, user('응.'));
    assert.deepEqual(await recall(), []);
    chat.push({ mes: '그때는 유리 온실에서 건넨 동백꽃 엽서와 세계지도책에 끼워 둔 흰 백합 이야기를 했다.' });
    a.setChatGenerating(true, 'swipe');
    assert.deepEqual(await recall(), []);
    a.setChatGenerating(false);
    a.getSettings().defaultPerspective = narrator;
    chat.push({ mes: '그때 나는 처음으로 그의 손을 잡았다.' }, user('계속해 줘'), user(questions[0][2]));
    assert.equal((await recall())[0]?.id, '17');
});

test('묶음 끝의 등장인물이 앞 장면의 사건까지 목격하지 않는다', async t => {
    const a = await setup(t);
    Object.assign(a.getSettings(), { defaultPerspective: narrator, storyClock: false });
    const scenes = ['해원은 서윤이 두고 간 녹음기를 꺼냈다.', '한편 미나와 준은 우체국에 들어갔다.'];
    for (const mes of scenes) a.context.chat.push({ name: '해원', mes });
    a.llm = () => JSON.stringify({
        digests: scenes.map((digest, i) => ({ digest, n: i + 1, weight: 0.6 })),
        status: [{ entity: 'scene', slot: 'present', value: '미나, 준' }],
        memories: scenes.map((summary, i) => ({ kind: 'event', summary, n: i + 1, visibility: 'public' })),
    });
    assert.ok(await a.commitTurns([0, 1]));
    const { memories } = a.getStore();
    assert.ok(memories.some(m => m.turnIndex === 1));
    assert.ok(memories.filter(m => m.turnIndex === 1).every(m => !m.witnesses));
    assert.deepEqual(memories.find(m => m.turnIndex === 2).witnesses, ['미나', '준']);
});

test('검사용 지시에서 장부·꺼진 줄·중복 제외', async t => {
    const a = await runtime({ extra: ['scanQuery'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const on = value => ({ scan: true, value });
    assert.equal(a.scanQuery({ memoria_archive: on('옛날'), memoria_ledger: on('기억'), script_inject_a: on('이별'), script_inject_b: on('이별'), script_inject_c: { value: '숨김' } }), '이별');
    assert.equal(a.scanQuery({ '1_memory': on('요약'), '2_floating_prompt': on('노트'), '3_vectors': on('벡터'), '4_vectors_data_bank': on('자료'), other_ext: on('남의 것') }), '');
});

test('반전 주장은 다음 턴의 독립 근거로만 확인되고 되감으면 다시 보류', async t => {
    const a = await runtime({ extra: ['pendingClaims', 'checkProfile'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const store = { turns: [{ turnIndex: 1 }, { turnIndex: 2 }] };
    const c = { name: '민', core: '지금까지 전부 연기였다', traits: ['냉혹'] };
    assert.deepEqual(a.checkProfile(store, store.turns[0], c, '민은 지금까지 전부 연기였다고 말했다.', []).traits, []);
    const pending = a.pendingClaims(store, 2);
    const out = a.checkProfile(store, store.turns[1], { ...c, supports: pending[0].id, proof: '가면을 벗었다' }, '가면을 벗었다', pending);
    assert.equal(out.growth, c.core);
    assert.equal(a.pendingClaims(store, 3).length, 0);
    store.turns.pop();
    assert.equal(a.pendingClaims(store, 3).length, 1);
});

test('반전 정규식은 이름이 같은 문장에 있을 때만 · 보류해도 기존 카드는 그대로', async t => {
    const a = await runtime({ extra: ['checkProfile', 'upsertCharacter'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const turn = () => ({ turnIndex: 5 });
    const c = { name: '민', core: '지금까지 전부 연기였다', traits: ['냉혹'] };
    // 이름 없는 문장 · 단독 '다'는 보류하지 않는다
    assert.deepEqual(a.checkProfile({}, turn(), c, '그건 지금까지 전부 연기였다니까, 하고 준이 웃었다.', []), c);
    assert.deepEqual(a.checkProfile({}, turn(), { ...c, core: '사실 다 연기였다' }, '민은 사실 다 연기였다고 했다.', []).core, '사실 다 연기였다');
    // 보류 결과를 넣어도 기존 성격 · 핵심은 지워지지 않는다
    const store = { characters: [{ id: 'x', name: '민', core: '다정하다', coreTurn: 1, traits: ['다정', '성실'], growth: [], lines: [] }] };
    const held = a.checkProfile(store, turn(), c, '민은 지금까지 전부 연기였다고 말했다.', []);
    a.upsertCharacter(store, held, 5);
    assert.equal(store.characters[0].core, '다정하다');
    assert.deepEqual(store.characters[0].traits, ['다정', '성실']);
    assert.equal(store.characters.length, 1);
});

test('사건 의미는 해당 턴 원문에 근거가 있을 때만 남긴다', async t => {
    const a = await runtime({ extra: ['eventMeaning'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const m = { kind: 'event', importance: .9, meaning: '민에게 첫 신뢰', forWhom: '민', entities: ['민'], basis: '처음으로 믿었다', unit: { text: '처음으로 믿었다.' } };
    assert.equal(a.eventMeaning(m).meaning, m.meaning);
    assert.deepEqual(a.eventMeaning({ ...m, importance: .6 }), {});
    assert.deepEqual(a.eventMeaning({ ...m, basis: '없는 문장' }), {});
});

test('첫머리의 전환만 사용하고 오판해도 모든 턴이 순서대로 한 번씩 남는다', async t => {
    const a = await runtime({ extra: ['sceneWindows', 'sceneOpening'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    for (const line of ['---\n바다', '***', '다음 날 아침', '몇 시간 뒤,', 'The next morning,', '翌日、', '第二天，']) assert.ok(a.sceneOpening(line), line);
    for (const line of ['대사\n---', '“다음 날 아침”', '다음 날 약속은?', '다음 날은', '***웃었다***']) assert.ok(!a.sceneOpening(line), line);
    for (let n = 3; n <= 40; n++) {
        const ids = Array.from({ length: 501 }, (_, i) => i + 1);
        for (const f of [() => true, () => false, i => i % 7 === 0]) {
            const runs = a.sceneWindows(ids, n, f, true);
            assert.deepEqual(runs.flat(), ids);
            assert.ok(runs.every(r => r.length && r.length <= n));
        }
    }
    assert.deepEqual(a.sceneWindows([1,2,3,4,5,6,7], 8, i => i === 7, false), [[1,2,3,4,5,6]]);
});

test('꾸민 물음은 사실 점수와 분리하고 판정 누락은 제외', async t => {
    const a = await runtime({ extra: ['scoreSweep'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    const f = { trap: true, proof: '근거', ask: '물음' };
    const q = a.scoreSweep([{ f, said: '모름' }, { f, said: '맞아', held: 'wrong' }, { f: {}, said: '맞아' }, { f: {}, said: '정답', held: 'kept' }], []);
    assert.deepEqual([q.passed, q.count, q.resisted, q.traps, q.invalid], [1,1,1,2,1]);
    assert.equal(q.errors[0].proof, f.proof);
});

test('화면 잠금은 끝나면 해제하고 보이지 않을 때만 알린다', async t => {
    const a = await runtime({ extra: ['watchWork'] });
    t.after(() => rmSync(a.dir, { recursive: true, force: true }));
    let releases = 0, notices = 0, asks = 0;
    const env = { document: new EventTarget(), Notification: class {
        static permission = 'default';
        static requestPermission() { asks++; }
        constructor() { notices++; }
    }, navigator: { wakeLock: { async request() { return { release() { releases++; } }; } } } };
    a.watchWork(env)();
    const finish = a.watchWork(env);
    await Promise.resolve();
    env.Notification.permission = 'granted';
    env.document.hidden = true;
    finish('완료'); finish('완료');
    env.document.hidden = false;
    a.watchWork(env)('완료');
    await Promise.resolve();
    assert.deepEqual([asks, releases, notices], [1, 3, 1]);
});

test('IF의 연속된 WHEN만 경계로 삼고 본편 복귀·시간 회귀·빈 구간을 넘지 않는다', async t => {
    const a = await setup(t), s = a.getStore();
    s.turnCounter = 25;
    s.chunkSummaries = [{fromTurn:1,toTurn:8,text:'WHEN: Tuesday\nPLOT:\n- What if this changes?'},
        {fromTurn:9,toTurn:16,text:'WHEN: 과거 IF 시점(봄)'}, {fromTurn:17,toTurn:24,text:'WHEN: 과거 IF 시점(여름)'}];
    assert.equal(a.storyBranchStart(s),9);
    s.turns = [{turnIndex:25,nowNote:'본편으로 복귀'}];
    assert.equal(a.storyBranchStart(s),0);
    s.turns = [{turnIndex:21,rewind:true}];
    assert.equal(a.storyBranchStart(s),0);
    s.turns = [];
    s.chunkSummaries[1].toTurn = 15;
    assert.equal(a.storyBranchStart(s),17);
    s.chunkSummaries[2].text = 'WHEN: night\nPLOT:\n- 과거 IF 시점을 논의했다.';
    assert.equal(a.storyBranchStart(s),0);
});

test('빈 전송에서 다른 갈래의 중요 사건은 빼고 고정·현재 사건과 직접 질문은 살린다', async t => {
    const a = await setup(t), s = a.getStore();
    const q = '수정구슬 암호와 황금나침반의 위치를 확인했다.';
    s.turnCounter = 30;
    s.memories = [memory('past',{turnIndex:4,lasting:true,summary:q}),memory('pin',{turnIndex:3,pinned:true,summary:'고정'}),
        memory('here',{turnIndex:19,summary:q})];
    const opts = {continuing:true,narratorMode:true,branchStart:12};
    const got = await a.retrieveMemories(q,[],q,opts);
    assert.deepEqual(got.selected.map(m=>m.id),['here']);
    assert.deepEqual(got.pinned.map(m=>m.id),['pin']);
    s.memories = s.memories.slice(0,2);
    assert.ok((await a.retrieveMemories(q,[],q,{...opts,continuing:false})).selected.some(m=>m.id==='past'));
});

test('장문 풀사칭은 앞 장면의 단서 대신 끝 장면과 맞는 사건을 불러온다', async t => {
    const a = await setup(t), s = a.getStore();
    const before = '도자기 공방에서 도자기와 물레를 정리했다.';
    const after = '등대에서 황금나침반과 수정구슬을 발견했다.';
    const text = '한참 길을 걸었다. '.repeat(110)+before+'\n'+'오솔길을 지났다. '.repeat(38)+after;
    s.turnCounter = 40;
    s.memories = [memory('before',{summary:before}),memory('after',{summary:after})];
    const got = await a.retrieveMemories(text.slice(-600),[],text,{continuing:true,narratorMode:true});
    assert.deepEqual(got.selected.map(m=>m.id),['after']);
});

test('장문 끝 장소와 시간 경과가 일반·고정 장부의 리롤까지 남고 수정된 원문에는 옛 장소를 확정하지 않는다', async t => {
    const a = await setup(t), s = a.getStore(), chat = a.context.chat;
    Object.assign(a.getSettings(),{statusMode:'custom',statusPattern:'^BAR (.+)$',tokenBudget:8000});
    chat.push({mes:'BAR Day 1 | 10:00 | 시장'}, {mes:'시장을 떠났다. '.repeat(140)+'한 달 뒤 항구에서 배에 탔다.'});
    s.turnCounter = 2;
    s.turns = [{turnIndex:2,mesId:1,mesHash:a.mesHashOf(chat[1]),where:'항구 갑판',present:['서윤'],elapsedDays:30}];
    s.chunkSummaries = [{fromTurn:1,toTurn:1,text:'WHEN: 한 달 전\nPLOT:\n- 배를 예약했다.'}];
    chat.push({mes:'BAR Day 1 | 10:00 | 버릴 장소'});
    for (const type of ['swipe','regenerate']) {
        a.setChatGenerating(true,type);
        for (const splitInjection of [false,true]) {
            a.getSettings().splitInjection = splitInjection;
            const p = await a.buildPacketWithinBudget(a.currentRecallQuery(),null);
            assert.match(p.nowText || p.text,/Resume .*항구 갑판.*Time passed/);
            assert.doesNotMatch(p.text,/버릴 장소|latest status bar:.*시장/);
        }
    }
    chat[1].mes += '배에서 내려 기차역에 도착했다.';
    assert.equal((await a.buildPacketSections(a.currentRecallQuery(),null)).handoff.place,'');
    chat.pop();
    a.setChatGenerating(true,'normal');
    chat.push(user('다음 날 산장으로 이동해.'));
    assert.equal((await a.buildPacketSections(a.currentRecallQuery(),null)).handoff,null);
});

test('연출 보조도 긴 답 앞부분과 버린 답 대신 마지막 행동을 본다', async t => {
    const a = await setup(t);
    a.context.chat.push(user('표를 건넨다.'),{name:'주인공',mes:'매표소를 나섰다. '+'걸었다. '.repeat(130)+'배에 올라 닻을 올렸다.'},{mes:'버린 답'});
    const text = a.supervisorRecent(2);
    assert.match(text,/표를 건넨다/);
    assert.match(text,/닻을 올렸다/);
    assert.doesNotMatch(text,/매표소|버린 답/);
});
