// Memoria — Copyright (c) 2026 tincansimagine. All rights reserved.
// 수정 · 재배포 · 재업로드 금지. 허락 범위는 LICENSE 참고.
// Memoria's deterministic archive helpers. No host APIs or model calls.
const normalize = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
const lists = ['turns', 'memories', 'worldRules', 'entityStates', 'locks', 'chunkSummaries', 'arcSummaries', 'characters', 'milestones', 'items', 'dossier', 'bonds'];
const genericCues = new Set(['manual', 'carried', 'episode_raw', 'event', 'relationship', 'fact', 'secret', '사건', '관계', '기억']);
const knowledgeKey = m => JSON.stringify([m.visibility || 'public', normalize(m.owner)]);
export const NARRATOR_PERSPECTIVE = '__narrator__';

export function isSharedPerspective(value) {
    return ['', '__public__', NARRATOR_PERSPECTIVE].includes(value);
}

export function hasChatPerspective(store) {
    if (store.perspectiveScope === 'chat') return true;
    if (store.perspectiveScope === 'default') return false;
    // A named viewpoint belongs to its story, including choices made before scopes existed.
    return typeof store.perspective === 'string' && !isSharedPerspective(store.perspective);
}

export function resolvePerspective(store, shared) {
    return hasChatPerspective(store) || !isSharedPerspective(shared)
        ? (typeof store.perspective === 'string' ? store.perspective : '')
        : shared;
}

export function sameKnowledgeScope(a, b) {
    return (a.visibility || 'public') === (b.visibility || 'public')
        && normalize(a.owner) === normalize(b.owner);
}

/**
 * 이어진 기억 찾기 — 먼저 잡힌 기억(씨앗)에서 드문 고리(꼬리표 · 단서 · 요약 속 낱말)를 타고 한두 다리 건너간다.
 * 같은 앎의 범위 안에서만 잇는다 (비밀 기억이 다른 사람 쪽으로 새지 않게).
 * 물음에는 있는데 씨앗에는 없는 낱말을 채워 주는 기억은 조금 더 올린다.
 */
