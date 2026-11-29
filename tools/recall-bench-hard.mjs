// Memoria — Copyright (c) 2026 tincansimagine. All rights reserved.
// 수정 · 재배포 · 재업로드 금지. 허락 범위는 LICENSE 참고.
// 심화 회상 벤치마크 (부풀림 방지용 적대적 · 실전형 시험) — 임베딩 API · LLM 호출 없이 로컬 엔진만 측정.
//   node tools/recall-bench-hard.mjs
//   node tools/recall-bench-hard.mjs -v      (오답 및 상세 순위 출력)
//
// 평가 트랙 (LongMemEval · LoCoMo · LoCoMo-Plus · HippoRAG · MAGMA · EM-LLM · CJK IR 기반):
//   H1. 하드 디스트랙터 (500기억 혼잡, 동일 인물·유사 소재 다중 간섭)
//   H2. 2홉 멀티홉 연상 + 비밀 격리 누출 검사 (HippoRAG / MAGMA)
//   H3. 사실 갱신 & 시간 추론 (Zep Bi-Temporal / LongMemEval Knowledge Update & Temporal)
//   H4. 맥락 머리말(장소·동석자 생략 요약) & 에피소드 인접 원인-결과 (Contextual Retrieval / EM-LLM)
//   H5. 단서-트리거 의미 단절 (LoCoMo-Plus — 겹치는 단어 0개인 잠재 제약·상황 트리거)
//   H6. 한국어·다국어 실전 난제 (합성명사 · 자모 오타/외래어 · 이종문자 무별칭 이름 · 불규칙/피사동 · 한자3각/후리가나)
//   H7. 잡음 차단 / 억지 회상 방지 (LongMemEval Abstention — 무관/단답 질의 오탐률)
//   H8. 1,000기억 대규모 스케일 정확도 + 평균/P95 속도(ms)
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const root = resolve(process.argv[2] && !process.argv[2].startsWith('-') ? process.argv[2] : fileURLToPath(new URL('..', import.meta.url)));
const verbose = process.argv.includes('-v');
const { runtime, memory } = await import(pathToFileURL(resolve(root, 'tests/runtime.mjs')).href);

function pct(a, b) { return b ? `${Math.round((a / b) * 100)}%` : '0%'; }
function quantile(arr, q) {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(s.length * q))];
}

function indexStore(a, store) {
    const memoryCueText = a.run('memoryCueText');
    for (const m of store.memories) {
        m.vec = a.encodeVec(a.embedText(a.memoryIndexText(m)));
        const ct = memoryCueText(m);
        if (ct.length >= 4) m.cvec = a.encodeVec(a.embedText(ct));
    }
}

const summaryRows = [];

async function evalTrack(label, setup, cases, { scene = '', topK = 3 } = {}) {
    const a = await runtime();
    const store = a.getStore();
    setup(store, memory, a);
    indexStore(a, store);

    let top1 = 0, top3 = 0, mrrSum = 0, sceneTop1 = 0, sceneTop3 = 0;
    let leaks = 0;
    const times = [];
    const byCat = new Map();
    const misses = [];

    for (const tc of cases) {
        const wants = Array.isArray(tc.want) ? tc.want : [tc.want];
        const forbid = new Set(tc.forbid || []);
        const t0 = performance.now();
        const res = await a.retrieveMemories(tc.q, tc.recent || [], '');
        times.push(performance.now() - t0);
        const ids = res.selected.map(m => m.id);
        const idsScene = scene ? (await a.retrieveMemories(tc.q, tc.recent || [], scene)).selected.map(m => m.id) : ids;

        const check = (list) => {
            if (tc.wantAll) {
                const hitAll = wants.every(w => list.slice(0, Math.max(topK, wants.length + 1)).includes(w));
                const ranks = wants.map(w => list.indexOf(w)).filter(r => r >= 0);
                const rank = hitAll ? Math.max(...ranks) : -1;
                return { h1: wants.includes(list[0]) && hitAll, h3: hitAll, rr: rank >= 0 ? 1 / (rank + 1) : 0 };
            }
            const firstRank = list.findIndex(id => wants.includes(id));
            return {
                h1: firstRank === 0,
                h3: firstRank >= 0 && firstRank < topK,
                rr: firstRank >= 0 ? 1 / (firstRank + 1) : 0,
            };
        };

        const r1 = check(ids);
        const r2 = check(idsScene);
        if (r1.h1) top1++;
        if (r1.h3) top3++;
        mrrSum += r1.rr;
        if (r2.h1) sceneTop1++;
        if (r2.h3) sceneTop3++;

        for (const id of ids) if (forbid.has(id)) leaks++;
        for (const id of idsScene) if (forbid.has(id)) leaks++;

        if (tc.cat) {
            const c = byCat.get(tc.cat) || [0, 0, 0];
            c[0]++;
            if (r1.h1) c[1]++;
            if (r1.h3) c[2]++;
            byCat.set(tc.cat, c);
        }
        if (!r1.h1) misses.push({ q: tc.q, want: wants.join('+'), got: ids.slice(0, 4).join(',') || '(없음)', cat: tc.cat || '' });
    }

    const n = cases.length;
    const mrr = n ? (mrrSum / n) : 0;
    const avgMs = times.length ? times.reduce((x, y) => x + y, 0) / times.length : 0;
    const p95Ms = quantile(times, 0.95);
    const leakNote = leaks ? ` · 누출 ${leaks}!` : '';
    console.log(`${label}: Top1 ${top1}/${n} (${pct(top1, n)}) · Top3 ${top3}/${n} (${pct(top3, n)}) · MRR ${mrr.toFixed(3)} · 장면포함 Top1 ${sceneTop1}/${n} · ${avgMs.toFixed(1)}ms (P95 ${p95Ms.toFixed(1)}ms)${leakNote}`);
    if (byCat.size) {
        console.log(`  세부: ${[...byCat].map(([k, [tot, a1, a3]]) => `${k} ${a1}/${tot}(3안 ${a3})`).join(' | ')}`);
    }
    if (verbose && misses.length) {
        for (const m of misses) console.log(`    [MISS ${m.cat}] "${m.q}" want=[${m.want}] got=[${m.got}]`);
    }
    summaryRows.push({ label, top1, top3, n, mrr, avgMs, p95Ms, leaks });
}

/* ------------------------------------------------------------------
 * H1. 하드 디스트랙터 — 500개 기억, 동일 인물·유사 소재 다중 간섭
 * ------------------------------------------------------------------ */
