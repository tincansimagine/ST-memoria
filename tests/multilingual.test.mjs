// Memoria — Copyright (c) 2026 tincansimagine. All rights reserved.
// 수정 · 재배포 · 재업로드 금지. 허락 범위는 LICENSE 참고.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime, memory } from './runtime.mjs';
import { wordsOf, jaStems, enStems, contentWords, soundsHedged, ungroundedFigures, collectEchoPhrases, verbStems } from '../craft-engine.mjs';

async function app() {
    const a = await runtime();
    a.getStore();
    return a;
}
const withVec = (a, m) => ({ ...m, vec: a.encodeVec(a.embedText(a.memoryIndexText(m))) });

test('Korean and English keep the old word split; Japanese and Chinese are split into words', () => {
    assert.deepEqual(wordsOf('미나 빚이 얼마였지?'), ['미나', '빚이', '얼마였지']);
    assert.deepEqual(wordsOf('Who lends me umbrellas?'), ['who', 'lends', 'me', 'umbrellas']);
    const ja = wordsOf('美奈は古い指輪を木箱の中に隠した');
    assert.ok(ja.includes('指輪') && ja.includes('木箱'), ja.join('/'));
    assert.ok(wordsOf('王芳把一枚旧戒指藏在了木盒里').includes('戒指'));
    assert.deepEqual(jaStems('隠し'), ['隠']);
    assert.deepEqual(jaStems('指輪'), []);
});

test('content words: Japanese and Chinese drop function words, English keeps three-letter words and drops stop words', () => {
    assert.deepEqual([...contentWords('指輪はどこにある？')].filter(w => w === '指輪'), ['指輪']);
    assert.ok(!contentWords('指輪はどこにある？').has('は'));
    assert.ok(contentWords('戒指在哪里？').has('戒指'));
    const en = contentWords('Where is the map? Did she run?');
    assert.ok(en.has('map') && en.has('run'));
    assert.ok(!en.has('the') && !en.has('did'));
});

test('English inflection reduces to a stem; names and look-alike words stay', () => {
    const has = (w, st) => assert.ok(enStems(w).includes(st), `${w} → ${st} (got ${enStems(w).join(', ')})`);
    has('lends', 'lend'); has('lent', 'lend'); has('studies', 'study'); has('studying', 'study'); has('rings', 'ring');
    has('running', 'run'); has('boxes', 'box'); has('hiding', 'hide'); has('stopped', 'stop');
    for (const w of ['marcus', 'iris', 'nothing', 'does', 'glass', 'rose', 'left']) assert.deepEqual(enStems(w), [], w);
    assert.ok(!enStems('running').includes('rune'));
});

test('a Japanese or Chinese question is a real question, a bare backchannel is a short input', async () => {
    const a = await app();
    const store = a.getStore();
    for (let i = 0; i < 3; i++) store.memories.push(withVec(a, memory(`m${i}`, { summary: `アリアは灯台で${i}番目の話をした` })));
    const scene = '港は静かだった。美奈は手すりにもたれていた。';
    const short = async (q) => (await a.retrieveMemories(q, [], scene)).shortQ;
    assert.equal(await short('指輪はどこ？'), false);
    assert.equal(await short('戒指在哪里？'), false);
    assert.equal(await short('うん'), true);
    assert.equal(await short('嗯'), true);
    assert.equal(await short('それで？'), true);
    assert.equal(a.run('PAST_QUERY_RE').test('你还记得那时候吗'), true);
});

test('names across scripts: full and half width are one name, honorifics fold into a card on file, titles work without spaces', async () => {
    const a = await app();
    const store = a.getStore();
    const key = a.run('entityKey');
    assert.equal(key('ｱﾘｱ'), key('アリア'));
    assert.equal(key('Ｅｌｅｎａ'), key('Elena'));
    store.characters.push({ id: 'c1', name: '美奈', aliases: [] }, { id: 'c2', name: '蓮', aliases: [] });
    const canon = a.run('canonEntityName');
    assert.equal(canon(store, '美奈さん'), '美奈');
    assert.equal(canon(store, '健太くん'), '健太くん', 'no card for the bare name — left as written');
    const nameIn = a.run('nameIn');
    assert.equal(nameIn('蓮は笑った', '蓮'), true);
    assert.equal(nameIn('池に睡蓮が咲いた', '蓮'), false);
    store.bonds.push({ id: 'b1', from: '旅人', to: '美奈', log: [{ turn: 1, stage: '先輩', calls: '先輩' }] }, { id: 'b2', from: '旅人', to: '陈默', log: [{ turn: 1, stage: '师兄', calls: '师兄' }] });
    const titles = a.run('titleReferred');
    assert.deepEqual([...titles(store, '先輩はどこ？')], [key('美奈')]);
    assert.deepEqual([...titles(store, '师兄在哪里？')], [key('陈默')]);
    // 장면에 있는 한 글자 한자 이름
    assert.equal(a.run('cardNamedIn')('蓮が船に乗った', store.characters[1]), true);
});

