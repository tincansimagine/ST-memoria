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
 * HippoRAG-inspired Bipartite Personalized PageRank (2-hop associative recall).
 * - Nodes: eligible memories + uncommon bridge cues (tags, hints, cues, rare nouns/entities).
 * - Strictly enforces `sameKnowledgeScope` on every transition so private memories NEVER leak across scopes.
 * - Preserves direct 1-hop evidence AND reaches 2-hop chains (A -> B -> C) via 4 damped power iterations.
 * - Optional `queryTokens` enables HippoRAG 2 query-aligned completion: memories reached via graph walk that
 *   cover query terms missing from the seed memory receive a completion lift.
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

    // 스코프 단위로 이분 그래프 PPR(4회 반복) 수행 — 서로 다른 지식 경계 간 간선 자체가 존재하지 않으므로 비밀 누출 원천 차단
    const seedsByScope = new Map();
    for (const s of activeSeeds) {
        const key = knowledgeKey(s.m);
        if (!seedsByScope.has(key)) seedsByScope.set(key, []);
        seedsByScope.get(key).push(s);
    }

    for (const [scopeKey, scopeSeeds] of seedsByScope) {
        const sc = scopes.get(scopeKey);
        if (!sc || sc.size < 2) continue;
        const maxDf = Math.max(3, Math.ceil(sc.size * 0.12));

        // 1) 이 스코프 안의 희귀 다리(bridge) 역색인: bridgeTerm -> [memId, ...]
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

        // 2) 시드 사전확률(prior) 초기화
        const prior = new Map();
        let priorSum = 0;
        for (const s of scopeSeeds) {
            if (!memToBridges.has(s.m.id)) continue;
            prior.set(s.m.id, (prior.get(s.m.id) || 0) + s.score);
            priorSum += s.score;
        }
        if (!priorSum) continue;
        for (const [id, v] of prior) prior.set(id, v / priorSum);

        // 3) Bipartite Personalized PageRank (4회 반복, damping α = 0.72)
        //    1~2회차: 1홉 연결(A->B), 3~4회차: 2홉 연쇄(A->B->C)까지 안정적으로 도달
        const alpha = 0.72;
        let p = new Map(prior);
        const reachedVia = new Map();
        const reachedCues = new Map();
        for (const s of scopeSeeds) reachedVia.set(s.m.id, s.m.id);

        for (let iter = 0; iter < 4; iter++) {
            const bridgeMass = new Map();
            const bridgeOwner = new Map();
            for (const [mid, mass] of p) {
                if (mass < 1e-4) continue;
                const bridges = memToBridges.get(mid);
                if (!bridges?.length) continue;
                // 희귀한 다리일수록 높은 전이 가중치 (1 / deg(bridge))
                let wSum = 0;
                const ws = bridges.map(b => { const w = 1 / Math.sqrt(bridgeToMems.get(b).length); wSum += w; return w; });
                for (let i = 0; i < bridges.length; i++) {
                    const b = bridges[i];
                    const delta = mass * (ws[i] / wSum);
                    bridgeMass.set(b, (bridgeMass.get(b) || 0) + delta);
                    if (!bridgeOwner.has(b) || delta > bridgeOwner.get(b).delta) {
                        bridgeOwner.set(b, { mid, delta });
                    }
                }
            }
            const next = new Map();
            for (const [id, pr] of prior) next.set(id, (1 - alpha) * pr);
            for (const [b, bMass] of bridgeMass) {
                const targets = bridgeToMems.get(b);
                if (!targets?.length) continue;
                const share = (alpha * bMass) / targets.length;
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

        // 4) PPR 점수를 회상 점수 스케일로 정규화 + 1홉 강한 증거 + HippoRAG 2 질의 보완(missing-facet completion)
        let maxWalk = 0;
        for (const [mid, val] of p) {
            if (!seedIds.has(mid) && val > maxWalk) maxWalk = val;
        }
        if (maxWalk <= 0) continue;

        for (const [mid, val] of p) {
            if (seedIds.has(mid) || val < maxWalk * 0.12) continue;
            const m = rowById.get(mid);
            if (!m || m.pinned) continue;
            const cues = [...(reachedCues.get(mid) || [])];
            if (!cues.length) continue;

            // 직접 1홉 공유 여부 + 인물 공유 보너스
            const directShared = cues.filter(term => cueMap.get(topSeed.m.id)?.has(term));
            const person = (m.entities || []).some(e => seedEntities.has(canonicalName(e)));
            const relWalk = val / maxWalk; // 0.12 .. 1.0
            const isTwoHop = directShared.length === 0;
            if (isTwoHop && maxHops < 2) continue;
            // 기본 그래프 연상 점수 — 직접 1등 시드를 덮어쓰지 않도록 항상 topSeed.score 아래로 상한을 둔다
            let score = Math.min(topSeed.score - 0.015, Math.min(0.49, topSeed.score * (0.58 + 0.22 * relWalk) + Math.min(0.10, directShared.length * 0.04) + (person ? 0.03 : 0)));

            // HippoRAG 2 질의 보완: 시드 기억에는 없지만 유저 질문에는 있던 나머지 조건을 다리 기억이 채워주면 2~3등(Bookend 최신 자리)으로 끌어올린다
            let completionHits = 0;
            if (missingQueryTerms.length && docTermsOf) {
                const mTerms = docTermsOf(mid);
                if (mTerms?.size) {
                    for (const qt of missingQueryTerms) if (mTerms.has(qt)) completionHits++;
                }
            }
            if (completionHits > 0) {
                score = Math.min(topSeed.score - 0.005, Math.max(score, topSeed.score * 0.88 + Math.min(0.08, completionHits * 0.04)));
            } else if (directShared.length < 2 && !(directShared.length && person) && !(isTwoHop && relWalk >= 0.25)) {
                continue; // 1홉도 약하고 2홉 전이도 미미하며 질의 보완도 없는 노이즈 차단
            }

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
        if (Array.isArray(copy.shifts)) copy.shifts = copy.shifts.filter(s => s && typeof s === 'object' && typeof s.who === 'string' && typeof s.to === 'string' && Number.isFinite(s.turnIndex));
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
    const { checkpoints, recCache, shownLog, ...data } = store;
    return JSON.stringify(data, (key, value) => (VECTOR_FIELDS.includes(key) ? undefined : value));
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
    const point = { id, label: String(label).slice(0, 100), at: now, turn: store.turnCounter, bytes, data };
    const points = [point, ...(store.checkpoints || [])].slice(0, 3);
    let total = bytes;
    store.checkpoints = points.filter((p, i) => i === 0 || (total += p.bytes || new TextEncoder().encode(p.data).length) <= 6 * 1024 * 1024);
    return point;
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
    const totalDays = (s.turns || []).reduce((a, t) => a + (Number(t?.elapsedDays) || 0), 0);
    if (totalDays >= 1) meta.push(`작중 경과: 약 ${Math.round(totalDays)}일`);
    const latestNow = [...(s.turns || [])].sort((a, b) => (b.turnIndex || 0) - (a.turnIndex || 0)).find(t => t?.nowNote)?.nowNote;
    if (latestNow) meta.push(`현재 시점: ${latestNow}`);
    if (meta.length) lines.push(`> ${meta.join(' · ')}`);
    lines.push('');

    const rules = (s.worldRules || []).filter(r => !r.disabled);
    if (rules.length) {
        lines.push('## 1. 세계관과 규칙');
        for (const r of rules) {
            const scope = r.scopeName || (r.scope && r.scope !== 'world' ? r.scope : '');
            lines.push(`- ${scope ? `[${scope}] ` : ''}**${r.key}**: ${r.value}`);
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
            const status = l.status === 'active' ? '진행 중' : l.status === 'resolved' ? '해결' : l.status === 'broken' ? '어김' : l.status;
            lines.push(`- [${l.kind || 'promise'} · ${status}] ${l.summary}${l.latest?.text ? ` — 현재: ${l.latest.text}` : ''}`);
        }
        lines.push('');
    }

    const items = (s.items || []).filter(i => !i.disabled);
    if (items.length) {
        lines.push('## 7. 주요 물건');
        for (const it of items) {
            lines.push(`- **${it.name}** (소유: ${it.holder || '미상'} · 상태: ${it.status || '유지'})${it.meaning ? ` — ${it.meaning}` : ''}`);
        }
        lines.push('');
    }

    const states = (s.entityStates || []).filter(st => !st.disabled);
    if (states.length) {
        lines.push('## 8. 현재 상태 보드');
        for (const st of states) {
            lines.push(`- **${st.entity}.${st.slot}**: ${st.value}`);
        }
        lines.push('');
    }

    return lines.join('\n').trim() + '\n';
}