export function findAssociations(memories, seeds, { limit = 2, maxHops = 1, canonicalName = normalize, queryTokens = null, docTermsOf = null, extraCuesOf = null } = {}) {
    const rows = memories.filter(m => !m.disabled);
    const activeSeeds = (seeds || []).filter(s => s && s.m && s.score >= 0.18).slice(0, 3);
    if (!rows.length || !activeSeeds.length) return [];

    const cueMap = new Map();
    const scopes = new Map();
    const rowById = new Map();
    for (const m of rows) {
        rowById.set(m.id, m);
        const rawCues = [
            ...(m.tags || []),
            ...(m.hints || []),
            ...(m.cues || []),
            ...(extraCuesOf ? extraCuesOf(m) : []),
        ].map(normalize).filter(s => s.length >= 2 && !genericCues.has(s));
        const set = new Set(rawCues);
        cueMap.set(m.id, set);
        const key = knowledgeKey(m);
        if (!scopes.has(key)) scopes.set(key, { size: 0, frequency: new Map(), rows: [] });
        const sc = scopes.get(key);
        sc.size++;
        sc.rows.push(m);
        for (const term of set) sc.frequency.set(term, (sc.frequency.get(term) || 0) + 1);
    }

    const seedIds = new Set(activeSeeds.map(s => s.m.id));
    const bestById = new Map();

    // 범위마다 따로 걷는다 — 범위가 다르면 고리가 같아도 잇지 않는다
    const seedsByScope = new Map();
    for (const s of activeSeeds) {
        const key = knowledgeKey(s.m);
        if (!seedsByScope.has(key)) seedsByScope.set(key, []);
        seedsByScope.get(key).push(s);
    }

    for (const [scopeKey, scopeSeeds] of seedsByScope) {
        const sc = scopes.get(scopeKey);
        if (!sc || sc.size < 2) continue;
        // 고리는 몇 안 되는 기억만 가진 것이어야 한다 — 서고가 커질수록 "비밀 · 보관" 같은 흔한 단서가 아무 기억이나 잇지 않게
        const maxDf = Math.max(3, Math.ceil(sc.size * 0.02));

        // 이 범위에서 드문 고리 → 그 고리를 가진 기억들
        const bridgeToMems = new Map();
        const memToBridges = new Map();
        for (const m of sc.rows) {
            const bridges = [];
            for (const term of cueMap.get(m.id) || []) {
                const df = sc.frequency.get(term) || 0;
                if (df >= 2 && df <= maxDf) {
                    bridges.push(term);
                    if (!bridgeToMems.has(term)) bridgeToMems.set(term, []);
                    bridgeToMems.get(term).push(m.id);
                }
            }
            if (bridges.length) memToBridges.set(m.id, bridges);
        }

        // 씨앗마다 처음 무게
        const prior = new Map();
        let priorSum = 0;
        for (const s of scopeSeeds) {
            if (!memToBridges.has(s.m.id)) continue;
            prior.set(s.m.id, (prior.get(s.m.id) || 0) + s.score);
            priorSum += s.score;
        }
        if (!priorSum) continue;
        for (const [id, v] of prior) prior.set(id, v / priorSum);

        // 무게를 고리로, 고리에서 다시 기억으로 흘린다 (매번 씨앗으로 0.28 되돌림)
        const alpha = 0.72;
        let p = new Map(prior);
        const reachedVia = new Map();
        const reachedCues = new Map();
        for (const s of scopeSeeds) reachedVia.set(s.m.id, s.m.id);

        // 한 번 흘릴 때마다 기억 → 고리 → 기억으로 한 다리를 간다. 두 다리까지만 — 네 번 흘리면 서너 다리 건넌 기억까지 섞여 자리를 차지했다
        for (let iter = 0; iter < Math.max(1, Math.min(2, maxHops)); iter++) {
            const flows = [];   // [기억, 고리, 그 고리로 흘린 무게]
            const bridgeOwner = new Map();
            for (const [mid, mass] of p) {
                if (mass < 1e-4) continue;
                const bridges = memToBridges.get(mid);
                if (!bridges?.length) continue;
                // 드문 고리일수록 많이 흘린다
                let wSum = 0;
                const ws = bridges.map(b => { const w = 1 / Math.sqrt(bridgeToMems.get(b).length); wSum += w; return w; });
                for (let i = 0; i < bridges.length; i++) {
                    const b = bridges[i];
                    const delta = mass * (ws[i] / wSum);
                    flows.push([mid, b, delta]);
                    if (!bridgeOwner.has(b) || delta > bridgeOwner.get(b).delta) {
                        bridgeOwner.set(b, { mid, delta });
                    }
                }
            }
            const next = new Map();
            for (const [id, pr] of prior) next.set(id, (1 - alpha) * pr);
            // 고리에서 기억으로 — 흘려보낸 기억 자신에게는 되돌리지 않는다. 둘만 가진 고리에서 무게의 절반이 제자리로 돌아와, 정작 건너편 기억에 닿는 몫이 반으로 줄었다
            for (const [mid, b, delta] of flows) {
                const targets = bridgeToMems.get(b).filter(tid => tid !== mid);
                if (!targets.length) continue;
                const share = (alpha * delta) / targets.length;
                const fromMid = bridgeOwner.get(b)?.mid;
                for (const tid of targets) {
                    next.set(tid, (next.get(tid) || 0) + share);
                    if (!seedIds.has(tid)) {
                        if (!reachedVia.has(tid) && fromMid) reachedVia.set(tid, reachedVia.get(fromMid) || fromMid);
                        if (!reachedCues.has(tid)) reachedCues.set(tid, new Set());
                        reachedCues.get(tid).add(b);
                    }
                }
            }
            p = next;
        }

        const topSeed = scopeSeeds[0];
        const seedEntities = new Set((topSeed.m.entities || []).map(canonicalName));
        const seedDocTerms = docTermsOf ? docTermsOf(topSeed.m.id) : null;
        const missingQueryTerms = (queryTokens && seedDocTerms)
            ? [...queryTokens].filter(t => !seedDocTerms.has(t))
            : [];

        // 흘러든 무게를 회상 점수 크기로 맞춘다
        let maxWalk = 0;
        for (const [mid, val] of p) {
            if (!seedIds.has(mid) && val > maxWalk) maxWalk = val;
        }
        if (maxWalk <= 0) continue;

        for (const [mid, val] of p) {
            if (seedIds.has(mid) || val < maxWalk * 0.04) continue;
            const m = rowById.get(mid);
            if (!m || m.pinned) continue;
            const cues = [...(reachedCues.get(mid) || [])];
            if (!cues.length) continue;

            // 직접 1홉 공유 여부 + 인물 공유 보너스
            // 씨앗 어느 하나와 고리를 나눠 가졌으면 한 다리다 — 으뜸 씨앗하고만 견주면, 둘째 씨앗의 바로 이웃(물음이 가리키는 답)이 두 다리로 밀려 떨어진다
            const directShared = cues.filter(term => scopeSeeds.some(s => cueMap.get(s.m.id)?.has(term)));
            const person = (m.entities || []).some(e => seedEntities.has(canonicalName(e)));
            const relWalk = val / maxWalk;
            const isTwoHop = directShared.length === 0;
            if (isTwoHop && maxHops < 2) continue;
            // 기본 그래프 연상 점수 — 직접 1등 시드를 덮어쓰지 않도록 항상 topSeed.score 아래로 상한을 둔다
            let score = Math.min(topSeed.score - 0.015, Math.min(0.49, topSeed.score * (0.58 + 0.22 * relWalk) + Math.min(0.10, directShared.length * 0.04) + (person ? 0.03 : 0)));

            // 씨앗에는 없고 물음에만 있던 낱말을 이 기억이 채워 주면 씨앗 바로 아래까지 올린다
            let completionHits = 0;
            if (missingQueryTerms.length && docTermsOf) {
                const mTerms = docTermsOf(mid);
                if (mTerms?.size) {
                    for (const qt of missingQueryTerms) if (mTerms.has(qt)) completionHits++;
                }
            }
            if (completionHits > 0) {
                score = Math.min(topSeed.score - 0.005, Math.max(score, topSeed.score * 0.88 + Math.min(0.08, completionHits * 0.04)));
            } else if (relWalk < 0.12 && !cues.some(term => sc.frequency.get(term) === 2 && [...term].length >= 2)) {
                continue; // 흘러든 무게가 적으면, 둘만 가진 고리로 닿은 것만 남긴다
            } else if (directShared.length < 2 && !(directShared.length && person) && !(isTwoHop && relWalk >= 0.15)
                && !(topSeed.score >= 0.4 && cues.some(term => sc.frequency.get(term) === 2 && [...term].length >= 2))) {
                continue; // 1홉도 약하고 2홉 전이도 미미하며 질의 보완도 없는 노이즈 차단
            }

            // 둘만 가진 고리로 닿은 것이 아니면 씨앗의 0.85배를 넘지 않는다 — 여럿이 나눠 가진 단서("여행 · 배")로 닿은 기억이 사서가 이어 둔 기억보다 앞서지 않게
            if (!cues.some(term => sc.frequency.get(term) === 2)) score = Math.min(score, topSeed.score * 0.85);
            const prev = bestById.get(mid);
            if (!prev || score > prev.score) {
                bestById.set(mid, {
                    m,
                    score,
                    via: reachedVia.get(mid) || topSeed.m.id,
                    cues: cues.slice(0, 3),
                    hops: isTwoHop ? 2 : 1,
                    completionHits,
                });
            }
        }
    }

    return [...bestById.values()]
        .sort((a, b) => b.score - a.score || String(a.m.id).localeCompare(String(b.m.id)))
        .slice(0, limit);
}