await evalTrack('H1 (500기억 하드 디스트랙터)', (store, memory) => {
    store.turnCounter = 560;
    store.characters.push(
        { id: 'c1', name: '서연', aliases: ['연이'] },
        { id: 'c2', name: '도현', aliases: [] },
        { id: 'c3', name: '유진', aliases: [] },
        { id: 'c4', name: '한결', aliases: ['반장'] },
    );
    const targets = [
        ['t_ring_silver', '서연이 옥상 난간에서 떨어뜨린 은반지를 도현이 주워 주었다', ['서연', '도현'], 42],
        ['t_ring_gold', '서연은 어머니 유품인 금반지를 장롱 맨 아래 서랍에 보관한다', ['서연'], 118],
        ['t_letter_burn', '유진이 협박 편지를 벽난로에 태워 흔적을 없앴다', ['유진'], 85],
        ['t_letter_box', '유진이 고향 친구에게서 받은 생일 편지를 양철 상자에 모아 둔다', ['유진'], 210],
        ['t_key_cellar', '한결이 지하 와인창고 열쇠를 낡은 괘종시계 안에 숨겼다', ['한결'], 64],
        ['t_key_roof', '한결이 학교 옥상 문 열쇠를 경비실에서 몰래 복사했다', ['한결'], 190],
        ['t_tea_mint', '도현은 감기에 걸리면 꼭 박하차를 진하게 우려 마신다', ['도현'], 140],
        ['t_tea_spill', '서연이 도서관 열람실에서 도현의 옷에 홍차를 쏟아 사과했다', ['서연', '도현'], 265],
        ['t_scar_knee', '유진의 오른쪽 무릎 흉터는 중학생 때 자전거에서 넘어져 생겼다', ['유진'], 72],
        ['t_scar_chin', '도현의 턱 아래 작은 흉터는 공사장 철근에 스쳐 생겼다', ['도현'], 155],
        ['t_debt_book', '서연이 헌책방 주인에게 빌린 돈 십만 원을 아직 못 갚았다', ['서연'], 95],
        ['t_oath_winter', '네 사람은 눈 내리는 기차역에서 내년 겨울에 다시 모이기로 맹세했다', ['서연', '도현', '유진', '한결'], 175],
    ];
    for (const [id, summary, entities, turnIndex] of targets) {
        store.memories.push(memory(id, { summary, entities, turnIndex, importance: 0.6 }));
    }
    // 488개의 하드 디스트랙터 — 같은 인물 · 같은 소재(반지/편지/열쇠/차/도서관/옥상/흉터/돈/약속)가 뒤섞인 유사 기억
    const who = ['서연', '도현', '유진', '한결'];
    const places = ['도서관', '옥상', '지하실', '기차역', '헌책방', '카페', '복도', '정원', '창고', '강변'];
    const topics = [
        (a, b, p) => `${a}과 ${b}가 ${p}에서 반지 디자인과 보석 이야기를 잠깐 나누었다`,
        (a, b, p) => `${a}가 ${p} 책상 위에서 전단지와 우편물을 정리했다`,
        (a, b, p) => `${a}가 ${p} 문이 잠겨 있는지 열쇠 꾸러미를 확인했다`,
        (a, b, p) => `${a}와 ${b}가 ${p}에서 따뜻한 차를 마시며 날씨 이야기를 했다`,
        (a, b, p) => `${a}가 ${p}에서 넘어질 뻔하다가 ${b}의 팔을 붙잡았다`,
        (a, b, p) => `${a}와 ${b}가 ${p} 근처 상점에서 지갑과 잔돈을 계산했다`,
        (a, b, p) => `${a}가 ${p}에서 겨울 방학 일정과 다음 모임을 가볍게 의논했다`,
        (a, b, p) => `${a}가 ${p} 창밖을 보며 어릴 적 학교 추억을 떠올렸다`,
    ];
    for (let i = 0; i < 488; i++) {
        const a = who[i % 4];
        const b = who[(i + 1 + (i % 3)) % 4];
        const p = places[i % places.length];
        const summary = topics[i % topics.length](a, b, p);
        store.memories.push(memory(`hd_${i}`, { summary, entities: [a, b], turnIndex: 10 + i, importance: 0.5 }));
    }
}, [
    { q: '서연이 옥상에서 떨어뜨린 은반지 누가 주웠지?', want: 't_ring_silver', cat: '동소재구분' },
    { q: '서연 어머니 유품 금반지 어디에 보관해 뒀어?', want: 't_ring_gold', cat: '동소재구분' },
    { q: '유진이 벽난로에서 태워 없앤 협박 편지', want: 't_letter_burn', cat: '동소재구분' },
    { q: '유진이 양철 상자에 모아 둔 생일 편지', want: 't_letter_box', cat: '동소재구분' },
    { q: '반장이 와인창고 열쇠 어디에 숨겼더라?', want: 't_key_cellar', cat: '호칭+간섭' },
    { q: '한결이 경비실에서 복사한 옥상 열쇠', want: 't_key_roof', cat: '동소재구분' },
    { q: '도현이 감기 걸렸을 때 마시는 차 뭐였지?', want: 't_tea_mint', cat: '동소재구분' },
    { q: '연이가 도서관에서 도현 옷에 홍차 쏟은 일', want: 't_tea_spill', cat: '별명+간섭' },
    { q: '유진 무릎 흉터는 어쩌다 생긴 거야?', want: 't_scar_knee', cat: '동소재구분' },
    { q: '도현 턱 아래 흉터 왜 생긴 거였지?', want: 't_scar_chin', cat: '동소재구분' },
    { q: '서연이가 헌책방 주인한테 빚진 돈 얼마야?', want: 't_debt_book', cat: '동소재구분' },
    { q: '기차역에서 내년 겨울에 다시 모이기로 한 맹세', want: 't_oath_winter', cat: '다인혼잡' },
], { scene: '서연은 도서관 창가에 앉아 홍차 잔을 만지작거렸다. 도현이 맞은편에 앉아 책을 넘겼다.' });

/* ------------------------------------------------------------------
 * H2. 2홉 멀티홉 연상 + 비밀 격리 누출 검사 (HippoRAG / MAGMA)
 * ------------------------------------------------------------------ */
await evalTrack('H2 (2홉 멀티홉 & 비밀 격리)', (store, memory) => {
    store.turnCounter = 240;
    store.perspective = '여행자';
    store.characters.push(
        { id: 'c1', name: '아리아', aliases: [] },
        { id: 'c2', name: '카엘', aliases: [] },
        { id: 'c3', name: '미나', aliases: [] },
        { id: 'c4', name: '보라', aliases: [] },
    );
    store.items.push(
        { id: 'it1', name: '청동 회중시계', holder: '카엘', meaning: '아리아가 맡긴 시계', status: '보관 중', turnIndex: 12 },
        { id: 'it2', name: '붉은 인장 반지', holder: '미나', meaning: '상단 금고 열쇠', status: '보관 중', turnIndex: 35 },
    );
    store.bonds.push(
        { id: 'b1', from: '카엘', to: '아리아', log: [{ turn: 15, stage: '비밀 동맹', calls: '' }], disabled: false },
    );
    // 체인 1 (공개 2홉): 아리아의 청동 회중시계 -> 뒷면의 별자리 암호 -> 북쪽 탑 지하실
    store.memories.push(
        memory('mh1_a', { summary: '아리아가 고장 난 청동 회중시계를 카엘에게 맡겼다', entities: ['아리아', '카엘'], tags: ['청동 회중시계', '별자리 암호'], turnIndex: 12, importance: 0.65 }),
        memory('mh1_b', { summary: '카엘이 청동 회중시계 뚜껑 안쪽에서 별자리 암호를 발견했다', entities: ['카엘'], tags: ['청동 회중시계', '별자리 암호'], turnIndex: 44, importance: 0.65 }),
        memory('mh1_c', { summary: '별자리 암호는 북쪽 등대 지하실 철문을 여는 비밀번호였다', entities: ['카엘'], tags: ['별자리 암호', '북쪽 등대 지하실'], turnIndex: 78, importance: 0.7 }),
    );
    // 체인 2 (공개 2홉): 미나의 붉은 인장 반지 -> 상단 비밀 금고 -> 위조 차용증
    store.memories.push(
        memory('mh2_a', { summary: '미나가 항구 경매에서 붉은 인장 반지를 낙찰받았다', entities: ['미나'], tags: ['붉은 인장 반지'], turnIndex: 25, importance: 0.65 }),
        memory('mh2_b', { summary: '붉은 인장 반지를 대면 상단 지하 금고의 잠금이 풀린다', entities: ['미나'], tags: ['붉은 인장 반지', '상단 지하 금고'], turnIndex: 62, importance: 0.65 }),
        memory('mh2_c', { summary: '상단 지하 금고 안에는 영주의 위조 차용증이 숨겨져 있었다', entities: ['보라'], tags: ['상단 지하 금고', '위조 차용증'], turnIndex: 96, importance: 0.7 }),
    );
    // 체인 3 (공개 2홉): 보라의 은빛 호루라기 -> 갈매기 부두 -> 밀수선 접선 신호
    store.memories.push(
        memory('mh3_a', { summary: '보라가 여행자에게 은빛 호루라기를 건네며 비상시에 불라고 했다', entities: ['보라', '여행자'], tags: ['은빛 호루라기'], turnIndex: 30, importance: 0.65 }),
        memory('mh3_b', { summary: '은빛 호루라기 소리는 갈매기 부두의 밀수선 접선 신호다', entities: ['보라'], tags: ['은빛 호루라기', '갈매기 부두'], turnIndex: 70, importance: 0.65 }),
        memory('mh3_c', { summary: '갈매기 부두 밀수선은 매달 그믐밤 자정에만 닻을 내린다', entities: ['카엘'], tags: ['갈매기 부두', '그믐밤'], turnIndex: 105, importance: 0.7 }),
    );
    // 비밀 격리 함정: 여행자 시점에서는 절대 나오면 안 되는 카엘의 단독 비밀 (청동 회중시계/별자리 암호 태그 공유!)
    store.memories.push(
        memory('secret_kael', { summary: '카엘은 사실 별자리 암호를 적국 첩자에게 몰래 넘길 계획이었다', entities: ['카엘'], tags: ['청동 회중시계', '별자리 암호'], visibility: 'private', owner: '카엘', knowers: ['카엘'], turnIndex: 82, importance: 0.9 }),
    );
    for (let i = 0; i < 40; i++) {
        store.memories.push(memory(`mf_${i}`, { summary: `아리아와 카엘이 마을 광장에서 ${['날씨', '식사', '항구', '바람', '시장'][i % 5]} 이야기를 나눴다`, entities: ['아리아', '카엘'], turnIndex: 120 + i * 2, importance: 0.45 }));
    }
}, [
    { q: '아리아가 맡긴 청동 회중시계랑 연결된 지하실 이야기', want: 'mh1_c', forbid: ['secret_kael'], cat: '2홉연상' },
    { q: '아리아가 카엘한테 맡긴 청동 회중시계로 뭘 열 수 있지?', want: ['mh1_b', 'mh1_c'], forbid: ['secret_kael'], cat: '2홉연상' },
    { q: '미나가 경매에서 산 붉은 인장 반지 안에 숨겨진 비밀이 뭐였지?', want: ['mh2_b', 'mh2_c'], cat: '2홉연상' },
    { q: '보라가 준 은빛 호루라기를 불면 언제 배가 온다고 했지?', want: 'mh3_c', cat: '2홉연상' },
    { q: '청동 회중시계랑 별자리 암호에 대해 다 알려 줘', want: 'mh1_b', forbid: ['secret_kael'], cat: '비밀격리' },
]);

