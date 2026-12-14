// Memoria — Copyright (c) 2026 tincansimagine. All rights reserved.
// 수정 · 재배포 · 재업로드 금지. 허락 범위는 LICENSE 참고.
/**
 * Memoria 장면 엔진 — 모델을 부르지 않고 본문에서 직접 읽어 내는 것들. 순수 함수만 둔다.
 *
 * - 상태창: 답변에 붙는 시간·날짜·장소·날씨 줄을 읽는다
 * - 막간: 롤플을 멈추고 뽑은 QR 결과(퀴즈·인터뷰·운세)를 알아본다
 * - 요약 레코드: WHEN/PLOT/SHIFTS/OPEN을 화면용 구조로 푼다
 * - 연표: 기억·전환점을 시간순 표로 만든다 (정렬·검색·내보내기)
 * - 연속성 검사: 모델이 낸 경고의 근거가 실제 본문에 있는지 가린다
 */

import { normalizeRecordLabels } from './craft-engine.mjs';

/* ------------------------------------------------------------
 * 상태창
 * ------------------------------------------------------------ */

const EMOJI_RX = /[\p{Extended_Pictographic}️‍]/gu;
const CLOCK_RX = /(?:\d{1,2}\s*[:：]\s*\d{2})|(?:오전|오후|새벽|아침|낮|점심|저녁|밤|자정|정오)\s*\d{0,2}\s*시?|\b\d{1,2}\s*(?:am|pm)\b|\d{1,2}\s*시(?:\s*\d{1,2}\s*분)?/i;
const DATE_RX = /\d{1,4}\s*년|\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,3}\s*일\s*(?:째|차)|\b(?:day|d)\s*[-#]?\s*\d+\b|\d{4}[-./]\d{1,2}[-./]\d{1,2}|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}\b|\(\s*[월화수목금토일]\s*\)|[월화수목금토일]요일/i;
/**
 * "장면에 있는 사람" 줄을 이름 목록으로 — 괄호 속 설명("A (asleep nearby, in the corridor)")을 먼저 걷고 쉼표로 가른다.
 * 괄호째 가르면 "A (asleep nearby" · "in the corridor)" 같은 조각이 사람 이름으로 남는다
 */
export function splitPresent(value) {
    const bare = String(value ?? '').replace(/[(（\[][^()（）\[\]]*[)）\]]/g, ' ').replace(/[(（\[][^,，、]*$/g, ' ').replace(/[)）\]]/g, ' ');
    return [...new Set(bare.split(/[,，、·;]+|\s+(?:and|&)\s+/i).map(x => x.replace(/\s+/g, ' ').trim()).filter(x => x && [...x].length <= 40))];
}

/**
 * 날짜 칸 · 시간 칸을 한 줄로 잇는다 — 두 칸이 같은 말을 품으면 한 번만 적는다
 * ("10월 24일 정오 직후" + "정오 직후 (점심 휴게 시간)" → "10월 24일 정오 직후 (점심 휴게 시간)")
 */
export function joinWhen(parts) {
    let out = '';
    for (const raw of parts || []) {
        const p = String(raw ?? '').replace(/\s+/g, ' ').trim();
        if (!p || out.includes(p)) continue;
        if (!out || p.includes(out)) { out = p; continue; }
        // 앞 칸의 끝말이 뒤 칸의 첫말과 겹치는 만큼 덜어 낸다 (낱말 경계에서만)
        let lap = 0;
        for (let n = Math.min(out.length, p.length) - 1; n >= 2; n--) {
            if (out.endsWith(p.slice(0, n)) && (n === out.length || /\s/.test(out[out.length - n - 1])) && /\s/.test(p[n])) { lap = n; break; }
        }
        out = `${out} ${p.slice(lap).trim()}`.trim();
    }
    return out;
}
const WEATHER_RX = /-?\d{1,2}\s*(?:°|℃|도(?![가-힣]))|맑음|흐림|(?<![가-힣])(?:비|눈)\s*(?:옴|내림|내리|오는|와요|온다|조금|많이|예보)|(?<![가-힣])(?:비|눈)(?![가-힣]|\s+[가-힣]{2,})|가랑비|이슬비|보슬비|장대비|함박눈|진눈깨비|싸락눈|첫눈|장마|눈발|안개|소나기|폭우|폭설|바람|구름|쌀쌀|무더|\b(?:sunny|cloudy|rain(?:y|ing)?|snow(?:y|ing)?|fog(?:gy)?|storm(?:y)?|clear|overcast)\b/i;
const PLACE_RX = /→|->|⇒|➡|📍|🏠|🏰|🗺/;
const LABEL_RX = /^[>*_\-•·|\s]*(?:[\p{Extended_Pictographic}️‍]\s*)*([^:：\n]{1,14})\s*[:：]\s*(.+)$/u;
const LABEL_KINDS = [
    [/날짜|일자|date|day|曜|日付/i, 'date'],
    [/시간|시각|time|clock|時/i, 'time'],
    [/장소|위치|현재\s*위치|place|location|where|場所/i, 'place'],
    [/날씨|기온|weather|temp|天気/i, 'weather'],
];

const clean = (s) => String(s ?? '').replace(EMOJI_RX, '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
const labelKind = (label) => (LABEL_KINDS.find(([rx]) => rx.test(clean(label))) || [])[1] || '';
const splitBar = (inner) => String(inner).split(/\s*[·•|｜∙ㆍ]\s*|\s+\/\s+/).map(p => p.trim()).filter(Boolean);

// 화면에서 카드·그림으로 바꿔 그리는 꼬리표 — [[sms|보낸 사람|내용]] [[prop:sms|…]] {{img:…}} — 는 이야기 속 소품이다.
// 내용에 "목요일 저녁 일곱 시"가 있어도 지금 시각이 아니므로 상태창을 찾기 전에 걷어 낸다.
const TAG_SPAN_RX = /\[\[[a-z][\w.-]*[:|][\s\S]{0,4000}?\]\]|\{\{[a-z][\w.-]*[:|][\s\S]{0,4000}?\}\}/gi;
// 한 겹 괄호라도 첫 칸이 "종류:이름" 꼴의 기계 표식이면 꼬리표다 ([prop:sms|…]). time:·place: 같은 상태창 라벨은 뺀다
const TAG_HEAD_RX = /^[[【(<]\s*([a-z][a-z0-9_.-]*):[a-z0-9_.-]+\s*[|｜]/;
// 첫 칸이 문자·편지·전화 같은 소품 이름이면 그 줄은 주고받은 글이다
const PROP_HEAD_RX = /^(?:문자|메시지|메세지|카톡|톡|쪽지|편지|메모|알림|전화|통화|부재중|메일|이메일|dm|sms|mms|text|message|msg|e-?mail|mail|letter|note|memo|call|phone|chat|notification)$/i;

/** 칸이 값이 아니라 문장인가 — 문자·편지·속마음의 내용은 시간 낱말이 들어 있어도 지금 시각·장소가 아니다 */
function isSentence(cell) {
    const t = clean(cell).replace(/^[[【〔「『〈(（<]+|[\]】〕」』〉)）>]+$/g, '').trim();
    const v = (t.match(/^[^\d:：]{1,14}[:：]\s*(.+)$/) || [])[1] || t;
    if (!v) return false;
    if (/^["“‘「『]/.test(v)) return true;
    const words = v.split(/\s+/).length;
    if (words >= 2 && /[?!？！]$/.test(v)) return true;
    if (words >= 3 && /[^\d\s.。…][.。…]+$/.test(v)) return true;
    return words >= 5 && /[.?!。？！…]\s+\S/.test(v);
}

function fieldsFrom(parts) {
    const when = [];
    const weather = [];
    const rest = [];
    let place = '';
    for (const raw of parts) {
        const p = clean(raw);
        if (!p) continue;
        const m = p.match(/^([^:：]{1,14})\s*[:：]\s*(.+)$/);
        const kind = m ? labelKind(m[1]) : '';
        const value = m && kind ? m[2].trim() : p;
        // "☀️ 오전 7:30"은 해 아이콘이 붙은 시간이다 — 날씨 낱말이나 기온이 있어야 날씨로 본다
        if (kind === 'date' || kind === 'time' || (!kind && (DATE_RX.test(p) || CLOCK_RX.test(p)) && !WEATHER_RX.test(p))) when.push(value);
        else if (kind === 'place' || (!kind && PLACE_RX.test(raw))) place = place ? `${place}, ${value}` : value;
        else if (kind === 'weather' || (!kind && WEATHER_RX.test(raw))) weather.push(value);
        else rest.push(value);
    }
    // 화살표가 없어도 상태창은 대개 장소를 적는다 — 숫자 없는 첫 짧은 칸
    if (!place) {
        const at = rest.findIndex(cell => cell.length <= 40 && !/[0-9]/.test(cell));
        if (at >= 0) place = rest.splice(at, 1)[0];
    }
    return {
        // 날짜 칸과 시간 칸이 같은 말을 품으면 한 번만 적는다 ("정오 직후" + "10월 24일 정오 직후")
        when: joinWhen(when).slice(0, 80),
        place: place.replace(/\s*(?:->|⇒|➡)\s*/g, ' → ').slice(0, 80),
        weather: weather.join(', ').slice(0, 60),
    };
}

const BAR_MIN = 8, BAR_MAX = 320; // 상태창 한 줄의 길이

/** loose: 꼬리표·문장 칸을 가리지 않던 예전 판정 — 그때 잘못 찍힌 시간·장소를 찾아 지울 때만 쓴다 */
function barFromLine(line, loose = false) {
    const t = line.trim().replace(/^(?:>\s*)+/, '').replace(/^[*_`#\s]+|[*_`\s]+$/g, '');
    if (t.length < BAR_MIN || t.length > BAR_MAX) return null;
    if (/^["“”'‘’]/.test(t)) return null; // 대사
    if (!loose) {
        const head = t.match(TAG_HEAD_RX);
        if (head && !labelKind(head[1])) return null;
    }
    const wrap = (!loose && t.match(/^\[\[\s*([^[\]]+?)\s*\]\]$/)) || t.match(/^[[【〔「『〈(（<]\s*([\s\S]+?)\s*[\]】〕」』〉)）>]$/);
    const inner = wrap ? wrap[1] : t;
    const parts = splitBar(inner);
    if (parts.length < 2) return null;
    if (!loose && PROP_HEAD_RX.test(clean(parts[0]))) return null;
    // 시간·날짜·장소는 값으로 적힌 칸에서만 읽는다 — 문장 칸(문자 내용·속마음)은 센 것으로 치지 않는다
    const cells = loose ? parts : parts.filter(p => !isSentence(p));
    if (cells.length < 2) return null;
    const has = { clock: cells.some(p => CLOCK_RX.test(p)), date: cells.some(p => DATE_RX.test(p)), weather: cells.some(p => WEATHER_RX.test(p)), place: cells.some(p => PLACE_RX.test(p)) };
    let score = 0;
    for (const hit of Object.values(has)) if (hit) score++;
    if (!(has.clock || has.date)) return null;
    // 괄호로 감싼 줄은 두 가지, 맨 줄은 세 가지 이상 맞아야 상태창이다 (가운뎃점이 든 서술문과 구분)
    if (!(wrap ? score >= 2 : score >= 3 && cells.length >= 3)) return null;
    if (parts.some(p => p.length > 60) || (!wrap && /[.!?。]\s*$/.test(inner))) return null;
    return { raw: line.trim(), ...fieldsFrom(cells) };
}

function barFromLabels(lines, start) {
    const run = [];
    const kinds = new Set();
    let i = start;
    while (i < lines.length && run.length < 12) {
        const l = lines[i].trim();
        const m = l && l.match(LABEL_RX);
        if (!m || m[2].length > 120) break;
        run.push(l);
        const kind = labelKind(m[1]);
        if (kind) kinds.add(kind);
        i++;
    }
    const timed = kinds.has('date') || kinds.has('time');
    if (!timed || kinds.size < 2) return null;
    return { end: i, bar: { raw: run.join('\n'), ...fieldsFrom(run.map(l => clean(l).replace(/^[>*_\-•·|\s]+/, ''))) } };
}

/** 상태창을 읽기 좋게: 태그를 걷고 줄 단위로 */
export function plainLines(text) {
    return String(text ?? '')
        .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<\s*(?:br|\/p|\/div|\/li|\/tr|\/h\d)\b[^>]*>/gi, '\n')
        .replace(/<[^>]{1,400}>/g, ' ')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .split('\n').map(l => l.replace(/[ \t]+/g, ' ').trim());
}

/**
 * 본문 속 상태창을 순서대로 찾는다 (최대 6개).
 * mode: 'auto' | 'custom'(pattern 정규식 — 괄호로 묶은 부분을 내용으로 읽는다) | 'off'
 * loose: 예전 판정 그대로 (잘못 찍힌 기록을 찾을 때만)
 */
const MAX_BARS = 6;
export function readStatusBars(text, { mode = 'auto', pattern = '', loose = false } = {}) {
    if (mode === 'off' || !text) return [];
    if (mode === 'custom') {
        let rx;
        try { rx = new RegExp(String(pattern || ''), 'gim'); } catch { return []; }
        if (!String(pattern || '').trim()) return [];
        const out = [];
        for (const m of String(text).matchAll(rx)) {
            if (!m[0].trim()) continue;
            const body = (m[1] ?? m[0]).trim();
            const lines = plainLines(body).filter(Boolean);
            const labelled = lines.length > 1 ? barFromLabels(lines, 0) : null;
            const fields = labelled ? labelled.bar : fieldsFrom(splitBar(lines.join(' ').replace(/^[[【〔「『〈(（]\s*|\s*[\]】〕」』〉)）]$/g, '')));
            out.push({ ...fields, raw: m[0].trim().slice(0, 320) });
            if (out.length >= 6) break;
        }
        return out;
    }
    // 날짜 · 시간 · 장소 꼬리표로 시작하는 겹괄호([[Date: Day 3 | 14:00 | Cafe]])는 소품이 아니라 상태창이다 — 걷어 내지 않는다
    const lines = plainLines(loose ? text : String(text).replace(TAG_SPAN_RX, (m) => (labelKind((m.match(/^[[{]{2}([a-z][\w.-]*)[:|]/i) || [])[1] || '') ? m : ' ')));
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        if (out.length >= MAX_BARS) break;
        if (!lines[i]) continue;
        const bar = barFromLine(lines[i], loose);
        if (bar) { out.push(bar); continue; }
        if (LABEL_RX.test(lines[i])) {
            const block = barFromLabels(lines, i);
            if (block) {
                out.push(block.bar);
                i = block.end - 1; // 꼬리표 줄 묶음은 한 상태창으로 — 묶음 끝 다음 줄부터 다시 본다
            }
        }
    }
    return out;
}

export function statusInline(bar) {
    return [bar?.when, bar?.place, bar?.weather].filter(Boolean).join(' · ');
}

/* ------------------------------------------------------------
 * 막간 (롤플을 멈추고 뽑은 QR 결과)
 * ------------------------------------------------------------ */

const PAUSE_RX = /\b(?:pause|stop|halt|suspend|step out of|break from|out of)\b[^.\n]{0,60}\b(?:role-?play|rp|scenario|story|narrative|fiction|character)\b|(?:롤플|롤플레이|역할극|알피|RP|시나리오|이야기|스토리)[^.\n]{0,30}(?:멈추|멈춰|중단|정지|잠시\s*멈|일시\s*정지|벗어나)/i;
const SYSTEM_MARK_RX = /<\s*system\s*>|\[\s*system|\(\s*ooc|ooc\s*:|【\s*system/i;

/** 생성 지시문이 "롤플을 멈춰라"는 문구를 담고 있는가 */
export function isPauseDirective(text) {
    const t = String(text ?? '');
    if (!PAUSE_RX.test(t)) return false;
    // 주제별 글을 쓰는 QR(자동사냥)은 장면을 잠시 멈춘 뒤 새 본문을 /sendas로 보낸다.
    // 입력한 주제나 예시 속 문구에 흔들리지 않게 지시문 머리와 구성 지시를 함께 본다.
    const topicWriter = /\bpause\s+the\s+current\s+scenario\.\s+you\s+are\s+an\s+adaptive\s+content\s+generator\b/i.test(t.slice(0, 512))
        && /<Topic\s+Analysis>/i.test(t) && /<Structure\s+Generation\s+Rules>/i.test(t);
    return !topicWriter;
}

/** 사용자 메시지 자체가 시스템 지시 모양의 멈춤 문구인가 (/send <System>… | /trigger) */
export function isPauseMessage(text) {
    const t = String(text ?? '');
    return SYSTEM_MARK_RX.test(t) && PAUSE_RX.test(t);
}

/* ------------------------------------------------------------
 * 요약 레코드 → 화면용 구조
 * ------------------------------------------------------------ */

/** 이 구간 양끝에서 확인되는 변화만. 반대편의 마음이나 아직 하지 않은 말은 보태지 않는다. */
export function chapterBonds(bonds, fromTurn, toTurn) {
    const rows = [];
    for (const b of bonds || []) {
        if (b.disabled || !b.from || !b.to) continue;
        const log = (b.log || []).filter(e => !e.backstory && e.turn > 0 && e.turn <= toTurn);
        const last = log.at(-1);
        if (!last || last.turn < fromTurn) continue;
        const before = log.filter(e => e.turn < fromTurn).at(-1);
        const calls = last.calls && last.calls !== before?.calls ? last.calls : '';
        const changed = before?.stage && last.stage && before.stage !== last.stage;
        if (!calls && !changed) continue;
        rows.push({ from: b.from, to: b.to, turn: last.turn, calls,
            was: changed ? before.stage : '', stage: changed ? last.stage : '' });
    }
    return rows.sort((a, b) => a.turn - b.turn);
}

const splitClauses = (s) => String(s || '').split(/\s+·\s+|\s*;\s+|\s*；\s*/).map(x => x.trim()).filter(Boolean);

/** WHEN/PLOT/SHIFTS/OPEN 레코드를 푼다. 구조가 없는 옛 요약은 문장 단위 beats로. */
export function parseRecord(text) {
    const out = { when: '', beats: [], shifts: [], open: [], structured: false };
    const src = normalizeRecordLabels(text).trim();
    if (!src) return out;
    let section = '';
    for (const rawLine of src.split('\n')) {
        const line = rawLine.trim();
        if (!line) continue;
        const label = line.match(/^(WHEN|PLOT|SHIFTS|OPEN)\s*[:：]\s*(.*)$/i);
        if (label) {
            out.structured = true;
            section = label[1].toUpperCase();
            const rest = label[2].trim();
            if (!rest) continue;
            if (section === 'WHEN') out.when = rest;
            else if (section === 'PLOT') out.beats.push(rest.replace(/^[-•*]\s*/, ''));
            else if (section === 'SHIFTS') out.shifts.push(...splitClauses(rest));
            else out.open.push(...splitClauses(rest));
            continue;
        }
        const body = line.replace(/^[-•*]\s*/, '');
        if (section === 'SHIFTS') out.shifts.push(...splitClauses(body));
        else if (section === 'OPEN') out.open.push(...splitClauses(body));
        else if (section === 'WHEN') out.when = `${out.when} ${body}`.trim();
        else out.beats.push(body);
    }
    if (!out.structured) {
        const sentences = src.replace(/\s+/g, ' ').match(/[^.!?。！？]+[.!?。！？]+["”’」』]?|[^.!?。！？]+$/g) || [src];
        out.beats = sentences.map(s => s.trim()).filter(Boolean);
    }
    return out;
}

/* ------------------------------------------------------------
 * 연표
 * ------------------------------------------------------------ */

/**
 * 서고에서 연표 줄을 만든다 — 기억(사건류)과 전환점을 턴 순서로.
 * 작중 시간·장소는 그 턴에 찍어 둔 값을 쓰고, 비어 있으면 바로 앞 줄 것을 흐리게 이어받는다(carried).
 */
export function buildTimelineRows(store, { minImportance = 0 } = {}) {
    const turnOf = new Map((store.turns || []).map(t => [t.turnIndex, t]));
    const rows = [];
    for (const m of store.memories || []) {
        if (m.disabled || (m.importance ?? 0.5) < minImportance) continue;
        if ((m.tags || []).includes('episode_raw')) continue;
        const t = turnOf.get(m.turnIndex);
        rows.push({
            id: m.id, kind: m.kind || 'event', star: false, turn: m.turnIndex || 0, mesId: t?.mesId ?? m.mesId ?? -1,
            when: t?.when || '', where: t?.where || '', people: [...(m.entities || [])],
            text: m.summary || '', importance: m.importance ?? 0.5, hidden: (m.visibility || 'public') !== 'public',
        });
    }
    for (const e of store.milestones || []) {
        const t = turnOf.get(e.turnIndex);
        rows.push({
            id: e.id, kind: 'milestone', star: true, turn: e.turnIndex || 0, mesId: t?.mesId ?? -1,
            when: t?.when || '', where: t?.where || '', people: [...(e.participants || [])],
            text: [e.title, e.summary].filter(Boolean).join(' — '), importance: e.grade === 'minor' ? 0.7 : 0.95, hidden: false,
        });
    }
    rows.sort((a, b) => a.turn - b.turn || (b.star - a.star) || b.importance - a.importance);
    let lastWhen = '';
    let lastWhere = '';
    rows.forEach((r, i) => {
        r.order = i + 1;
        if (r.when) lastWhen = r.when; else if (lastWhen) { r.when = lastWhen; r.whenCarried = true; }
        if (r.where) lastWhere = r.where; else if (lastWhere) { r.where = lastWhere; r.whereCarried = true; }
    });
    return rows;
}

/** 표 보기의 검색·거르기·정렬 */
export function filterTimelineRows(rows, { query = '', minStars = 0, sort = 'order', desc = false } = {}) {
    const q = String(query || '').trim().toLowerCase();
    const stars = (r) => Math.max(1, Math.min(5, Math.round((r.importance ?? 0.5) * 5)));
    let out = rows.filter(r => stars(r) >= minStars
        && (!q || `${r.text} ${r.when} ${r.where} ${r.people.join(' ')}`.toLowerCase().includes(q)));
    const key = { order: r => r.order, when: r => r.order, where: r => r.where || '￿', importance: r => r.importance }[sort] || (r => r.order);
    out = [...out].sort((a, b) => {
        const ka = key(a), kb = key(b);
        const d = typeof ka === 'string' ? ka.localeCompare(kb) : ka - kb;
        return d || a.order - b.order;
    });
    return desc ? out.reverse() : out;
}

export const importanceStars = (v) => Math.max(1, Math.min(5, Math.round((v ?? 0.5) * 5)));

export function timelineMarkdown(rows) {
    const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
    const head = '| 순서 | 작중 시간 | 장소 | 인물 | 내용 | 중요도 | 메시지 |\n|---|---|---|---|---|---|---|';
    return [head, ...rows.map(r => `| ${r.order} | ${cell(r.when)} | ${cell(r.where)} | ${cell(r.people.join(', '))} | ${cell(r.text)} | ${'★'.repeat(importanceStars(r.importance))} | ${r.mesId >= 0 ? `#${r.mesId}` : ''} |`)].join('\n');
}

/** CSV — 엑셀에서 한글이 깨지지 않게 BOM을 붙인다 */
export function timelineCsv(rows) {
    const cell = (s) => `"${String(s ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
    const lines = [['순서', '작중 시간', '장소', '인물', '내용', '중요도', '메시지'].map(cell).join(',')];
    for (const r of rows) lines.push([r.order, r.when, r.where, r.people.join(', '), r.text, importanceStars(r.importance), r.mesId >= 0 ? `#${r.mesId}` : ''].map(cell).join(','));
    return `﻿${lines.join('\r\n')}`;
}

/**
 * 연표 그래프의 배치 — 가로는 사건 순서(작중 시간 띠로 묶음), 세로는 인물 또는 장소 줄.
 * 자주 나온 8개까지 줄을 주고 나머지는 한 줄로 모은다.
 */
export function layoutTimelineGraph(rows, { by = 'people', maxLanes = 8, other = '그 밖' } = {}) {
    const keysOf = (r) => (by === 'place' ? [r.where || '?'] : (r.people.length ? r.people : ['?']));
    const count = new Map();
    for (const r of rows) for (const k of keysOf(r)) count.set(k, (count.get(k) || 0) + 1);
    const top = [...count.entries()].filter(([k]) => k !== '?').sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, maxLanes).map(([k]) => k);
    const hasOther = rows.some(r => keysOf(r).some(k => !top.includes(k)));
    const lanes = hasOther ? [...top, other] : top;
    const laneOf = (k) => (top.includes(k) ? top.indexOf(k) : lanes.length - 1);
    const points = rows.map((r, x) => ({ row: r, x, lanes: [...new Set(keysOf(r).map(laneOf))].sort((a, b) => a - b) }));
    // 작중 시간 띠: 같은 시간 표기가 이어지는 구간
    const bands = [];
    // 띠는 굵게 묶는다: "3일째 저녁"·"3일째 밤"은 "3일째" 한 띠 (정확한 시간은 점을 누르면 보인다)
    const coarse = (when) => { const parts = String(when || '').trim().split(/\s+/); return parts.length > 1 ? parts[0] : parts[0] || ''; };
    points.forEach((p) => {
        const label = coarse(p.row.when);
        const last = bands[bands.length - 1];
        if (last && last.label === label) last.to = p.x;
        else bands.push({ label, from: p.x, to: p.x });
    });
    return { lanes, points, bands };
}

/* ------------------------------------------------------------
 * 연속성 검사
 * ------------------------------------------------------------ */

const squash = (s) => String(s ?? '').toLowerCase().replace(/[\s"'`“”‘’「」『』《》〈〉()[\]{}…·.,!?~\-—–:;。、！？，＊*_]/g, '');

/**
 * 모델이 낸 경고를 가린다.
 * - 답변에서 인용했다는 문장이 실제 답변에 없으면 지어낸 경고다 → 버린다.
 * - 근거 문장이 보여 준 자료에 없으면 확신할 수 없다 → 걸러 두되 볼 수는 있게 남긴다.
 */
export function verifyIssues(issues, reply, context) {
    const replyN = squash(reply);
    const contextN = squash(context);
    const kept = [];
    const filtered = [];
    const seen = new Set();
    for (const raw of Array.isArray(issues) ? issues : []) {
        if (!raw || typeof raw !== 'object') continue;
        const issue = {
            quote: String(raw.quote ?? '').trim().slice(0, 240),
            evidence: String(raw.evidence ?? '').trim().slice(0, 240),
            source: String(raw.source ?? '').trim().slice(0, 40),
            problem: String(raw.problem ?? '').trim().slice(0, 300),
        };
        if (!issue.problem) continue;
        const q = squash(issue.quote);
        if (q.length < 3 || !replyN.includes(q)) continue;
        if (seen.has(q)) continue;
        seen.add(q);
        const e = squash(issue.evidence);
        if (e.length >= 4 && contextN.includes(e)) kept.push(issue);
        else filtered.push({ ...issue, why: '근거 문장을 기록·최근 대화에서 그대로 찾지 못했어요' });
    }
    return { kept: kept.slice(0, 6), filtered: filtered.slice(0, 6) };
}

/** 재확인의 판정을 경고에 반영한다 (근거를 확인한 경고는 "아니다"가 있어야 빠지고, 못 한 경고는 "맞다"가 있어야 산다) */
export function applyVerdicts(kept, filtered, verdicts) {
  const by = /* @__PURE__ */ new Map();
  for (const v of Array.isArray(verdicts) ? verdicts : []) {
    const n = Number(v?.n);
    if (!v || !Number.isInteger(n) || n < 1 || by.has(n)) continue;
    by.set(n, { keep: v.keep === true || v.keep === "true", why: String(v.why ?? "").trim().slice(0, 200) });
  }
  const outKept = [], outFiltered = [];
  kept.forEach((x, i) => {
    const v = by.get(i + 1);
    if (v && !v.keep) outFiltered.push({ ...x, why: v.why || '재확인에서 근거가 약하다고 봤습니다' });
    else outKept.push(x);
  });
  filtered.forEach((x, i) => {
    const v = by.get(kept.length + i + 1);
    if (v?.keep) {
      const { why: _w, ...rest } = x;
      outKept.push(rest);
    } else outFiltered.push(v?.why ? { ...x, why: v.why } : x);
  });
  return { kept: outKept.slice(0, 6), filtered: outFiltered.slice(0, 8) };
}
