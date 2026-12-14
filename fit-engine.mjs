/**
 * 환경에 맞추기 — 이 채팅의 글 길이와 컨텍스트 크기로 기억 예산 · 원문으로 둘 메시지 수를 고른다.
 * 기억이 먼저 자리를 잡고, 남는 자리를 최근 원문에 나눈다. 장문일수록 원문을 줄이고 기억은 줄이지 않는다.
 * 모델 호출 없음 · 값만 계산한다.
 */

export const FIT_KEYS = Object.freeze(['tokenBudget', 'keepTurns', 'hideUnit', 'preserveRecent']);

/** 카드 · 프리셋 · 로어북이 쓰는 자리 (대략) */
const FIXED = 10000;
const MIN_PAIRS = 4, SNUG_PAIRS = 6, MAX_PAIRS = 30;

export function median(xs) {
    const v = xs.filter(x => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
    if (!v.length) return 0;
    const mid = v.length >> 1;
    return v.length % 2 ? v[mid] : Math.round((v[mid - 1] + v[mid]) / 2);
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/**
 * maxContext  — 실리태번 컨텍스트 크기
 * maxResponse — 최대 응답 길이 (모르면 0)
 * userTokens / replyTokens — 내 말 · 답 토큰 중앙값
 * injected    — 지난 주입 크기 (모르면 0)
 * current     — 지금 설정값
 * 반환: null (판단할 근거가 모자람) | { values, pairs, level: 'ok' | 'snug' | 'short', room }
 */
export function fitPlan({ maxContext = 0, maxResponse = 0, userTokens = 0, replyTokens = 0, injected = 0, current = {} } = {}) {
    if (!(maxContext >= 4000) || !(replyTokens > 0)) return null;
    const pair = Math.max(1, userTokens) + replyTokens;
    // 기억 예산: 실제로 쓴 만큼보다 넉넉히, 컨텍스트의 30% · 3만을 넘지 않게
    const hi = Math.min(30000, Math.floor(maxContext * 0.3 / 1000) * 1000);
    const lo = Math.min(10000, hi);
    const base = injected > 0 ? Math.ceil(injected * 1.3 / 2000) * 2000 : Number(current.tokenBudget) || 20000;
    const tokenBudget = clamp(base, lo, hi);
    const room = maxContext - tokenBudget - Math.max(maxResponse, replyTokens) - FIXED;
    const exact = Math.max(0, room) / pair;
    const pairs = clamp(Math.round(exact), MIN_PAIRS, MAX_PAIRS);
    const keepTurns = pairs * 2;
    const hideUnit = Math.max(10, Math.round(keepTurns / 2));
    const preserveRecent = clamp(Math.round(Number(current.preserveRecent) || 6), 1, keepTurns);
    const level = exact < MIN_PAIRS - 0.5 ? 'short' : exact < SNUG_PAIRS - 0.5 ? 'snug' : 'ok';
    return { values: { tokenBudget, keepTurns, hideUnit, preserveRecent }, pairs, level, room: Math.max(0, room) };
}

/** 바뀌는 값만 — [{ key, from, to }] */
export function fitChanges(current, values) {
    return FIT_KEYS.filter(k => values[k] != null && Number(current[k]) !== values[k])
        .map(k => ({ key: k, from: Number(current[k]), to: values[k] }));
}