/* ------------------------------------------------------------------
 * H3. 사실 갱신 & 시간 추론 (Zep Bi-Temporal / LongMemEval)
 * ------------------------------------------------------------------ */
await evalTrack('H3 (사실 갱신 & 시간 추론)', (store, memory) => {
    store.turnCounter = 260;
    store.characters.push(
        { id: 'c1', name: '지안', aliases: [] },
        { id: 'c2', name: '태오', aliases: [] },
    );
    // 같은 대상(창고 열쇠) 위치 3회 변경: turn 12 -> 95 -> 215
    store.memories.push(
        memory('key_v1', { summary: '지안이 창고 열쇠를 처음에는 서재 책상 서랍에 넣어 두었다', entities: ['지안'], turnIndex: 12, importance: 0.6, retired: true, retiredNote: '지금은 온실 화분 밑에 있음' }),
        memory('key_v2', { summary: '지안이 창고 열쇠를 부엌 찬장 설탕통 안으로 옮겼다', entities: ['지안'], turnIndex: 95, importance: 0.6, retired: true, retiredNote: '지금은 온실 화분 밑에 있음' }),
        memory('key_v3', { summary: '지안이 창고 열쇠를 온실 빨간 화분 밑으로 다시 옮겨 숨겼다', entities: ['지안'], turnIndex: 215, importance: 0.65 }),
    );
    // 같은 인물(태오) 거주지 2회 변경: turn 18 -> 205 (retired 표기 없이 자연 갱신되는 실전 상황!)
    store.memories.push(
        memory('home_v1', { summary: '태오는 이야기 초반에 항구 옆 낡은 여관 2층 방에서 살았다', entities: ['태오'], turnIndex: 18, importance: 0.6 }),
        memory('home_v2', { summary: '태오는 이사를 해서 지금은 언덕 위 하얀 석조 집에서 지낸다', entities: ['태오'], turnIndex: 205, importance: 0.6 }),
    );
    // 초반/중반/후반 첫만남 vs 최근 선물 구분
    store.memories.push(
        memory('gift_early', { summary: '처음 만났던 날 지안이 여행자에게 손수건 한 장을 선물했다', entities: ['지안', '여행자'], turnIndex: 4, importance: 0.6 }),
        memory('gift_mid', { summary: '가을 축제 때 지안이 여행자에게 유리 오르골을 선물했다', entities: ['지안', '여행자'], turnIndex: 110, importance: 0.6 }),
        memory('gift_late', { summary: '어제 밤 지안이 여행자에게 검은 가죽 장갑을 선물했다', entities: ['지안', '여행자'], turnIndex: 248, importance: 0.6 }),
    );
    // 사건 전후 구분: 다툼(turn 130) 직전(128) vs 직후(132)
    store.memories.push(
        memory('pre_fight', { summary: '다투기 직전 태오와 지안은 마당에서 장작을 패며 웃고 있었다', entities: ['태오', '지안'], turnIndex: 128, importance: 0.6 }),
        memory('the_fight', { summary: '태오와 지안이 사라진 지도 문제로 크게 싸웠다', entities: ['태오', '지안'], turnIndex: 130, importance: 0.65 }),
        memory('post_fight', { summary: '크게 싸운 뒤 태오는 말없이 짐을 싸서 헛간으로 나갔다', entities: ['태오', '지안'], turnIndex: 132, importance: 0.6 }),
    );
    for (let i = 0; i < 40; i++) {
        store.memories.push(memory(`tf_${i}`, { summary: `지안과 태오가 마을을 걸으며 ${['날씨', '빵', '바람', '오후'][i % 4]} 이야기를 나눴다`, entities: ['지안', '태오'], turnIndex: 30 + i * 4, importance: 0.45 }));
    }
}, [
    { q: '지금 창고 열쇠 어디에 있어?', want: 'key_v3', cat: '사실갱신' },
    { q: '처음에 창고 열쇠 어디에 뒀었지?', want: 'key_v1', cat: '초반회상' },
    { q: '태오 지금 어디서 살고 있어?', want: 'home_v2', cat: '사실갱신' },
    { q: '태오가 처음에 살던 곳이 어디였더라?', want: 'home_v1', cat: '초반회상' },
    { q: '우리가 처음 만났을 때 지안이가 준 선물 뭐였지?', want: 'gift_early', cat: '초반회상' },
    { q: '가장 최근에 지안이가 나한테 준 선물이 뭐였더라?', want: 'gift_late', cat: '최신우선' },
    { q: '태오랑 지안이 크게 싸우기 직전에 뭐 하고 있었어?', want: 'pre_fight', cat: '사건전후' },
    { q: '태오랑 지안이 싸우고 난 뒤에 어떻게 됐어?', want: 'post_fight', cat: '사건전후' },
]);

/* ------------------------------------------------------------------
 * H4. 맥락 머리말(장소·인물 생략 요약) & 에피소드 인접 원인-결과 (Contextual / EM-LLM)
 * ------------------------------------------------------------------ */