export function archiveSnapshot(store) {
    const { checkpoints, ...data } = store;
    return JSON.stringify(data);
}

export function validateArchive(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1) {
        throw new Error('지원하지 않는 서고 형식입니다. Memoria JSON 파일을 확인하세요.');
    }
    const copy = JSON.parse(archiveSnapshot(value));
    for (const key of lists) {
        if (copy[key] === undefined) copy[key] = [];
        if (!Array.isArray(copy[key]) || copy[key].some(x => !x || typeof x !== 'object' || Array.isArray(x))) {
            throw new Error(`서고의 ${key} 목록이 올바르지 않습니다.`);
        }
        const ids = copy[key].map(x => x.id).filter(Boolean);
        if (new Set(ids).size !== ids.length) throw new Error(`서고의 ${key}에 중복 ID가 있습니다.`);
        if (copy[key].some(row => typeof row.id !== 'string' || !row.id)) throw new Error(`서고의 ${key}에 ID가 없는 항목이 있습니다.`);
    }
    if (!Number.isInteger(copy.turnCounter) || copy.turnCounter < 0) throw new Error('턴 번호가 올바르지 않습니다.');
    const stringFields = {
        turns: ['summary'], memories: ['summary', 'kind', 'visibility', 'owner', 'trigger', 'excerpt', 'vec', 'cvec', 'avec', 'acvec'],
        worldRules: ['scope', 'scopeName', 'key', 'value'], entityStates: ['entity', 'slot', 'value', 'owner', 'claim'],
        locks: ['kind', 'summary', 'owner', 'status'], chunkSummaries: ['text'], arcSummaries: ['text'],
        characters: ['name', 'role', 'age', 'occupation', 'appearance', 'voice', 'core'], bonds: ['from', 'to'], milestones: ['title', 'summary', 'grade'],
        items: ['name', 'meaning', 'holder', 'status'], dossier: ['title'],
    };
    const arrayFields = { memories: ['entities', 'tags', 'hints', 'knowers', 'cues'], locks: ['cues'], characters: ['aliases', 'traits'], milestones: ['participants'], dossier: ['chunks'] };
    const requiredText = { memories: ['summary'], worldRules: ['key', 'value'], entityStates: ['entity', 'slot', 'value'], locks: ['kind', 'summary', 'status'], chunkSummaries: ['text'], arcSummaries: ['text'], characters: ['name'], milestones: ['title'], items: ['name'], dossier: ['title'] };
    for (const shelf of lists) for (const row of copy[shelf]) {
        for (const key of requiredText[shelf] || []) if (typeof row[key] !== 'string') throw new Error(`${shelf}.${key}가 없습니다.`);
        for (const key of shelf === 'turns' ? ['mesId', 'turnIndex', 'mesHash'] : ['chunkSummaries', 'arcSummaries'].includes(shelf) ? ['fromTurn', 'toTurn'] : []) {
            if (!Number.isFinite(row[key])) throw new Error(`${shelf}.${key}가 올바르지 않습니다.`);
        }
        if (shelf === 'dossier' && !Array.isArray(row.chunks)) throw new Error('자료실 문서의 본문이 없습니다.');
        for (const key of stringFields[shelf] || []) if (row[key] != null && typeof row[key] !== 'string') {
            throw new Error(`${shelf}.${key}는 문자열이어야 합니다.`);
        }
        for (const key of arrayFields[shelf] || []) if (row[key] != null && (!Array.isArray(row[key]) || row[key].some(x => typeof x !== 'string'))) {
            throw new Error(`${shelf}.${key}는 문자열 목록이어야 합니다.`);
        }
        for (const key of ['turnIndex', 'mesId', 'fromTurn', 'toTurn', 'firstTurn', 'updatedTurn', 'mesHash', 'importance']) {
            if (row[key] != null && !Number.isFinite(row[key])) throw new Error(`${shelf}.${key}는 숫자여야 합니다.`);
        }
        if (shelf === 'characters' && row.relationships != null && (!Array.isArray(row.relationships)
            || row.relationships.some(r => !r || typeof r.target !== 'string' || typeof r.relation !== 'string'))) {
            throw new Error('인물 관계의 형식이 올바르지 않습니다.');
        }
        if (shelf === 'characters') for (const key of ['lines', 'growth']) {
            if (row[key] != null && (!Array.isArray(row[key]) || row[key].some(x => !x || typeof x.text !== 'string'))) {
                throw new Error('인물의 남긴 말·변화 기록 형식이 올바르지 않습니다.');
            }
        }
        if (shelf === 'bonds' && (typeof row.from !== 'string' || typeof row.to !== 'string' || !Array.isArray(row.log)
            || row.log.some(e => !e || typeof e.stage !== 'string'))) {
            throw new Error('관계선의 형식이 올바르지 않습니다.');
        }
        if (shelf === 'memories' && row.sources != null && (!Array.isArray(row.sources)
            || row.sources.some(s => !s || typeof s.turnId !== 'string' || !Number.isFinite(s.mesHash)))) {
            throw new Error('기억 출처의 형식이 올바르지 않습니다.');
        }
    }
    if (copy.perspective != null && typeof copy.perspective !== 'string') throw new Error('기억 시점의 형식이 올바르지 않습니다.');
    if (copy.perspectiveScope != null && !['default', 'chat'].includes(copy.perspectiveScope)) throw new Error('기억·서술 방식의 적용 범위가 올바르지 않습니다.');
    if (copy.perspectiveScope === 'chat' && typeof copy.perspective !== 'string') throw new Error('이 채팅에 적용할 기억·서술 방식이 없습니다.');
    if (copy.packetPin != null && typeof copy.packetPin.text !== 'string') throw new Error('고정 장부의 형식이 올바르지 않습니다.');
    // 변화 기록 · 검사 상태 · 채팅별 카드 설정 — 모양이 어긋난 것만 걷어 낸다
    if (copy.shifts != null) {
        if (Array.isArray(copy.shifts)) copy.shifts = copy.shifts.filter(s => s && typeof s === 'object' && typeof s.who === 'string' && typeof s.to === 'string' && Number.isFinite(s.turn ?? s.turnIndex)); // 옛 백업(turnIndex) · 새 백업(turn) 둘 다
        else delete copy.shifts;
    }
    if (copy.audit != null && (typeof copy.audit !== 'object' || Array.isArray(copy.audit))) delete copy.audit;
    if (copy.cardCast != null && copy.cardCast !== 'one' && copy.cardCast !== 'many') delete copy.cardCast;
    if (copy.recCache != null && !(Array.isArray(copy.recCache) && copy.recCache.every(c => c && typeof c.k === 'string' && typeof c.raw === 'string'))) delete copy.recCache;
    if (copy.shownLog != null && !(Array.isArray(copy.shownLog) && copy.shownLog.every(e => e && typeof e.k === 'string' && Array.isArray(e.rows)))) delete copy.shownLog;
    return copy;
}

