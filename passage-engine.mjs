// Memoria — Copyright (c) 2026 tincansimagine. All rights reserved.
// 수정 · 재배포 · 재업로드 금지. 허락 범위는 LICENSE 참고.
// 대목 적기의 순수한 부분 — 모델을 부르지 않는다.
// 채팅에서 고른 한 대목(여기부터 ~ 여기까지)을 기억 한 장으로 적을 때, 보낼 글을 짓고 돌아온 답을 읽고,
// 답이 원문 대사를 그대로 옮겼는지 가린다. 대목의 기억은 "무슨 일이 있었나"만 적는다 —
// 대사를 그대로 실으면 나중 장면에서 그 말을 다시 읊게 되고, 분위기 묘사는 사건만 읽어도 알 수 있다.

const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** 한 번에 보낼 수 있는 대목의 크기 (메시지 수 · 글자 수) */
export const PASSAGE_MAX_MESSAGES = 60;
export const PASSAGE_MAX_CHARS = 60000;

/**
 * 고른 범위를 정리한다. a · b: 메시지 번호 (어느 쪽이 앞이어도 된다), usable(i): 그 메시지를 실을 수 있나.
 * 반환: { from, to, ids } | null (실을 메시지가 없음)
 */
export function passageRange(a, b, usable = () => true) {
    const from = Math.min(Number(a), Number(b)), to = Math.max(Number(a), Number(b));
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0) return null;
    const ids = [];
    for (let i = from; i <= to; i++) if (usable(i)) ids.push(i);
    return ids.length ? { from: ids[0], to: ids[ids.length - 1], ids } : null;
}

/**
 * 사서에게 보낼 대목의 글. lines: [{ id, name, text }]. 너무 길면 메시지마다 고르게 줄인다 (앞머리와 끝을 남긴다).
 * 반환: { script, clipped(줄였는가) }
 */
export function passageScript(lines, maxChars = PASSAGE_MAX_CHARS) {
    const rows = (lines || []).map(l => ({ id: l.id, name: squash(l.name) || '?', text: String(l.text ?? '').trim() })).filter(l => l.text);
    const total = rows.reduce((n, l) => n + l.text.length, 0);
    let clipped = false;
    if (total > maxChars && rows.length) {
        const each = Math.max(400, Math.floor(maxChars / rows.length));
        for (const l of rows) {
            if (l.text.length <= each) continue;
            const head = Math.ceil(each * 0.6), tail = each - head;
            l.text = `${l.text.slice(0, head)} … ${l.text.slice(-tail)}`;
            clipped = true;
        }
    }
    return { script: rows.map(l => `[#${l.id}] ${l.name}:\n${l.text}`).join('\n\n'), clipped };
}

const QUOTE_RX = /"([^"\n]{2,400})"|“([^”\n]{2,400})”|「([^」\n]{2,400})」|『([^』\n]{2,400})』|‘([^’\n]{2,400})’/g;
const bare = (s) => String(s ?? '').toLowerCase().replace(/[\s.,!?…~·'"“”‘’「」『』()\-—]/g, '');

/**
 * 기록 글 안에서 원문을 그대로 옮긴 대사. 따옴표 안의 말이 여섯 글자(다듬은 뒤) 이상이고 원문에 그대로 있으면 옮긴 것이다.
 * 이름이나 물건 이름처럼 짧게 따옴표를 친 말은 건드리지 않는다. 반환: 옮긴 대사들 (따옴표 포함한 원래 꼴)
 */
export function liftedLines(record, source) {
    const hay = bare(source);
    const out = [];
    for (const m of String(record ?? '').matchAll(QUOTE_RX)) {
        const said = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '';
        const key = bare(said);
        if (key.length >= 6 && hay.includes(key)) out.push(m[0]);
    }
    return out;
}

/**
 * 따옴표 없이 옮겨 온 대사가 있는가 — 원문의 대사(따옴표 안) 가운데 열 글자(다듬은 뒤) 이상이 기록 글에 그대로 들어 있으면 그렇다.
 * 걷어 낼 자리를 알 수 없으니 다시 쓰게 할 때만 쓴다. 반환: 겹친 원문 대사들
 */
export function echoedLines(record, source) {
    const hay = bare(record);
    const out = [];
    for (const m of String(source ?? '').matchAll(QUOTE_RX)) {
        const said = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '';
        const key = bare(said);
        if (key.length < 10) continue;
        const win = Math.min(key.length, 14);
        for (let i = 0; i + win <= key.length; i += 2) if (hay.includes(key.slice(i, i + win))) { out.push(said); break; }
    }
    return out;
}

/** 옮긴 대사를 글에서 걷어 낸다 (다시 쓰게 해도 남았을 때만 쓰는 마지막 손질) — 빈자리의 군더더기 문장부호도 다듬는다 */
export function dropLifted(record, lifted) {
    let t = String(record ?? '');
    // 걷어 낸 대사에 붙어 있던 따옴표와 "-라고 · -라며 · 하고"만 함께 걷는다 — 글 전체에서 "하고"를 지우면 "민수하고 영희"가 망가진다
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const q of lifted || []) if (q) t = t.replace(new RegExp(`["“‘「『]?${esc(q)}["”’」』]?(?:\\s*(?:이라고|라고|이라며|라며|하고)(?=\\s))?`, 'g'), '');
    return t.replace(/\s*[:：]\s*(?=[.,;]|$)/gm, '').replace(/\(\s*\)/g, '').replace(/\s+([.,;!?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
}

/**
 * 사서의 답을 읽는다. raw: 이미 풀어낸 객체. 반환: { title, text, people, cues, kind } | null (쓸 글이 없음)
 * 글은 한 덩어리 문단으로 받고, 줄 머리의 글머리표는 걷는다.
 */
export function readPassage(raw, { maxText = 600 } = {}) {
    if (!raw || typeof raw !== 'object') return null;
    const body = raw.record ?? raw.text ?? raw.summary ?? raw.content;
    const text = squash(Array.isArray(body) ? body.join(' ') : String(body ?? '').replace(/^\s*[-•*]\s+/gm, ''));
    if (text.length < 12) return null;
    const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,，、\n]/)).map(x => squash(x).replace(/^["'“”]+|["'“”]+$/g, '')).filter(Boolean);
    const cut = text.length > maxText ? text.slice(0, maxText).replace(/[^.。!?…]*$/, '').trim() || text.slice(0, maxText) : text;
    return {
        title: squash(raw.title ?? raw.name ?? '').replace(/^["'“”「『]+|["'“”」』]+$/g, '').slice(0, 40),
        text: cut,
        people: [...new Set(list(raw.people ?? raw.who ?? raw.cast))].slice(0, 6),
        cues: [...new Set(list(raw.recall ?? raw.cues ?? raw.keys))].filter(c => c.length >= 2 && c.length <= 40).slice(0, 6),
        kind: squash(raw.kind ?? '').toLowerCase(),
    };
}