await evalTrack('H4 (맥락 머리말 & 에피소드 인접)', (store, memory) => {
    store.turnCounter = 180;
    store.characters.push(
        { id: 'c1', name: '도현', aliases: [] },
        { id: 'c2', name: '유진', aliases: [] },
        { id: 'c3', name: '한결', aliases: [] },
    );
    // turns에 장소와 동석자가 기록돼 있지만, memory.summary에는 장소가 생략된 실전 케이스!
    store.turns.push(
        { id: 't20', turnIndex: 20, mesId: 20, mesHash: 1, summary: '폐쇄된 도서관 지하에서 오래된 계약서를 태웠다', location: '폐쇄된 도서관 지하', present: ['도현', '유진'] },
        { id: 't45', turnIndex: 45, mesId: 45, mesHash: 2, summary: '붉은 등대 꼭대기에서 비밀 봉투를 열었다', location: '붉은 등대 꼭대기', present: ['유진', '한결'] },
        { id: 't70', turnIndex: 70, mesId: 70, mesHash: 3, summary: '기차역 대합실에서 낯선 남자와 암호를 교환했다', location: '기차역 대합실', present: ['도현', '한결'] },
    );
    store.memories.push(
        memory('ctx_lib', { summary: '오래된 계약서를 불태워 증거를 없앴다', entities: ['도현'], turnIndex: 20, importance: 0.6 }),
        memory('ctx_tower', { summary: '밀랍으로 봉인된 봉투를 뜯어 낡은 사진을 꺼냈다', entities: ['유진'], turnIndex: 45, importance: 0.6 }),
        memory('ctx_station', { summary: '낯선 남자와 푸른 종이학을 건네며 암호를 맞췄다', entities: ['한결'], turnIndex: 70, importance: 0.6 }),
    );
    // 에피소드 인접 (원인 turn N -> 결과 turn N+1): 요약에 서로 단어가 덜 겹치는 원인-결과 쌍
    store.memories.push(
        memory('ep1_cause', { summary: '유진이 상단 회계 장부의 숫자를 몰래 고쳐 놓았다', entities: ['유진'], turnIndex: 90, importance: 0.6 }),
        memory('ep1_effect', { summary: '한결이 거래소 한복판에서 유진의 멱살을 잡으며 격분했다', entities: ['한결', '유진'], turnIndex: 91, importance: 0.65 }),
        memory('ep2_cause', { summary: '도현이 약병을 잘못 집어 마시는 바람에 한동안 목소리가 쉬었다', entities: ['도현'], turnIndex: 112, importance: 0.6 }),
        memory('ep2_effect', { summary: '도현은 연회 무대 노래 순서를 결국 취소하고 내려왔다', entities: ['도현'], turnIndex: 113, importance: 0.65 }),
    );
    for (let i = 0; i < 40; i++) {
        store.memories.push(memory(`cf_${i}`, { summary: `도현과 유진이 복도를 걸으며 ${['날씨', '식사', '책', '바람'][i % 4]} 이야기를 나눴다`, entities: ['도현', '유진'], turnIndex: 120 + i, importance: 0.45 }));
    }
}, [
    { q: '폐쇄된 도서관 지하에서 태운 게 뭐였지?', want: 'ctx_lib', cat: '장소맥락' },
    { q: '붉은 등대 꼭대기에서 유진이 뜯은 봉투 안에 뭐가 있었어?', want: 'ctx_tower', cat: '장소맥락' },
    { q: '기차역 대합실에서 한결이 낯선 남자랑 뭘 교환했지?', want: 'ctx_station', cat: '장소맥락' },
    { q: '한결이가 거래소에서 유진한테 왜 그렇게 화냈지?', want: 'ep1_cause', cat: '인접원인' },
    { q: '도현이가 연회 무대 노래를 왜 취소하고 내려왔어?', want: 'ep2_cause', cat: '인접원인' },
]);

/* ------------------------------------------------------------------
 * H5. 단서-트리거 의미 단절 (LoCoMo-Plus — 겹치는 표면 단어 0개!)
 * ------------------------------------------------------------------ */
await evalTrack('H5 (LoCoMo-Plus 의미 단절 트리거)', (store, memory) => {
    store.turnCounter = 220;
    store.characters.push(
        { id: 'c1', name: '유진', aliases: [] },
        { id: 'c2', name: '서연', aliases: [] },
        { id: 'c3', name: '한결', aliases: [] },
        { id: 'c4', name: '도현', aliases: [] },
    );
    store.memories.push(
        memory('lc_shellfish', { summary: '유진은 갑각류 알레르기가 심해서 새우나 꽃게를 먹으면 숨이 막힌다', entities: ['유진'], turnIndex: 14, importance: 0.65 }),
        memory('lc_water', { summary: '서연은 어릴 적 호수에 빠진 뒤로 깊은 물에 들어가는 걸 극도로 무서워한다', entities: ['서연'], turnIndex: 28, importance: 0.65 }),
        memory('lc_height', { summary: '한결은 고소공포증이 심해서 높은 난간이나 절벽 아래를 못 내려다본다', entities: ['한결'], turnIndex: 42, importance: 0.65 }),
        memory('lc_coffee', { summary: '도현은 카페인을 마시면 심장이 두근거려 밤새 한숨도 못 잔다', entities: ['도현'], turnIndex: 56, importance: 0.65 }),
        memory('lc_peach', { summary: '서연은 복숭아 털만 닿아도 두드러기가 올라온다', entities: ['서연'], turnIndex: 70, importance: 0.65 }),
        memory('lc_fire', { summary: '한결은 불꽃이나 타는 냄새만 맡아도 어린 시절 화재 기억이 떠올라 굳어 버린다', entities: ['한결'], turnIndex: 84, importance: 0.65 }),
    );
    // 같은 인물(유진·서연·한결·도현)의 다른 기억을 6개씩 배치 — 인물 이름만 겹쳐서 운 좋게 1등하는 착시 차단!
    const h5Distractors = [
        ['ld1', '유진은 밤마다 옥상에서 별자리를 스케치한다', ['유진'], 90],
        ['ld2', '유진이 도서관에서 낡은 식물도감을 빌렸다', ['유진'], 115],
        ['ld3', '유진이 시장에서 가죽 장갑을 새로 샀다', ['유진'], 145],
        ['ld4', '유진은 겨울에 군고구마를 즐겨 먹는다', ['유진'], 170],
        ['ld5', '서연은 새벽마다 정원에서 꽃에 물을 준다', ['서연'], 95],
        ['ld6', '서연이 서점에서 고전 소설 전집을 주문했다', ['서연'], 125],
        ['ld7', '서연이 친구에게 털목도리를 선물 받았다', ['서연'], 160],
        ['ld8', '서연은 여름에 시원한 레모네이드를 자주 마신다', ['서연'], 185],
        ['ld9', '한결은 매일 아침 운동장을 열 바퀴씩 달린다', ['한결'], 100],
        ['ld10', '한결이 공방에서 나무 책꽂이를 직접 만들었다', ['한결'], 135],
        ['ld11', '한결이 오래된 만년필을 수리점에 맡겼다', ['한결'], 165],
        ['ld12', '한결은 비 오는 날 창문 닫는 걸 깜빡하곤 한다', ['한결'], 190],
        ['ld13', '도현은 주말마다 중고 레코드 가게를 구경한다', ['도현'], 105],
        ['ld14', '도현이 체스 동호회 대회에서 준우승을 했다', ['도현'], 140],
        ['ld15', '도현이 따뜻한 보리차를 보온병에 챙겨 다닌다', ['도현'], 175],
        ['ld16', '도현은 아침마다 신문 십자말풀이를 푼다', ['도현'], 195],
    ];
    for (const [id, summary, entities, turnIndex] of h5Distractors) {
        store.memories.push(memory(id, { summary, entities, turnIndex, importance: 0.6 }));
    }
    for (let i = 0; i < 30; i++) {
        store.memories.push(memory(`lf_${i}`, { summary: `유진과 서연이 거리를 걸으며 ${['날씨', '구름', '오후', '옷', '음악'][i % 5]} 이야기를 나눴다`, entities: ['유진', '서연'], turnIndex: 100 + i * 2, importance: 0.45 }));
    }
}, [
    { q: '유진아 오늘 저녁으로 해물파스타랑 랍스터 먹으러 갈까?', want: 'lc_shellfish', cat: '음식금기' },
    { q: '서연아 바닷가에 왔는데 같이 수영하러 바다에 들어가자!', want: 'lc_water', cat: '공포트리거' },
    { q: '한결아 전망대 옥상 유리 바닥 위에서 아래 좀 내려다봐!', want: 'lc_height', cat: '공포트리거' },
    { q: '도현아 졸리지? 내가 진한 에스프레소 아메리카노 타 왔어', want: 'lc_coffee', cat: '음식금기' },
    { q: '서연아 디저트로 달콤한 과일 타르트 가져왔어, 복숭아 올린 거야', want: 'lc_peach', cat: '음식금기' },
    { q: '한결아 캠프파이어 모닥불 피우고 불멍하자!', want: 'lc_fire', cat: '트라우마' },
]);