/* 임베딩 벡터는 기억 본문에서 언제든 다시 계산할 수 있다. 복구 지점 크기의 대부분을
 * 차지하면서(API 임베딩은 기억 하나에 수 KB) 되살릴 가치는 없으므로 빼고 저장한다. */
const VECTOR_FIELDS = ['vec', 'cvec', 'avec', 'acvec'];

export function checkpointSnapshot(store) {
    // 스와이프 재사용용 사서 답 · 답마다 실린 기억은 되돌릴 거리가 아니다 — 복구 지점을 키우지 않게 뺀다
    // 고정해 둔 장부(frozenLedger)는 다음 턴에 다시 짓는 것이고, 합치기 전 글이 하나뿐인 연대기의 sourceChunks 는 본문과 같은 글이다
    const { checkpoints, recCache, shownLog, frozenLedger, ...data } = store;
    return JSON.stringify(data, function (key, value) {
        if (VECTOR_FIELDS.includes(key)) return undefined;
        if (key === 'sourceChunks' && Array.isArray(value) && value.length === 1 && value[0]?.text === this?.text) return undefined;
        return value;
    });
}

/**
 * Bounded snapshots exclude their own history; adding one never mutates archive content.
 * 한도를 넘으면 null을 돌려준다 — 예외를 던지면 초기화처럼 "서고가 너무 커서" 쓰려는
 * 탈출구까지 같이 막힌다. 복구 지점 없이 진행할지는 부르는 쪽이 정한다.
 */