test('a Japanese or Chinese reply that uses the memory counts as using it', async () => {
    const a = await app();
    const store = a.getStore();
    store.memories.push(memory('ja', { summary: 'アリアは灯台で指輪を受け取った', entities: ['アリア'] }), memory('zh', { summary: '李明在灯塔里收到了一枚银戒指', entities: ['李明'] }));
    const echo = (id, reply) => {
        const mes = { is_user: false, mes: reply, name: 'x' };
        a.context.chat.push(mes);
        a.run(`recallAudit = { at: Date.now(), ids: ["${id}"] };`);
        a.run('auditRecallEcho')(mes, a.context.chat.length - 1);
        return store.memories.find(m => m.id === id).echoes || 0;
    };
    assert.equal(echo('ja', 'アリアは灯台で受け取った指輪をそっと撫でた。あの日のことを思い出していた。'), 1);
    assert.equal(echo('zh', '李明摸了摸那枚在灯塔里收到的银戒指，想起了那天。'), 1);
});

test('checking helpers read Japanese, Chinese and full-width text', async () => {
    const a = await app();
    assert.equal(soundsHedged('たぶん見つかったかもしれない'), true);
    assert.equal(soundsHedged('好像找到了'), true);
    assert.deepEqual(ungroundedFigures('金貨３０枚と三十枚、十分だった', '金貨30枚'), []);
    assert.deepEqual(ungroundedFigures('金貨５０枚', '金貨30枚'), ['50']);
    assert.deepEqual(ungroundedFigures('欠了一万两千', '欠了12000'), []);
    assert.deepEqual(collectEchoPhrases(['彼女は小さく息を呑んだ。そして笑った。', '彼は小さく息を呑んだ。窓の外を見た。', '美奈は小さく息を呑んだ。', 'アリアは小さく息を呑んだ。']).map(r => r.phrase), ['小さく息を呑んだ']);
    assert.deepEqual(collectEchoPhrases(['他轻轻叹了一口气，看向窗外。', '她轻轻叹了一口气，没有说话。', '李明轻轻叹了一口气。']).map(r => r.phrase), ['轻轻叹了一口气']);
    assert.equal(a.run('firstSentence')('アリアは笑った。そして窓を開けた。'), 'アリアは笑った。');
});

test('a fixed summary language never asks for the verbatim fields to be translated, and Chinese is offered', async () => {
    const a = await app();
    const L = a.run('LANG_DIRECTIVES');
    for (const k of ['ko', 'en', 'ja', 'zh', 'hybrid']) assert.match(L[k], /"said"/, k);
    assert.doesNotMatch(L.en, /Translate everything, including dialogue/);
    a.getSettings().summaryLanguage = 'en';
    assert.match(a.run('languageTail')(), /except the verbatim fields/);
});

test('folding keeps a short turning point that survives in another word form, and skips the check when the summary language changed', async () => {
    const a = await app();
    const store = a.getStore();
    a.getSettings().eraKeep = 3;
    const fold = async (milestone, reply) => {
        store.arcSummaries = [1, 2, 3, 4, 5].map(n => ({ id: `a${n}`, fromTurn: n * 10, toTurn: n * 10 + 9, text: `PLOT:\n- ${n}번째 시대의 일` }));
        store.milestones = [milestone];
        let calls = 0;
        a.context.generateRaw = async () => { calls++; return reply; };
        await a.run('maybeFoldEras')(store);
        return calls;
    };
    assert.equal(await fold({ id: 'e1', title: '고백', summary: '옥상에서 마음을 전했다', grade: 'major', turnIndex: 12 }, 'PLOT:\n- 아리아가 옥상에서 고백했다.'), 1);
    assert.equal(await fold({ id: 'e2', title: 'The confession', summary: 'Aria confessed on the roof', grade: 'major', turnIndex: 12 }, 'PLOT:\n- 시장에서 물건을 샀다.'), 1, 'an English turning point is not compared with a Korean summary');
    assert.deepEqual(verbStems('지웠다').includes('집'), false);
});