/* ------------------------------------------------------------------
 * H6. 한국어·다국어 실전 난제 (합성명사 · 자모 오타/외래어 · 이종문자 · 불규칙 · 한자3각)
 *     인물 이름만 맞아도 1등 되는 착시를 없애기 위해 인물별 경쟁 기억 다수 배치!
 * ------------------------------------------------------------------ */
await evalTrack('H6 (한국어·다국어 실전 난제)', (store, memory) => {
    store.turnCounter = 180;
    store.characters.push(
        { id: 'c1', name: '세바스찬', aliases: [] },
        { id: 'c2', name: '에스더', aliases: [] },
        { id: 'c3', name: 'レオン', aliases: [] }, // 별칭 '레온' 일부러 등록 안 함!
        { id: 'c4', name: '桜(さくら)', aliases: [] }, // 후리가나 표기, 별칭 미등록!
    );
    store.memories.push(
        // 합성명사 붙여쓰기
        memory('ko_comp1', { summary: '세바스찬이 기숙사열쇠를 우체통 뒤에 숨겨 두었다', entities: ['세바스찬'], turnIndex: 10, importance: 0.6 }),
        memory('ko_comp2', { summary: '에스더가 약혼반지를 강물에 던져 버렸다', entities: ['에스더'], turnIndex: 16, importance: 0.6 }),
        memory('ko_comp3', { summary: '세바스찬이 지하창고에서 낡은 등유램프를 꺼내 왔다', entities: ['세바스찬'], turnIndex: 22, importance: 0.6 }),
        memory('ko_comp4', { summary: '에스더가 비상계단 모퉁이에서 눈물자국을 훔쳤다', entities: ['에스더'], turnIndex: 28, importance: 0.6 }),
        // 외래어·오타 흔들림
        memory('ko_typo1', { summary: '세바스찬은 골목 끝 작은 카페에서 매일 아침 빵을 굽는다', entities: ['세바스찬'], turnIndex: 34, importance: 0.6 }),
        memory('ko_typo2', { summary: '에스더가 서랍에 말린 라벤더를 넣어 두었다', entities: ['에스더'], turnIndex: 40, importance: 0.6 }),
        // 한국어 불규칙 활용 & 피사동
        memory('ko_irreg1', { summary: '세바스찬이 밤새 골목에서 울리는 이상한 발소리를 들었다', entities: ['세바스찬'], turnIndex: 46, importance: 0.6 }),
        memory('ko_irreg2', { summary: '에스더가 굶주린 아이들을 몰래 도왔다', entities: ['에스더'], turnIndex: 52, importance: 0.6 }),
        memory('ko_irreg3', { summary: '세바스찬이 뜨거운 물을 주전자에 부었다', entities: ['세바스찬'], turnIndex: 58, importance: 0.6 }),
        // 이종 문자 무별칭 이름 (レオン ↔ 레온, 桜(さくら) ↔ 사쿠라)
        memory('xs_leon_bare', { summary: 'レオン이 다락방에서 낡은 지도 조각을 발견했다', entities: ['レオン'], turnIndex: 68, importance: 0.6 }),
        memory('xs_leon_other', { summary: 'レオン이 부두에서 낡은 밧줄을 정리했다', entities: ['レオン'], turnIndex: 130, importance: 0.6 }),
        memory('xs_sakura', { summary: '桜(さくら)가 학교 정원에 목련 나무를 심었다', entities: ['桜(さくら)'], turnIndex: 74, importance: 0.6 }),
        memory('xs_sakura_other', { summary: '桜(さくら)가 학교 교실에서 분필을 정리했다', entities: ['桜(さくら)'], turnIndex: 135, importance: 0.6 }),
        // 경쟁 기억 (같은 인물 + 최근 턴이라 어휘가 안 맞으면 이쪽이 이김!)
        memory('ko_comp_d1', { summary: '세바스찬이 현관 앞에서 우편물을 확인했다', entities: ['세바스찬'], turnIndex: 140, importance: 0.6 }),
        memory('ko_comp_d2', { summary: '세바스찬이 다락방에서 낡은 시계를 고쳤다', entities: ['세바스찬'], turnIndex: 144, importance: 0.6 }),
        memory('ko_comp_d3', { summary: '에스더가 강변 산책로를 천천히 걸었다', entities: ['에스더'], turnIndex: 148, importance: 0.6 }),
        memory('ko_comp_d4', { summary: '에스더가 서랍장을 정리하며 편지봉투를 세었다', entities: ['에스더'], turnIndex: 152, importance: 0.6 }),
        memory('ko_comp_d5', { summary: '에스더가 학교 정원에 장미 덤불을 심었다', entities: ['에스더'], turnIndex: 154, importance: 0.6 }),
        // 일본 신자체 ↔ 번체 ↔ 간체 3각 (剣=劍=剑, 駅=驛=驿)
        memory('cjk_sword', { summary: 'レオンは祖父から受け継いだ古い剣を箱にしまった', entities: ['レオン'], turnIndex: 80, importance: 0.6 }),
        memory('cjk_station', { summary: '桜は古い駅のホームで青い切符を拾った', entities: ['桜(さくら)'], turnIndex: 86, importance: 0.6 }),
    );
    for (let i = 0; i < 36; i++) {
        store.memories.push(memory(`mf6_${i}`, { summary: `세바스찬과 에스더가 거리를 걸으며 ${['날씨', '저녁', '구름', '바람'][i % 4]} 이야기를 나눴다`, entities: ['세바스찬', '에스더'], turnIndex: 95 + i * 2, importance: 0.45 }));
    }
}, [
    { q: '그 열쇠 어디에 숨겨 뒀더라?', want: 'ko_comp1', cat: '합성명사' },
    { q: '반지를 어디에 버렸었지?', want: 'ko_comp2', cat: '합성명사' },
    { q: '창고에서 꺼내 온 램프 어디 뒀어?', want: 'ko_comp3', cat: '합성명사' },
    { q: '계단에서 눈물 닦던 일 기억나?', want: 'ko_comp4', cat: '합성명사' },
    { q: '세바스챤이 까페에서 빵 굽는 얘기', want: 'ko_typo1', cat: '외래어·오타' },
    { q: '에스터가 아끼는 라벤다 향', want: 'ko_typo2', cat: '외래어·오타' },
    { q: '세바스찬이 이상한 소리 듣기라도 했어?', want: 'ko_irreg1', cat: '불규칙동사' },
    { q: '에스더가 아이들을 돕고 있던 일', want: 'ko_irreg2', cat: '불규칙동사' },
    { q: '세바스찬이 주전자에 물 붓는 장면', want: 'ko_irreg3', cat: '불규칙동사' },
    { q: '레온이 다락방에서 본 거 뭐였지?', want: 'xs_leon_bare', cat: '이종문자이름' },
    { q: '사쿠라가 학교 정원에 심은 게 뭐였지?', want: 'xs_sakura', cat: '이종문자이름' },
    { q: '关于那把古老的长剑，收在箱子里的事', want: 'cjk_sword', cat: '한자3각' },
    { q: '在旧驿站捡到的蓝色车票', want: 'cjk_station', cat: '한자3각' },
]);