export function addCheckpoint(store, label, id, now = Date.now()) {
    const data = checkpointSnapshot(store);
    const bytes = new TextEncoder().encode(data).length;
    if (bytes > 3 * 1024 * 1024) return null;
    const point = { id, label: String(label).slice(0, 100), at: now, turn: store.turnCounter, bytes, mark: textMark(data), data };
    // 바로 앞 지점과 서고가 똑같으면(작업을 연달아 눌렀을 때) 같은 것을 두 벌 두지 않는다 — 새 이름표로 갈아 끼운다
    const earlier = (store.checkpoints || []).filter((p, i) => !(i === 0 && (p.data === data || (p.mark && p.mark === point.mark))));
    const points = [point, ...earlier].slice(0, 3);
    let total = bytes;
    store.checkpoints = points.filter((p, i) => i === 0 || (total += p.bytes || new TextEncoder().encode(p.data || p.gz || '').length) <= 4 * 1024 * 1024);
    return point;
}

/** 글의 지문 (길이 + 해시 둘) — 접어 둔 복구 지점과 새 지점이 같은 서고인지 견줄 때 */
function textMark(text) {
    let a = 2166136261, b = 5381;
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) + c) | 0; }
    return `${text.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

const toB64 = (bytes) => { let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(bin); };
const fromB64 = (b64) => { const bin = atob(b64), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return bytes; };
async function pipeBytes(bytes, stream) {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/**
 * 복구 지점의 글을 접어(gzip) 둔다 — 복구 지점 셋이 채팅 파일의 절반을 넘게 차지했고, 그것이 메시지마다 통째로 저장된다.
 * 접은 것을 다시 펴서 원래 글과 같을 때만 바꿔 넣는다. 접는 기능이 없는 환경에서는 그대로 둔다. 반환: 접은 개수
 */
export async function packCheckpoints(store) {
    if (typeof CompressionStream !== 'function' || typeof DecompressionStream !== 'function') return 0;
    let n = 0;
    for (const p of store?.checkpoints || []) {
        // 옛 버전에서 임베딩 벡터째 접어 둔 지점 — 벡터는 거의 안 줄어(무작위 글) 지점 하나가 2~3MB로 굳었다. 한 번 펴서 벡터 · 고정 장부를 걷고 다시 접는다
        if (p?.gz && !p.data && !p.slim && (p.bytes || p.gz.length) > 400 * 1024) {
            try {
                const old = new TextDecoder().decode(await pipeBytes(fromB64(p.gz), new DecompressionStream('gzip')));
                const slim = checkpointSnapshot(JSON.parse(old));
                const gz = toB64(await pipeBytes(new TextEncoder().encode(slim), new CompressionStream('gzip')));
                const back = new TextDecoder().decode(await pipeBytes(fromB64(gz), new DecompressionStream('gzip')));
                if (back === slim && gz.length < p.gz.length) { p.gz = gz; p.bytes = gz.length; p.mark = textMark(slim); n++; }
                p.slim = true;
            } catch { /* 이 지점은 그대로 둔다 */ }
            continue;
        }
        if (typeof p?.data !== 'string' || !p.data || p.gz) continue;
        try {
            const raw = p.data;
            const gz = toB64(await pipeBytes(new TextEncoder().encode(raw), new CompressionStream('gzip')));
            const back = new TextDecoder().decode(await pipeBytes(fromB64(gz), new DecompressionStream('gzip')));
            if (back !== raw || p.data !== raw || gz.length >= raw.length) continue;
            p.mark = p.mark || textMark(raw);
            p.gz = gz;
            p.bytes = gz.length;
            delete p.data;
            n++;
        } catch { /* 이 지점은 그대로 둔다 */ }
    }
    return n;
}

/** 복구 지점의 서고 글 (접어 둔 것은 펴서) */
export async function checkpointText(point) {
    if (typeof point?.data === 'string' && point.data) return point.data;
    if (!point?.gz) throw new Error('복구 지점의 기록을 읽을 수 없습니다.');
    return new TextDecoder().decode(await pipeBytes(fromB64(point.gz), new DecompressionStream('gzip')));
}

export function archiveChanges(before, after) {
    const changes = [];
    const describe = (shelf, item) => {
        switch (shelf) {
            case 'characters': return [item.name, ...['role', 'age', 'occupation', 'appearance', 'voice'].map((key, i) => item[key] ? `${['역할', '나이', '직업', '외모', '말투'][i]}: ${item[key]}` : ''),
                item.core ? `바탕: ${item.core}` : '', (item.growth || []).length ? `달라진 점: ${item.growth.map(g => g.text).join(' / ')}` : '',
                (item.lines || []).length ? `남긴 말: ${item.lines.map(l => l.text).join(' / ')}` : '',
                `별칭: ${(item.aliases || []).join(', ')}`, `특성: ${(item.traits || []).join(', ')}`,
                `관계: ${(item.relationships || []).map(r => `${r.target} — ${r.relation}`).join(', ')}`, `고정: ${!!item.locked} · 비활성: ${!!item.disabled}`].filter(Boolean).join('\n');
            case 'bonds': { const now = (item.log || [])[(item.log || []).length - 1] || {}; return `${item.from} → ${item.to}: ${now.stage || ''}\n${[now.basis, now.calls ? `부르는 말: ${now.calls}` : '', now.unsaid ? `말하지 못한 것: ${now.unsaid}` : ''].filter(Boolean).join(' · ')}`; }
            case 'memories': return `${item.summary}\n${item.kind || 'fact'} · ${item.visibility || 'public'}${item.owner ? ` (${item.owner})` : ''}${item.pinned ? ' · 고정' : ''}${item.disabled ? ' · 비활성' : ''}`;
            case 'entityStates': return `${item.entity}.${item.slot} = ${item.value}${item.claim === 'belief' ? ` (${item.owner || '미상'}의 믿음)` : ''}`;
            case 'worldRules': return `${item.scopeName || item.scope || 'world'} · ${item.key} = ${item.value}`;
            case 'locks': return `${item.summary}\n${item.kind} · ${item.status} · 우선순위 ${item.priority ?? 2}`;
            case 'items': return `${item.name} · 소유: ${item.holder || '미상'} · 상태: ${item.status || '미상'}\n${item.meaning || ''}`;
            case 'dossier': return `${item.title}\n${(item.chunks || []).join('\n\n')}`;
            default: return String(item.summary || item.text || item.title || '');
        }
    };
    const comparable = item => JSON.stringify(item, (key, value) =>
        ['vec', 'cvec', 'avec', 'acvec', 'shown', 'echoes', 'coldRun'].includes(key) ? undefined : value);
    for (const shelf of lists) {
        const old = new Map((before[shelf] || []).map(x => [x.id, x]));
        const next = new Map((after[shelf] || []).map(x => [x.id, x]));
        for (const [id, item] of old) {
            if (!next.has(id)) changes.push({ shelf, id, type: 'removed', before: describe(shelf, item), after: '' });
            else if (comparable(item) !== comparable(next.get(id))) changes.push({ shelf, id, type: 'changed', before: describe(shelf, item), after: describe(shelf, next.get(id)), importanceBefore: item.importance, importanceAfter: next.get(id).importance });
        }
        for (const [id, item] of next) if (!old.has(id)) changes.push({ shelf, id, type: 'added', before: '', after: describe(shelf, item) });
    }
    for (const [key, label] of [['perspective', '기억·서술 방식'], ['perspectiveScope', '방식 적용 범위'], ['packetPin', '고정 장부']]) {
        const value = store => key === 'packetPin' ? store[key]?.text || '(없음)'
            : key === 'perspectiveScope' ? (hasChatPerspective(store) ? '이 채팅만 따로 설정' : '공통 기본값 사용')
            : store[key] === NARRATOR_PERSPECTIVE ? '소설·풀사칭 (모든 인물 참고)'
            : store[key] === '__public__' ? '공개 기억만' : store[key] || '자동';
        if (value(before) !== value(after)) changes.push({ shelf: 'archive', id: key, type: 'changed', before: `${label}: ${value(before)}`, after: `${label}: ${value(after)}` });
    }
    return changes;
}

export function packetSections(text) {
    const sections = [];
    let current = { name: '안내·지식 경계', chars: 0 };
    for (const line of String(text).split('\n')) {
        if (line.startsWith('## ')) { sections.push(current); current = { name: line.slice(3).split(' (')[0].split(' —')[0], chars: 0 }; }
        current.chars += line.length + 1;
    }
    sections.push(current);
    return sections.filter(s => s.chars > 1);
}

/**
 * 지난 상태를 가리는 잣대 — 장부에 실을 때와 같은 생각으로: 요약 때 물린 것, 장면(곳 · 날 · 때)이 바뀌기 전의 휘발성 칸, 날이 바뀐 옷.
 * 스토리 바이블과 세계 탭의 상태 목록이 함께 쓴다 (가리지 않으면 며칠 전 기분 · 하던 일이 지금 것처럼 섞여 보인다). 반환: (상태) => 지난 것인가
 */
/**
 * 사서가 쓴 "지금이 언제" 한 줄 속 날짜를 서고가 센 날짜에 맞춘다 ("late night of day 1" → "late night of day 8").
 * 사서가 날을 잘못 세거나, 빠진 앞 턴을 나중에 기록해 날이 밀리면 장부에 두 날짜가 함께 실린다. 날짜 말이 없으면 그대로 둔다.
 */
export function alignNowDay(note, day) {
    if (!note || !(day >= 1)) return note || '';
    return String(note)
        .replace(/\b(day\s*)(\d{1,5})\b/gi, (m, w, n) => (Number(n) === day ? m : `${w}${day}`))
        .replace(/(\d{1,5})(\s*(?:일째|일차|日目))/g, (m, n, w) => (Number(n) === day ? m : `${day}${w}`))
        .replace(/(第)(\d{1,5})(\s*[天日])/g, (m, a, n, w) => (Number(n) === day ? m : `${a}${day}${w}`));
}

export function pastStateFilter(states, turns) {
    const low = (v) => String(v || '').toLowerCase();
    const VOLATILE = new Set(['mood', 'outfit', 'holding', 'activity', 'expression', 'condition']);
    const byIndex = [...(turns || [])].sort((a, b) => (a.turnIndex || 0) - (b.turnIndex || 0));
    let acc = 0, lineFrom = 0; const dayOf = new Map();
    for (const t of byIndex) { if (t.rewind) { acc = 0; lineFrom = t.turnIndex || 0; } acc += Number(t.elapsedDays) || 0; dayOf.set(t.turnIndex, Math.floor(acc + 1e-6) + 1); }
    const today = Math.floor(acc + 1e-6) + 1;
    // 장부와 같은 기준: 사람의 상태는 장소·날짜가 바뀔 때만 지난 것이 되고, 장면 분위기는 시간대만 바뀌어도 내려간다
    let moved = 0, clock = 0;
    for (const st of states || []) {
        if (low(st.entity) !== 'scene') continue;
        const at = st.valueTurn ?? st.turnIndex ?? 0, slot = low(st.slot);
        if (['location', 'place', 'date'].includes(slot)) moved = Math.max(moved, at);
        else if (['time_of_day', 'time'].includes(slot)) clock = Math.max(clock, at);
    }
    return (st) => {
        if (st.claim === 'belief') return false;
        if (st.expired != null) return true;
        const slot = low(st.slot), at = st.turnIndex || 0, earlierDay = at < lineFrom || (dayOf.get(at) ?? today) < today; // 되돌아가기 전 시간선의 것은 지난 날의 것
        if (low(st.entity) === 'scene') return slot === 'mood' && at < Math.max(moved, clock);
        if (slot === 'location') return at < moved || earlierDay;
        if (!VOLATILE.has(slot)) return false;
        return slot === 'outfit' ? earlierDay : (at < moved || earlierDay);
    };
}

/**
 * 서고 전체를 사람이 읽기 좋은 마크다운 스토리 바이블(.md)로 내보낸다 (API 호출 0회).
 * 새 채팅 인계, 백업, 장편 롤플레잉 설정집 보관용.
 */
export function buildStoryBibleMarkdown(store, { title = '', exportedAt = '', speechOf = null } = {}) {
    const s = store || {};
    const lines = [];
    const heading = title ? `# ${title} — Memoria 스토리 바이블` : '# Memoria 스토리 바이블';
    lines.push(heading);
    const meta = [];
    if (exportedAt) meta.push(`내보낸 시각: ${exportedAt}`);
    if (Number.isFinite(s.turnCounter)) meta.push(`기록된 턴: ${s.turnCounter}`);
    // 과거로 되돌아간 이야기(회귀 · 시간 되감기)는 마지막으로 되돌아간 턴부터 센다
    const lineFrom = (s.turns || []).reduce((m, t) => (t?.rewind && t.turnIndex > m ? t.turnIndex : m), 0);
    const totalDays = (s.turns || []).reduce((a, t) => a + ((t?.turnIndex ?? 0) >= lineFrom ? (Number(t?.elapsedDays) || 0) : 0), 0);
    if (totalDays >= 1) meta.push(`작중 경과: 약 ${Math.round(totalDays)}일`);
    const latestNow = [...(s.turns || [])].sort((a, b) => (b.turnIndex || 0) - (a.turnIndex || 0)).find(t => t?.nowNote)?.nowNote;
    if (latestNow) meta.push(`현재 시점: ${alignNowDay(latestNow, Math.floor(totalDays + 1e-6) + 1)}`);
    if (meta.length) lines.push(`> ${meta.join(' · ')}`);
    lines.push('');

    const rules = (s.worldRules || []).filter(r => !r.disabled);
    if (rules.length) {
        lines.push('## 1. 세계관과 규칙');
        for (const r of rules) {
            const scope = r.scopeName || (r.scope && r.scope !== 'world' ? r.scope : '');
            lines.push(`- ${scope ? `[${scope}] ` : ''}**${r.key}**: ${r.value}${r.expired != null ? ' _(지나감 — 장부에는 싣지 않음)_' : ''}`);
        }
        lines.push('');
    }

    const sums = [
        ...(s.arcSummaries || []).filter(x => x.carried).map(x => ({ ...x, _tag: '이전 채팅 인계' })),
        ...[
            ...(s.arcSummaries || []).filter(x => !x.carried).map(x => ({ ...x, _tag: x.saga ? '초반 연대기' : '시대 요약' })),
            ...(s.chunkSummaries || []).map(x => ({ ...x, _tag: '구간 요약' })),
        ].sort((a, b) => (a.fromTurn || 0) - (b.fromTurn || 0)),
    ];
    if (sums.length) {
        lines.push('## 2. 지금까지의 이야기');
        for (const x of sums) {
            const span = Number.isFinite(x.fromTurn) && Number.isFinite(x.toTurn) ? ` (t${x.fromTurn}~t${x.toTurn})` : '';
            lines.push(`### [${x._tag}]${span}`);
            lines.push(String(x.text || '').trim());
            lines.push('');
        }
    }

    const miles = [...(s.milestones || [])].sort((a, b) => (a.turnIndex || 0) - (b.turnIndex || 0));
    if (miles.length) {
        lines.push('## 3. 주요 전환점');
        for (const m of miles) {
            const turn = Number.isFinite(m.turnIndex) ? `t${m.turnIndex}` : '';
            lines.push(`- ${turn ? `**${turn}** ` : ''}**${m.title}**${m.summary ? ` — ${m.summary}` : ''}`);
        }
        lines.push('');
    }

    const chars = (s.characters || []).filter(c => !c.disabled);
    if (chars.length) {
        lines.push('## 4. 등장인물 도감');
        for (const c of chars) {
            const aka = c.aliases?.length ? ` (${c.aliases.join(', ')})` : '';
            const role = [c.role, c.age, c.occupation].filter(Boolean).join(' · ');
            lines.push(`### ${c.name}${aka}${role ? ` — ${role}` : ''}`);
            if (c.appearance) lines.push(`- **외형**: ${c.appearance}`);
            if (c.core) lines.push(`- **본성·경계선**: ${c.core}`);
            if (c.voice) lines.push(`- **말투**: ${c.voice}`);
            if (speechOf) {
                const reg = speechOf(c.lines);
                if (reg?.shiftedFrom) {
                    const label = (r) => (r === 'polite' ? '존댓말' : '반말');
                    lines.push(`- **말씨 변화**: ${label(reg.shiftedFrom)} → ${label(reg.current)}${reg.shiftTurn ? ` (t${reg.shiftTurn})` : ''}`);
                }
            }
            if (c.traits?.length) lines.push(`- **특징**: ${c.traits.join(', ')}`);
            if (c.growth?.length) lines.push(`- **이야기 속 변화**: ${c.growth.map(g => g.text).join(' / ')}`);
            if (c.lines?.length) lines.push(`- **대표 대사**: ${c.lines.slice(-3).map(l => `"${l.text}"`).join(' / ')}`);
            lines.push('');
        }
    }

    const bonds = (s.bonds || []).filter(b => !b.disabled && b.log?.length);
    if (bonds.length) {
        lines.push('## 5. 인물 관계선');
        for (const b of bonds) {
            const path = b.log.map(step => `${step.stage}${step.calls ? ` (호칭: ${step.calls})` : ''}`).join(' → ');
            lines.push(`- **${b.from} → ${b.to}**: ${path}`);
        }
        lines.push('');
    }

    const locks = (s.locks || []).filter(l => !l.disabled);
    if (locks.length) {
        lines.push('## 6. 서약 · 복선 · 약속');
        for (const l of locks) {
            const status = l.status === 'active' ? (l.suggestResolved && !l.manual ? '풀린 듯' : '진행 중') : l.status === 'resolved' ? '해결' : l.status === 'broken' ? '어김' : l.status;
            lines.push(`- [${l.kind || 'promise'} · ${status}] ${l.summary}${l.latest?.text ? ` — 현재: ${l.latest.text}` : ''}`);
        }
        lines.push('');
    }

    const items = (s.items || []).filter(i => !i.disabled);
    if (items.length) {
        lines.push('## 7. 주요 물건');
        for (const it of items) {
            lines.push(`- **${it.name}** (소유: ${it.holder || '미상'} · 상태: ${it.status || '유지'}${it.dormant != null ? ' · 지나감' : ''})${it.meaning ? ` — ${it.meaning}` : ''}`);
        }
        lines.push('');
    }

    const states = (s.entityStates || []).filter(st => !st.disabled);
    if (states.length) {
        lines.push('## 8. 현재 상태 보드');
        const past = pastStateFilter(states, s.turns);
        for (const st of states) {
            lines.push(`- **${st.entity}.${st.slot}**: ${st.value}${past(st) ? ' _(지난 장면의 것 — 장부에는 싣지 않음)_' : ''}`);
        }
        lines.push('');
    }

    return lines.join('\n').trim() + '\n';
}