test('with an English summary language, a Korean chat still finds the memory in Korean — the record keeps a few chat-language words', async () => {
    const a = await app();
    const store = a.getStore();
    a.getSettings().summaryLanguage = 'en';
    a.getSettings().recordBatch = 1;
    a.getSettings().chunkTurns = 50;
    store.characters.push({ id: 'c1', name: '아리아', aliases: [] });
    const chat = a.context.chat;
    chat.push({ is_user: true, mes: '창고 열쇠는 네가 가지고 있어.', name: '여행자' },
        { is_user: false, mes: '여행자는 등대 창고 열쇠를 외투 주머니에 넣었다. "잃어버리지 마." 아리아가 조용히 말했다.', name: '아리아' });
    let asked = '';
    a.context.generateRaw = async ({ prompt, systemPrompt }) => {
        asked = `${systemPrompt}\n${prompt[0].content}`;
        return JSON.stringify({ digest: 'The traveler pocketed the storeroom key.', weight: 0.5, time_passed: '0',
            memories: [{ kind: 'item', summary: 'The traveler keeps the lighthouse storeroom key in his coat pocket', importance: 0.6, entities: ['여행자'], recall: ['storeroom key', 'coat pocket'] }] });
    };
    assert.equal(await a.run('commitTurns')([chat.length - 1]), true);
    assert.match(asked, /"recall" cues stay in the chat's own language/);
    const m = store.memories.find(x => !(x.tags || []).includes('episode_raw'));
    assert.ok(m.cues?.includes('창고') && m.cues.includes('열쇠'), `cues: ${m.cues}`);
    assert.ok(!m.cues.some(c => /었다$/.test(c)), 'inflected verbs are not search words');
    for (let i = 0; i < 6; i++) store.memories.push(withVec(a, memory(`f${i}`, { summary: `The traveler and 아리아 walked by the harbor talking about the ${['wind', 'sea', 'market'][i % 3]}`, entities: ['아리아'], turnIndex: 1, mesId: -1 })));
    const found = (await a.retrieveMemories('창고 열쇠 누가 갖고 있지?', [], '')).selected.map(x => x.id);
    assert.equal(found[0], m.id);
    // 같은 말로 쓰인 채팅에서는 아무것도 덧붙이지 않는다
    assert.deepEqual([...a.run('crossLangCues')({ summary: '여행자가 창고 열쇠를 가졌다' }, { user: '', reply: '창고 열쇠는 네가 가지고 있어.' }, store)], []);
});

test('a few stray foreign words do not switch a Korean or English text to Japanese/Chinese handling', async () => {
    const { isNoSpaceCjk } = await import('../craft-engine.mjs');
    assert.equal(isNoSpaceCjk('아리아가 창밖을 보며 少し 한숨을 쉬었다'), false);
    assert.equal(isNoSpaceCjk('She felt a sudden 感觉 of dread'), false);
    assert.equal(isNoSpaceCjk('美奈 gave Elena a ring at the harbor'), false);
    assert.equal(isNoSpaceCjk('Elenaは古い懐中時計を隠した'), true);
    assert.equal(isNoSpaceCjk('うん'), true);
    // 영어 글에 한자가 한 글자 튀어도 반복 표현은 띄어쓰기를 지킨 채 찾는다
    assert.deepEqual(collectEchoPhrases(['She let out a breath she did not know she was holding 息.', 'He let out a breath he did not know he was holding.', 'Aria let out a breath 美 she did not know she was holding.']).map(r => r.phrase), ['let out a breath']);
    const a = await app();
    assert.match(a.run('LANG_DIRECTIVES').auto, /stray words/);
});

test('mixed scripts and English contractions split into clean words; Traditional and Simplified Chinese meet', async () => {
    const { toSimp } = await import('../craft-engine.mjs');
    assert.deepEqual(wordsOf('Elena가 웃었다'), ['elena', '웃었다']);
    assert.deepEqual(wordsOf('Marcus의 외투'), ['marcus', '외투']);
    assert.deepEqual(wordsOf("Marcus's ship didn't sink"), ['marcus', 'ship', 'did', 'sink']);
    assert.deepEqual(wordsOf("I can't and won't"), ['i', 'can', 'and', 'will']);
    assert.equal(toSimp('燈塔'), '灯塔');
    assert.equal(toSimp('アリアは間に合った'), 'アリアは間に合った', 'Japanese text is left as it is');
    assert.ok(wordsOf('陳遠把鐵門鑰匙藏在書櫃後面').includes('钥匙'));
    const a = await app();
    assert.equal(a.run('entityKey')('陳遠'), a.run('entityKey')('陈远'));
});

test('small fixes: 不可能 is not hedging, English -e stems only where they belong, a single kanji is not counted twice', async () => {
    assert.equal(soundsHedged('已经不可能回去'), false);
    assert.equal(soundsHedged('可能找到了'), true);
    assert.deepEqual(enStems('working'), ['work']);
    assert.deepEqual(enStems('watching'), ['watch']);
    assert.ok(enStems('forging').includes('forge'));
});

test('when a question has a topic, a memory that only shares the person\'s name steps back', async () => {
    const a = await app();
    const store = a.getStore();
    store.characters.push({ id: 'c1', name: '카엘', aliases: [] });
    for (let i = 0; i < 6; i++) store.memories.push(withVec(a, memory(`n${i}`, { summary: `여행자가 시장에서 ${i}번째 물건을 샀다`, turnIndex: 5 + i })));
    // 같은 사람 · 같은 때의 두 기억 — 동점에서 내용(노래 ↔ 자장가)이 맞은 쪽이 이겨야 한다
    store.memories.push(withVec(a, memory('oath', { summary: '카엘이 성문 앞에서 기사단에게 맹세했다', entities: ['카엘'], turnIndex: 20 })));
    store.memories.push(withVec(a, memory('song', { summary: '카엘이 술에 취해 고향 자장가를 흥얼거렸다', entities: ['카엘'], turnIndex: 20 })));
    const r = await a.retrieveMemories('카엘이 부르던 노래', [], '');
    assert.equal(r.selected[0].id, 'song');
    assert.match(r.trace.get('oath').reason, /이름만 겹쳐/);
    assert.doesNotMatch(r.trace.get('song').reason, /이름만 겹쳐/);
    // 이름만 물으면 아무도 뒤로 가지 않는다
    assert.doesNotMatch((await a.retrieveMemories('카엘', [], '')).trace.get('oath')?.reason || '', /이름만 겹쳐/);
});

test('chat-language cues are nouns: no Japanese verb pieces, no Korean pronouns, and names in the summary do not hide the language gap', async () => {
    const a = await app();
    const store = a.getStore();
    store.characters.push({ id: 'c1', name: '結衣', aliases: [] }, { id: 'c2', name: '翔', aliases: [] }, { id: 'c3', name: '보라', aliases: [] }, { id: 'c4', name: '서윤', aliases: [] }, { id: 'c5', name: '하은', aliases: [] });
    const cues = a.run('crossLangCues');
    const ja = [...cues({ summary: 'Yui gave Sho an old compass at the station.', said: '駅でこれを渡したかった', entities: ['結衣', '翔'], hints: [] }, { user: 'それ何？', reply: '結衣は駅のホームで古い羅針盤を翔に渡した。「駅でこれを渡したかった」' }, store)];
    assert.ok(ja.includes('羅針盤') && ja.includes('ホーム'), `ja: ${ja}`);
    assert.ok(!ja.some(w => /^\p{Script=Hiragana}+$/u.test(w) || w === '渡'), `no verb pieces: ${ja}`);
    const ko = [...cues({ summary: 'Bora admitted she had been afraid of thunder since childhood.', entities: ['보라'], hints: [] }, { user: '천둥 무서워?', reply: '보라는 어릴 때부터 천둥이 치면 이불 속에 숨었다고 털어놓았다. 그녀는 웃으며 괜찮다고 했지만 손이 떨렸다.' }, store)];
    assert.equal(ko[0], '천둥', `ko: ${ko}`);
    assert.ok(ko.includes('이불') && !ko.some(w => ['그녀는', '속에', '손이', '보라'].includes(w)), `ko: ${ko}`);
    // 요약 속 원문 이름 때문에 영어 요약이 한국어로 보이지 않는다
    assert.ok([...cues({ summary: '서윤 and 하은 argued', entities: ['서윤', '하은'], hints: [] }, { user: '왜 싸웠어?', reply: '서윤과 하은은 깨진 등불 때문에 다투었다.' }, store)].includes('등불'));
});

test('old memories summarised in another language get chat-language cues once, from the unchanged message they were written from', async () => {
    const a = await app();
    const store = a.getStore();
    store.characters.push({ id: 'c1', name: '아리아', aliases: [] });
    const chat = a.context.chat;
    const pairs = [['반지 받아 줄래?', '아리아는 부두에서 여행자에게 은반지를 건넸다.'], ['열쇠는?', '여행자는 등대 창고 열쇠를 외투 주머니에 넣었다.'], ['오늘 뭐 했어?', '아리아는 시장에서 사과를 샀다.']];
    const ids = ['ring', 'key', 'apple'], sums = ['아리아 gave the traveler a silver ring at the docks', 'The traveler keeps the lighthouse storeroom key', '아리아 bought apples at the market'];
    pairs.forEach(([u, r], i) => {
        chat.push({ is_user: true, mes: u, name: '여행자' }, { is_user: false, mes: r, name: '아리아' });
        const mesId = chat.length - 1;
        store.turns.push({ id: `t${i}`, mesId, mesHash: a.mesHashOf(chat[mesId]), turnIndex: i + 1, summary: '' });
        store.memories.push(withVec(a, memory(ids[i], { summary: sums[i], entities: i === 1 ? [] : ['아리아'], turnIndex: i + 1, mesId })));
    });
    chat[5].mes = '아리아는 시장에서 배를 샀다.'; // 기록한 뒤 바뀐(스와이프) 답 — 엉뚱한 단서를 붙이지 않는다
    for (let i = 0; i < 6; i++) store.memories.push(withVec(a, memory(`f${i}`, { summary: `아리아 and the traveler walked by the harbor talking about the ${['wind', 'sea'][i % 2]}`, entities: ['아리아'], turnIndex: 10 + i, mesId: -1 })));
    assert.equal((await a.retrieveMemories('창고 열쇠 누가 갖고 있지?', [], '')).selected[0]?.id, 'key');
    assert.equal(store.cuesRev, 4);
    assert.ok(store.memories.find(m => m.id === 'ring').cues.includes('은반지'));
    assert.equal(store.memories.find(m => m.id === 'apple').cues, undefined);
    assert.equal((await a.retrieveMemories('부두에서 받은 은반지 기억나?', [], '')).selected[0]?.id, 'ring');
});

test('a person\'s name-only memories step back only when another of that person\'s memories matched the topic', async () => {
    const a = await app();
    const store = a.getStore();
    store.characters.push({ id: 'c1', name: 'Elena', aliases: [] }, { id: 'c2', name: 'Iris', aliases: [] });
    store.memories.push(withVec(a, memory('cup', { summary: 'Elena accidentally broke her favorite teacup', entities: ['Elena'], turnIndex: 20 })));
    store.memories.push(withVec(a, memory('bread', { summary: 'Elena buys rye bread every morning', entities: ['Elena'], turnIndex: 20 })));
    store.memories.push(withVec(a, memory('tattoo', { summary: 'Iris has a small star tattoo on her wrist', entities: ['Iris'], turnIndex: 20 })));
    // "ruin"은 어느 Elena 기억과도 안 맞는다(의역) — Elena 기억을 깎으면 다른 사람 기억에 밀릴 뿐이다
    const r = await a.retrieveMemories('What did Elena ruin?', [], '');
    assert.doesNotMatch(r.trace.get('cup')?.reason || '', /이름만 겹쳐/);
    assert.doesNotMatch(r.trace.get('bread')?.reason || '', /이름만 겹쳐/);
    // "smash"는 같은 뜻 묶음으로 "broke"와 만난다 — 깨진 찻잔이 앞선다
    const r2 = await a.retrieveMemories('What did Elena smash?', [], '');
    assert.equal(r2.selected[0]?.id, 'cup');
});

test('numbers keep their Korean unit, English -e stems, more Traditional characters, and Traditional/Simplified duplicates match', async () => {
    const { toSimp } = await import('../craft-engine.mjs');
    assert.deepEqual(wordsOf('10시 약속'), ['10시', '약속']);
    assert.deepEqual(wordsOf('200원'), ['200원']);
    assert.deepEqual(enStems('hoping'), ['hope']);
    assert.deepEqual(enStems('hopping'), ['hop']);
    assert.deepEqual(enStems('singing'), ['sing']);
    assert.deepEqual(enStems('scared'), ['scare']);
    assert.deepEqual(enStems('loved'), ['love']);
    assert.equal(toSimp('時間過得很快'), '时间过得很快');
    const a = await app();
    assert.equal(a.run('textOverlap')('李明在灯塔里收到了戒指', '李明在燈塔裡收到了戒指'), 1);
    // 한국어 문장 속 긴 일본어 인용 — 한국어 쪽 반복 표현은 띄어 쓴 대로 찾는다
    assert.deepEqual(collectEchoPhrases(['아리아가 「ありがとうございます本当に」라고 했다. 그녀는 조용히 숨을 고르며 창밖을 보았다.', '여행자가 웃자 그녀는 조용히 숨을 고르며 고개를 끄덕였다.', '바람이 불었다. 그녀는 조용히 숨을 고르며 문을 닫았다.']).map(r => r.phrase), ['조용히 숨을 고르며']);
});

test('with a summary in another language, a reply that uses the memory\'s chat-language cues counts as using it, and a memory without cues is not cooled down', async () => {
    const a = await app();
    const store = a.getStore();
    store.characters.push({ id: 'c1', name: '아리아', aliases: [] });
    store.memories.push(memory('ring', { summary: '아리아 gave the traveler a silver ring at the docks', entities: ['아리아'], cues: ['은반지', '부두'], importance: 0.6 }),
        memory('old', { summary: '아리아 lost the lighthouse storeroom key', entities: ['아리아'], importance: 0.6 }));
    const echo = (id, reply) => {
        const mes = { is_user: false, mes: reply, name: 'x' };
        a.context.chat.push(mes);
        a.run(`recallAudit = { at: Date.now(), ids: ["${id}"] };`);
        a.run('auditRecallEcho')(mes, a.context.chat.length - 1);
        return store.memories.find(m => m.id === id);
    };
    assert.equal(echo('ring', '아리아는 부두에서 받은 은반지를 손가락으로 천천히 매만지며 조용히 웃었다. 바람이 불어왔다.').echoes, 1);
    // 채팅 말 단서가 없는 옛 기억은 판정하지 않는다 — 영어 요약 낱말이 한국어 답에 없다고 "무시됨"으로 식히지 않는다
    for (let i = 0; i < 5; i++) echo('old', '아리아는 창가에 앉아 오래도록 바다를 바라보았다. 바람이 조용히 불었다.');
    const old = store.memories.find(m => m.id === 'old');
    assert.equal(old.coldRun || 0, 0);
    assert.equal(old.importance, 0.6);
});

test('Korean cue words: two-syllable nouns survive, particles come off only where they fit, verb forms and adverbs stay out', async () => {
    const { evalKoCue } = await import('../craft-engine.mjs');
    for (const n of ['바다', '지도', '사과', '가을', '도로', '종이', '작가', '회의', '창고', '편지', '장면', '이불', '하늘', '겨울', '어머니', '의자', '가게', '강아지', '고양이', '목걸이', '벽난로', '꽃가게', '몸무게', '앞면', '매거진', '단백질'])
        assert.equal(evalKoCue(n)?.key, n, n);
    for (const [w, k] of [['열쇠는', '열쇠'], ['바다를', '바다'], ['가을에', '가을'], ['고양이가', '고양이'], ['저녁에는', '저녁'], ['어머니께서', '어머니'], ['등대에서', '등대']])
        assert.equal(evalKoCue(w)?.key, k, w);
    for (const [w, next = ''] of [['갖고'], ['읽고'], ['걸어'], ['돌아가지'], ['돌아오는'], ['만드는'], ['찢어진'], ['무서워'], ['차가운'], ['낡은'], ['먹는'], ['서툴게'], ['조용히'], ['오래된'], ['어릴', '때부터'], ['속에'], ['손이']])
        assert.equal(evalKoCue(w, next), null, w);
    // 뒤 낱말이 매인 이름씨일 때만 "-ㄹ 때" 꼴로 본다
    assert.equal(evalKoCue('등불', '때문에')?.key, '등불');
    assert.equal(evalKoCue('은반지를', '건넸다')?.key, '은반지');
});

test('memories from one reply split its sentences: each gets the words of its own event', async () => {
    const a = await app();
    const store = a.getStore();
    store.characters.push({ id: 'c1', name: '아리아', aliases: [] }, { id: 'c2', name: '보라', aliases: [] });
    const ms = [{ summary: 'Aria bought a silver ring at the market', entities: ['아리아'], hints: [] }, { summary: 'Aria and Bora quarreled at the docks', entities: ['아리아', '보라'], hints: [] }, { summary: 'Aria lost the lighthouse storeroom key', entities: ['아리아'], hints: [] }];
    const got = a.run('assignTurnCues')(ms, { user: '오늘 어땠어?', reply: '아리아는 시장에서 은반지를 샀다. 돌아오는 길에 보라와 부두에서 크게 다투었다. 저녁에는 등대 창고 열쇠를 잃어버렸다.' }, store);
    assert.ok(got.get(ms[0]).includes('은반지') && !got.get(ms[0]).includes('열쇠'), `ring: ${got.get(ms[0])}`);
    assert.ok(got.get(ms[1]).includes('부두') && !got.get(ms[1]).includes('은반지'), `quarrel: ${got.get(ms[1])}`);
    assert.ok(got.get(ms[2]).includes('열쇠') && !got.get(ms[2]).includes('부두'), `key: ${got.get(ms[2])}`);
    // 일본어: 이름 조각 · 동사 뿌리 · 맺음 앞 이름씨
    store.characters.push({ id: 'c3', name: '花音', aliases: [] });
    const ja = [...a.run('crossLangCues')({ summary: 'Kanon kept a key.', entities: ['花音'], hints: [] }, { user: '', reply: '花音は庭で花を摘んだ。それは鍵だった。鍋で煮詰めていた。' }, store)];
    assert.ok(ja.includes('花') && ja.includes('鍵') && !ja.includes('音') && !ja.includes('煮'), `ja: ${ja}`);
});

test('in a Japanese chat, kanji-only text is not turned into Simplified Chinese, so a kanji-only cue and a question with kana meet', async () => {
    const a = await app();
    const store = a.getStore();
    store.turnCounter = 40;
    store.characters.push({ id: 'c1', name: '結衣', aliases: [] }, { id: 'c2', name: '蒼太', aliases: [] });
    for (const t of ['結衣は窓辺で本を読んでいた。', '蒼太はお茶を淹れて隣に座った。', '「今日は静かだね」と結衣が言った。']) a.context.chat.push({ is_user: false, mes: t, name: '結衣' }, { is_user: true, mes: 'うん、そうだね。', name: '旅人' });
    store.memories.push(withVec(a, memory('watch', { summary: 'Yui hid the pocket watch behind the library shelf', entities: ['結衣'], cues: ['懐中時計', '図書館', '本棚'], turnIndex: 5 })));
    store.memories.push(withVec(a, memory('bell', { summary: 'Yui rang the shrine bell at dawn', entities: ['結衣'], cues: ['神社', '鈴', '夜明け'], turnIndex: 9 })));
    for (let i = 0; i < 6; i++) store.memories.push(withVec(a, memory(`f${i}`, { summary: `Yui and the traveler walked by the harbor talking about the ${['wind', 'sea'][i % 2]}`, entities: ['結衣'], turnIndex: 10 + i })));
    const r = await a.retrieveMemories('結衣の時計は？', [], '');
    assert.equal(r.selected[0]?.id, 'watch');
    assert.match(r.trace.get('watch').reason, /時計/);
    assert.equal(store.simpMode, 'ja');
    // 중국어 채팅은 그대로 번체 · 간체를 맞춘다
    const { toSimp, setSimpMode } = await import('../craft-engine.mjs');
    setSimpMode(true);
    assert.equal(toSimp('燈塔'), '灯塔');
});

test('cues picked by the earlier picker are picked again once, only from an unchanged message', async () => {
    const a = await app();
    const store = a.getStore();
    store.characters.push({ id: 'c1', name: '채원', aliases: [] });
    const chat = a.context.chat;
    chat.push({ is_user: true, mes: '매실청 만드는 법 적어 뒀어?', name: '여행자' }, { is_user: false, mes: '채원은 할머니가 만드는 매실청 비법을 파란 공책에 꼼꼼히 옮겨 적었다.', name: '채원' });
    store.turns.push({ id: 't1', mesId: 1, mesHash: a.mesHashOf(chat[1]), turnIndex: 1, summary: '' });
    store.memories.push(withVec(a, memory('recipe', { summary: "채원 copied her grandmother's plum syrup recipe into a blue notebook", entities: ['채원'], cues: ['할머니', '만드', '꼼꼼히'], turnIndex: 1, mesId: 1 })));
    store.cuesRev = 1;
    await a.retrieveMemories('매실청 비법', [], '');
    const m = store.memories.find(x => x.id === 'recipe');
    assert.ok(m.cues.includes('매실청') && m.cues.includes('공책') && !m.cues.includes('만드'), `cues: ${m.cues}`);
    assert.equal(store.cuesRev, 4);
});

test('a pledge written in the summary language gets chat-language cues, so an old thread that comes back in the scene is picked again', async () => {
    const { pickPledges } = await import('../craft-engine.mjs');
    const a = await app();
    const store = a.getStore();
    store.characters.push({ id: 'c1', name: '아리아', aliases: [] }, { id: 'c2', name: '보라', aliases: [] });
    const chat = a.context.chat;
    chat.push({ is_user: true, mes: '그 편지 누가 보낸 거야?', name: '여행자' },
        { is_user: false, mes: '아리아는 서랍에서 익명 편지를 꺼냈다. 봉투에는 보낸 사람의 이름이 없었다. 바람이 창문을 두드렸다.', name: '아리아' });
    store.turns.push({ id: 't1', mesId: 1, mesHash: a.mesHashOf(chat[1]), turnIndex: 3, summary: '' });
    const lock = { id: 'l1', kind: 'keep_unresolved', summary: 'Who sent the anonymous letter stays unrevealed', status: 'active', priority: 2, turnIndex: 3 };
    store.locks.push(lock);
    store.memories.push(withVec(a, memory('m1', { summary: 'Aria found an anonymous letter in the drawer', entities: ['아리아'], turnIndex: 3, mesId: 1 })));
    await a.retrieveMemories('편지', [], '');
    assert.ok(lock.cues?.includes('편지'), `lock cues: ${lock.cues}`);
    assert.equal(store.cuesRev, 4);
    // 오래 지난 떡밥: 영어 서약 글만으로는 한국어 장면과 닿지 않지만, 단서로는 닿는다
    const scene = '아리아는 다시 그 익명 편지를 펼쳐 보았다. 봉투의 글씨가 낯익었다.';
    const overlap = a.run('textOverlap');
    assert.equal(pickPledges([{ ...lock, cues: undefined }], { turnNow: 80, sceneText: scene, overlap }).length, 0);
    assert.equal(pickPledges([lock], { turnNow: 80, sceneText: scene, overlap }).length, 1);
});

test('a name with a particle in the question does not favour memories that happen to use the same particle, and "깬 게 · 빌린 거" reach the verb', async () => {
    const { adnominalStems, verbStems } = await import('../craft-engine.mjs');
    assert.deepEqual([...adnominalStems(['세린이', '깬', '게', '뭐였지'])], ['깨']);
    assert.deepEqual([...adnominalStems(['빌린', '거', '뭐였지'])], ['빌리']);
    assert.deepEqual([...adnominalStems(['받은', '거야'])], ['받']);
    assert.deepEqual([...adnominalStems(['산', '거울'])], [], 'a noun after it is not a dependent noun');
    assert.ok(verbStems('깨뜨렸다').includes('깨'));
    const a = await app();
    const store = a.getStore();
    store.characters.push({ id: 'c1', name: '마르코', aliases: [] });
    assert.equal(a.run('bareNamesInText')('마르코가 만드는 요리', store), '마르코 만드는 요리');
    store.memories.push(withVec(a, memory('coin', { summary: '마르코가 항구에서 낡은 금화를 주웠다', entities: ['마르코'], turnIndex: 40 })));
    store.memories.push(withVec(a, memory('cook', { summary: '마르코는 선원들에게 생선 스튜를 끓여 준다', entities: ['마르코'], turnIndex: 20 })));
    for (let i = 0; i < 6; i++) store.memories.push(withVec(a, memory(`f${i}`, { summary: `여행자가 시장에서 ${i}번째 물건을 샀다`, turnIndex: 10 + i })));
    assert.equal((await a.retrieveMemories('마르코가 끓여 주는 스튜', [], '')).selected[0]?.id, 'cook');
});

test('verb forms that look like two-syllable nouns and Japanese okurigana after a particle-shaped kana are not cues; nouns the chat uses with a particle stay', async () => {
    const a = await app();
    const store = a.getStore();
    store.characters.push({ id: 'c1', name: '세린', aliases: [] }, { id: 'c2', name: '레온', aliases: [] }, { id: 'c3', name: '花音', aliases: [] });
    for (let i = 0; i < 12; i++) a.context.chat.push({ name: 'x', is_user: i % 2 === 0, mes: ['그녀는 사진을 오래 보았다.', '범인이 누구인지 몰랐다.', '바람이 불었다.'][i % 3], extra: {} });
    const cues = (reply) => [...a.run('crossLangCues')({ summary: 'An English summary', entities: [], hints: [] }, { user: '', reply }, store)];
    const ko = cues('세린은 깨진 꽃병 조각을 주워 들었다. 손끝에 피가 맺혔다. 레온은 코트를 꿰매 주고 짐을 옮겨 두었다. 사진 한 장과 범인 얼굴.');
    for (const bad of ['깨진', '주워', '피가', '꿰매', '옮겨', '장과']) assert.ok(!ko.includes(bad), `${bad}: ${ko}`);
    for (const good of ['꽃병', '코트']) assert.ok(ko.includes(good), `${good}: ${ko}`);
    const ja = cues('花音は噂が広がったことに気づいた。光が窓から差した。');
    assert.ok(!ja.includes('広') && ja.includes('光') && ja.includes('噂'), `ja: ${ja}`);
});