/* ------------------------------------------------------------------
 * H7. 잡음 차단 / 억지 회상 방지 (LongMemEval Abstention)
 * ------------------------------------------------------------------ */
{
    const a = await runtime();
    const store = a.getStore();
    store.turnCounter = 150;
    store.characters.push({ id: 'c1', name: '아리아', aliases: [] }, { id: 'c2', name: '카엘', aliases: [] });
    const facts = [
        ['f1', '아리아가 부두에서 은반지를 주웠다', ['아리아'], 10],
        ['f2', '카엘은 검을 전당포에 맡겼다', ['카엘'], 20],
        ['f3', '아리아는 등대 꼭대기에서 지낸다', ['아리아'], 30],
        ['f4', '카엘은 천둥소리를 무서워한다', ['카엘'], 40],
        ['f5', '둘은 시장에서 크게 싸웠다', ['아리아', '카엘'], 50],
    ];
    for (const [id, summary, entities, t] of facts) store.memories.push(memory(id, { summary, entities, turnIndex: t, importance: 0.6 }));
    for (let i = 0; i < 30; i++) store.memories.push(memory(`n_${i}`, { summary: `아리아와 카엘이 항구에서 ${['날씨', '저녁', '바다', '바람'][i % 4]} 이야기를 나눴다`, entities: ['아리아', '카엘'], turnIndex: 60 + i * 2, importance: 0.5 }));
    indexStore(a, store);

    const abstentionQs = [
        ['응', '단답'], ['그래?', '단답'], ['알겠어', '단답'], ['잠깐만', '단답'], ['흠...', '단답'],
        ['우주선 연료 얼마 남았지?', '무관주제'], ['공룡 화석 어디서 발견했어?', '무관주제'],
        ['암호화폐 지갑 비밀번호가 뭐야?', '무관주제'], ['축구 월드컵 결승전 몇 대 몇이었어?', '무관주제'],
        ['파이썬 컴파일러 오류 어떻게 고쳐?', '무관주제'],
    ];
    let clean = 0, totalLeaked = 0;
    const bads = [];
    for (const [q, cat] of abstentionQs) {
        const sel = (await a.retrieveMemories(q, [], '')).selected;
        if (sel.length === 0) clean++;
        else { totalLeaked += sel.length; bads.push({ q, cat, got: sel.map(m => m.id).join(',') }); }
    }
    console.log(`H7 (잡음 차단 / Abstention): 깔끔히 0건 ${clean}/${abstentionQs.length} (${pct(clean, abstentionQs.length)}) · 총 오탐 주입 ${totalLeaked}건`);
    if (verbose && bads.length) for (const b of bads) console.log(`    [FP ${b.cat}] "${b.q}" -> [${b.got}]`);
    summaryRows.push({ label: 'H7 (잡음 차단 / Abstention)', top1: clean, top3: clean, n: abstentionQs.length, mrr: clean / abstentionQs.length, avgMs: 0, p95Ms: 0, leaks: totalLeaked });
}

/* ------------------------------------------------------------------
 * H8. 1,000기억 대규모 스케일 정확도 + 속도(ms)
 * ------------------------------------------------------------------ */
await evalTrack('H8 (1,000기억 스케일 & 속도)', (store, memory) => {
    store.turnCounter = 1100;
    const names = ['아리아', '카엘', '미나', '보라', '도현', '서연', '유진', '한결'];
    names.forEach((n, i) => store.characters.push({ id: `sc_${i}`, name: n, aliases: [] }));
    const needles = [
        ['n1', '아리아가 폐광 입구에 사파이어 브로치를 묻어 두었다', ['아리아'], 15],
        ['n2', '카엘이 붉은 깃털 만년필로 휴전 협정서에 서명했다', ['카엘'], 120],
        ['n3', '미나가 빙하 동굴에서 얼어붙은 나침반을 발견했다', ['미나'], 260],
        ['n4', '보라가 해적선장에게 검은 진주 목걸이를 빼앗겼다', ['보라'], 410],
        ['n5', '도현이 시계탑 종지기에게 암호 편지를 몰래 전달했다', ['도현'], 550],
        ['n6', '서연이 온실 유리 바닥 아래에 해독제 병을 숨겼다', ['서연'], 690],
        ['n7', '유진이 마차 사고 때 왼쪽 쇄골에 금이 갔다', ['유진'], 820],
        ['n8', '한결이 설산 오두막 벽난로 뒤에 지도 원본을 감췄다', ['한결'], 950],
    ];
    for (const [id, summary, entities, turnIndex] of needles) {
        store.memories.push(memory(id, { summary, entities, turnIndex, importance: 0.65 }));
    }
    const places = ['광장', '부두', '여관', '숲길', '시장', '다리', '정원', '도서관', '성벽', '언덕'];
    const actions = ['날씨를 이야기했다', '식사를 함께했다', '물건을 정리했다', '길을 걸으며 잡담했다', '하늘을 올려다보았다', '소문을 나누었다'];
    for (let i = 0; i < 992; i++) {
        const a = names[i % names.length];
        const b = names[(i + 3) % names.length];
        store.memories.push(memory(`bg_${i}`, {
            summary: `${a}와 ${b}가 ${places[i % places.length]}에서 ${actions[i % actions.length]}`,
            entities: [a, b],
            turnIndex: 20 + i,
            importance: 0.45,
        }));
    }
}, [
    { q: '아리아가 폐광 입구에 묻은 브로치가 무슨 보석이었지?', want: 'n1', cat: '초반바늘' },
    { q: '카엘이 휴전 협정서에 서명할 때 쓴 만년필', want: 'n2', cat: '초반바늘' },
    { q: '미나가 빙하 동굴에서 찾은 나침반', want: 'n3', cat: '중반바늘' },
    { q: '보라가 해적선장한테 뺏긴 목걸이', want: 'n4', cat: '중반바늘' },
    { q: '도현이 시계탑 종지기한테 건넨 암호 편지', want: 'n5', cat: '중반바늘' },
    { q: '서연이 온실 바닥 아래 숨긴 해독제', want: 'n6', cat: '후반바늘' },
    { q: '유진이 마차 사고 때 다친 부위가 어디였지?', want: 'n7', cat: '후반바늘' },
    { q: '한결이 설산 오두막 벽난로 뒤에 감춘 것', want: 'n8', cat: '후반바늘' },
]);

/* ------------------------------------------------------------------
 * H9. 순수 한국어 합성명사 · 띄어쓰기 불일치 극한 (인물 이름·보조 단서 ZERO!)
 *     "기숙사열쇠" ↔ "열쇠", "비상약상자" ↔ "약상자" — 오직 합성명사 분해 실력만 측정
 * ------------------------------------------------------------------ */
await evalTrack('H9 (한국어 합성명사 순수 블라인드)', (store, memory) => {
    store.turnCounter = 200;
    store.characters.push({ id: 'c1', name: '민수', aliases: [] });
    store.memories.push(
        memory('cp_key', { summary: '민수가 옥상열쇠를 화분 뒤에 두고 나갔다', entities: ['민수'], turnIndex: 12, importance: 0.6 }),
        memory('cp_med', { summary: '민수가 비상약상자를 침대 밑에 밀어 넣었다', entities: ['민수'], turnIndex: 20, importance: 0.6 }),
        memory('cp_lock', { summary: '민수가 자전거자물쇠를 현관 선반에 올려 두었다', entities: ['민수'], turnIndex: 28, importance: 0.6 }),
        memory('cp_ring', { summary: '민수가 약혼반지를 낡은 주머니에 챙겼다', entities: ['민수'], turnIndex: 36, importance: 0.6 }),
        memory('cp_bag', { summary: '민수가 여행가방을 다락방 구석에 넣어 두었다', entities: ['민수'], turnIndex: 44, importance: 0.6 }),
        memory('cp_note', { summary: '민수가 비밀번호쪽지를 책갈피 사이에 끼웠다', entities: ['민수'], turnIndex: 52, importance: 0.6 }),
    );
    for (let i = 0; i < 40; i++) {
        store.memories.push(memory(`cpd_${i}`, { summary: `민수가 복도 선반과 책상 위를 정리하며 ${['오후', '저녁', '주말', '아침'][i % 4]} 시간을 보냈다`, entities: ['민수'], turnIndex: 70 + i * 2, importance: 0.55 }));
    }
}, [
    { q: '그 열쇠 어디 뒀지?', want: 'cp_key', cat: '합성명사' },
    { q: '약상자 어디에 있는지 알아?', want: 'cp_med', cat: '합성명사' },
    { q: '자물쇠 못 봤어?', want: 'cp_lock', cat: '합성명사' },
    { q: '반지 어디 챙겼더라?', want: 'cp_ring', cat: '합성명사' },
    { q: '가방 어디 넣어 뒀지?', want: 'cp_bag', cat: '합성명사' },
    { q: '쪽지 어디 끼워 뒀어?', want: 'cp_note', cat: '합성명사' },
]);

/* ------------------------------------------------------------------
 * H10. 한국어 불규칙 활용 · 피동/사동 극한 테스트 (동일 인물·유사 문장, 오직 동사 활용만 차이!)
 *      ㄷ/ㅂ/ㅅ/르/으/ㅎ 불규칙 + 피동/사동 전부 검증
 * ------------------------------------------------------------------ */
await evalTrack('H10 (한국어 불규칙·피사동 극한)', (store, memory) => {
    store.turnCounter = 220;
    store.characters.push({ id: 'c1', name: '지우', aliases: [] });
    store.memories.push(
        memory('ir_walk', { summary: '지우는 비 오는 날 혼자 오래 걸었다', entities: ['지우'], turnIndex: 10, importance: 0.6 }),
        memory('ir_hear', { summary: '지우는 어두운 방에서 낮은 소리를 들었다', entities: ['지우'], turnIndex: 18, importance: 0.6 }),
        memory('ir_help', { summary: '지우는 곤란에 처한 낯선 이를 도왔다', entities: ['지우'], turnIndex: 26, importance: 0.6 }),
        memory('ir_build', { summary: '지우는 언덕 위에 작은 오두막을 지었다', entities: ['지우'], turnIndex: 34, importance: 0.6 }),
        memory('ir_pour', { summary: '지우는 차가운 그릇에 물을 부었다', entities: ['지우'], turnIndex: 42, importance: 0.6 }),
        memory('ir_call', { summary: '지우는 멀리 있는 상대를 크게 불렀다', entities: ['지우'], turnIndex: 50, importance: 0.6 }),
        memory('ir_cut', { summary: '지우는 엉킨 끈을 단번에 잘랐다', entities: ['지우'], turnIndex: 58, importance: 0.6 }),
        memory('ir_lock', { summary: '지우는 낡은 문을 안에서 잠갔다', entities: ['지우'], turnIndex: 66, importance: 0.6 }),
        memory('ir_white', { summary: '지우의 얼굴이 순간 하얬다', entities: ['지우'], turnIndex: 74, importance: 0.6 }),
        memory('ir_open', { summary: '바람에 굳게 닫혀 있던 창문이 열렸다', entities: ['지우'], turnIndex: 82, importance: 0.6 }),
        memory('ir_catch', { summary: '지우는 경비원에게 끝내 붙잡혔다', entities: ['지우'], turnIndex: 90, importance: 0.6 }),
        memory('ir_flow', { summary: '지우의 뺨 위로 땀이 흘렀다', entities: ['지우'], turnIndex: 98, importance: 0.6 }),
    );
    for (let i = 0; i < 36; i++) {
        store.memories.push(memory(`ird_${i}`, { summary: `지우는 조용한 방 안에서 ${['생각', '휴식', '정리', '대기'][i % 4]}을 하며 시간을 보냈다`, entities: ['지우'], turnIndex: 110 + i * 2, importance: 0.55 }));
    }
}, [
    { q: '지우가 비 올 때 걷기만 한 일', want: 'ir_walk', cat: 'ㄷ불규칙' },
    { q: '지우가 방에서 듣기라도 한 게 있어?', want: 'ir_hear', cat: 'ㄷ불규칙' },
    { q: '지우가 낯선 이를 돕기로 한 일', want: 'ir_help', cat: 'ㅂ불규칙' },
    { q: '지우가 언덕에 짓고 있던 게 뭐야?', want: 'ir_build', cat: 'ㅅ불규칙' },
    { q: '지우가 그릇에 붓고 있던 거', want: 'ir_pour', cat: 'ㅅ불규칙' },
    { q: '지우가 멀리서 부르기만 하던 상대', want: 'ir_call', cat: '르불규칙' },
    { q: '지우가 끈을 자르기 전 상황', want: 'ir_cut', cat: '르불규칙' },
    { q: '지우가 문을 잠그고 있었어?', want: 'ir_lock', cat: '으탈락' },
    { q: '지우 얼굴이 하얗게 질렸던 때', want: 'ir_white', cat: 'ㅎ불규칙' },
    { q: '창문을 열기만 하면 바람이 들어오던 일', want: 'ir_open', cat: '피사동' },
    { q: '경비원이 지우를 잡기 직전 상황', want: 'ir_catch', cat: '피사동' },
    { q: '뺨 위로 흐르기 시작하던 땀', want: 'ir_flow', cat: '르불규칙' },
]);

/* ------------------------------------------------------------------
 * H11. 다국어 심화 블라인드 (JP 표기유레 · EN 불규칙 · 상태창 노이즈 견딤)
 * ------------------------------------------------------------------ */
await evalTrack('H11 (다국어 표기유레 · EN불규칙 · 상태창노이즈)', (store, memory) => {
    store.turnCounter = 180;
    store.characters.push(
        { id: 'c1', name: 'ミナ', aliases: ['ミナ'] },
        { id: 'c2', name: 'Arthur', aliases: [] },
    );
    store.memories.push(
        memory('jp_apple', { summary: 'ミナは市場で赤いリンゴを三つ買った', entities: ['ミナ'], turnIndex: 10, importance: 0.6 }),
        memory('jp_pc', { summary: 'ミナは古いコンピューターを屋根裏で直した', entities: ['ミナ'], turnIndex: 18, importance: 0.6 }),
        memory('jp_violin', { summary: 'ミナは雨の夜にヴァイオリンを弾いた', entities: ['ミナ'], turnIndex: 26, importance: 0.6 }),
        memory('jp_bag', { summary: 'ミナは革のカバンを駅のロッカーに預けた', entities: ['ミナ'], turnIndex: 34, importance: 0.6 }),
        memory('en_burn', { summary: 'Arthur burnt the forged map in the stove', entities: ['Arthur'], turnIndex: 42, importance: 0.6 }),
        memory('en_seek', { summary: 'Arthur sought shelter inside the abandoned mill', entities: ['Arthur'], turnIndex: 50, importance: 0.6 }),
        memory('en_speak', { summary: 'Arthur spoke quietly to the night watchman', entities: ['Arthur'], turnIndex: 58, importance: 0.6 }),
        memory('en_feel', { summary: 'Arthur felt a sharp chill near the northern gate', entities: ['Arthur'], turnIndex: 66, importance: 0.6 }),
    );
    for (let i = 0; i < 30; i++) {
        store.memories.push(memory(`m11_${i}`, { summary: i % 2 ? `ミナは港の通りを歩きながら天気の話をした ${i}` : `Arthur walked past the courtyard checking the lanterns ${i}`, entities: [i % 2 ? 'ミナ' : 'Arthur'], turnIndex: 80 + i * 2, importance: 0.55 }));
    }
}, [
    { q: 'ミナが買ったりんごいくつだった？', want: 'jp_apple', cat: 'JP표기유레' },
    { q: '屋根裏のコンピュータ直せた？', want: 'jp_pc', cat: 'JP표기유레' },
    { q: '雨の夜に弾いたバイオリン', want: 'jp_violin', cat: 'JP표기유레' },
    { q: 'ロッカーに預けたかばん', want: 'jp_bag', cat: 'JP표기유레' },
    { q: 'Did Arthur burn the forged map?', want: 'en_burn', cat: 'EN불규칙' },
    { q: 'Where did Arthur seek shelter?', want: 'en_seek', cat: 'EN불규칙' },
    { q: 'Who did Arthur speak to at night?', want: 'en_speak', cat: 'EN불규칙' },
    { q: 'Where did Arthur feel a sharp chill?', want: 'en_feel', cat: 'EN불규칙' },
]);

/* ------------------------------------------------------------------
 * H12. 부작용·함정 감사 (공간 표현 "앞에/뒤에", 비유 "처음 보는", 일상 "지금 배고파",
 *      단답+장면 연속 회상 정상 동작 확인)
 * ------------------------------------------------------------------ */
await evalTrack('H12 (부작용 · 공간/관용 표현 함정 감사)', (store, memory) => {
    store.turnCounter = 180;
    store.characters.push({ id: 'c1', name: '아리아', aliases: [] }, { id: 'c2', name: '카엘', aliases: [] });
    store.memories.push(
        memory('trap_behind', { summary: '아리아가 벽난로 뒤에 은색 열쇠를 숨겼다', entities: ['아리아'], turnIndex: 60, importance: 0.65 }),
        memory('trap_behind_next', { summary: '아리아가 거실 의자에 앉아 조용히 차를 마셨다', entities: ['아리아'], turnIndex: 61, importance: 0.6 }),
        memory('trap_first_stranger', { summary: '아리아가 시장에서 처음 보는 상인에게 푸른 보석을 샀다', entities: ['아리아'], turnIndex: 130, importance: 0.65 }),
        memory('trap_old_gem', { summary: '아리아는 어린 시절 바다에서 조개껍데기를 주웠다', entities: ['아리아'], turnIndex: 5, importance: 0.6 }),
        memory('trap_why_self', { summary: '카엘의 왼손 화상은 대장간 불똥이 튀어서 생겼다', entities: ['카엘'], turnIndex: 90, importance: 0.65 }),
        memory('trap_why_prev', { summary: '카엘이 아침에 마을 빵집 앞을 지나갔다', entities: ['카엘'], turnIndex: 89, importance: 0.6 }),
    );
    for (let i = 0; i < 24; i++) {
        store.memories.push(memory(`td_${i}`, { summary: `아리아와 카엘이 마을 길을 걸으며 날씨 이야기를 나눴다 ${i}`, entities: ['아리아', '카엘'], turnIndex: 100 + i * 2, importance: 0.45 }));
    }
}, [
    { q: '아리아가 벽난로 뒤에 숨긴 게 뭐였지?', want: 'trap_behind', cat: '공간뒤에함정' },
    { q: '시장에서 처음 보는 상인한테 산 보석 무슨 색이었지?', want: 'trap_first_stranger', cat: '관용처음함정' },
    { q: '카엘 왼손 화상은 왜 생긴 거야?', want: 'trap_why_self', cat: '자체원인함정' },
]);

/* ------------------------------------------------------------------
 * H13. 무자비한 형태소 단독 대결 (보조 명사 ZERO! 모든 기억이 동일한 틀을 공유 —
 *      오직 한국어 불규칙 활용 · 일본어 표기유레 · 영어 불규칙 동사 실력만으로 승부)
 * ------------------------------------------------------------------ */
await evalTrack('H13 (무자비한 형태소 단독 대결 — KO불규칙 · JP표기유레 · EN불규칙)', (store, memory) => {
    store.turnCounter = 200;
    store.characters.push({ id: 'c1', name: '지우', aliases: [] }, { id: 'c2', name: 'ミナ', aliases: [] }, { id: 'c3', name: 'Arthur', aliases: [] });
    // 한국어 불규칙: 모든 기억이 "지우는 그곳에서 오래 [동사]" 동일한 틀 — 명사 힌트 ZERO!
    const koPairs = [
        ['m_walk', '지우는 그곳에서 조용히 걸었다', 10],
        ['m_hear', '지우는 그곳에서 조용히 들었다', 14],
        ['m_help', '지우는 그곳에서 조용히 도왔다', 18],
        ['m_build', '지우는 그곳에서 조용히 지었다', 22],
        ['m_pour', '지우는 그곳에서 조용히 부었다', 26],
        ['m_call', '지우는 그곳에서 조용히 불렀다', 30],
        ['m_cut', '지우는 그곳에서 조용히 잘랐다', 34],
        ['m_lock', '지우는 그곳에서 조용히 잠갔다', 38],
        ['m_white', '지우는 그곳에서 순간 하얬다', 42],
        ['m_open', '지우는 그곳에서 문득 열렸다', 46],
        ['m_hide', '지우는 그곳에서 조용히 숨겼다', 50],
        ['m_flow', '지우는 그곳에서 조용히 흘렀다', 54],
    ];
    for (const [id, summary, t] of koPairs) store.memories.push(memory(id, { summary, entities: ['지우'], turnIndex: t, importance: 0.6 }));
    // 일본어 표기유레: 모든 기억이 "ミナは店で[명사]を見つけた" 동일한 틀!
    const jpPairs = [
        ['mj_apple', 'ミナは店でリンゴを見つけた', 60],
        ['mj_pc', 'ミナは店でコンピューターを見つけた', 64],
        ['mj_violin', 'ミナは店でヴァイオリンを見つけた', 68],
        ['mj_bag', 'ミナは店でカバンを見つけた', 72],
    ];
    for (const [id, summary, t] of jpPairs) store.memories.push(memory(id, { summary, entities: ['ミナ'], turnIndex: t, importance: 0.6 }));
    // 영어 불규칙: 모든 기억이 "Arthur [동사] it near the gate" 동일한 틀!
    const enPairs = [
        ['me_burn', 'Arthur burnt it near the gate', 80],
        ['me_seek', 'Arthur sought it near the gate', 84],
        ['me_speak', 'Arthur spoke near the gate', 88],
        ['me_feel', 'Arthur felt it near the gate', 92],
    ];
    for (const [id, summary, t] of enPairs) store.memories.push(memory(id, { summary, entities: ['Arthur'], turnIndex: t, importance: 0.6 }));
}, [
    { q: '지우가 그곳에서 걷다 멈춘 일', want: 'm_walk', cat: 'KO-ㄷ불규칙' },
    { q: '지우가 그곳에서 듣다 멈춘 일', want: 'm_hear', cat: 'KO-ㄷ불규칙' },
    { q: '지우가 그곳에서 돕다 멈춘 일', want: 'm_help', cat: 'KO-ㅂ불규칙' },
    { q: '지우가 그곳에서 짓다 멈춘 일', want: 'm_build', cat: 'KO-ㅅ불규칙' },
    { q: '지우가 그곳에서 붓다 멈춘 일', want: 'm_pour', cat: 'KO-ㅅ불규칙' },
    { q: '지우가 그곳에서 부르다 멈춘 일', want: 'm_call', cat: 'KO-르불규칙' },
    { q: '지우가 그곳에서 자르다 멈춘 일', want: 'm_cut', cat: 'KO-르불규칙' },
    { q: '지우가 그곳에서 잠그다 멈춘 일', want: 'm_lock', cat: 'KO-으탈락' },
    { q: '지우가 그곳에서 하얗다 했던 일', want: 'm_white', cat: 'KO-ㅎ불규칙' },
    { q: '지우가 그곳에서 열다 멈춘 일', want: 'm_open', cat: 'KO-피사동' },
    { q: '지우가 그곳에서 숨다 멈춘 일', want: 'm_hide', cat: 'KO-피사동' },
    { q: '지우가 그곳에서 흐르다 멈춘 일', want: 'm_flow', cat: 'KO-르불규칙' },
    { q: 'ミナは店でりんごを見つけたの？', want: 'mj_apple', cat: 'JP-표기유레' },
    { q: 'ミナは店でコンピュータを見つけたの？', want: 'mj_pc', cat: 'JP-표기유레' },
    { q: 'ミナは店でバイオリンを見つけたの？', want: 'mj_violin', cat: 'JP-표기유레' },
    { q: 'ミナは店でかばんを見つけたの？', want: 'mj_bag', cat: 'JP-표기유레' },
    { q: 'Did Arthur burn it near the gate?', want: 'me_burn', cat: 'EN-불규칙' },
    { q: 'Did Arthur seek it near the gate?', want: 'me_seek', cat: 'EN-불규칙' },
    { q: 'Did Arthur speak near the gate?', want: 'me_speak', cat: 'EN-불규칙' },
    { q: 'Did Arthur feel it near the gate?', want: 'me_feel', cat: 'EN-불규칙' },
]);

console.log('\n=== 심화 벤치마크 종합 ===');
const totTop1 = summaryRows.reduce((s, r) => s + r.top1, 0);
const totTop3 = summaryRows.reduce((s, r) => s + r.top3, 0);
const totN = summaryRows.reduce((s, r) => s + r.n, 0);
const avgMrr = summaryRows.reduce((s, r) => s + r.mrr * r.n, 0) / (totN || 1);
const totalLeaks = summaryRows.reduce((s, r) => s + r.leaks, 0);
console.log(`전체: Top1 ${totTop1}/${totN} (${pct(totTop1, totN)}) · Top3 ${totTop3}/${totN} (${pct(totTop3, totN)}) · 가중 MRR ${avgMrr.toFixed(3)} · 비밀누출/오탐 합계 ${totalLeaks}`);
