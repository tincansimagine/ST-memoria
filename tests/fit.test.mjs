import test from 'node:test';
import assert from 'node:assert/strict';
import { fitPlan, fitChanges, median } from '../fit-engine.mjs';

const now = { tokenBudget: 20000, keepTurns: 30, hideUnit: 20, preserveRecent: 12 };

test('장문 풀사칭 · 80k: 기억은 그대로, 원문은 12개로', () => {
    const p = fitPlan({ maxContext: 80000, maxResponse: 8000, userTokens: 300, replyTokens: 7000, injected: 14141, current: now });
    assert.deepEqual(p.values, { tokenBudget: 20000, keepTurns: 12, hideUnit: 10, preserveRecent: 12 });
    assert.equal(p.level, 'ok');
    assert.deepEqual(fitChanges(now, p.values).map(c => c.key), ['keepTurns', 'hideUnit']);
});

test('기억 예산은 실제로 쓴 양보다 작아지지 않고 컨텍스트의 30%를 넘지 않는다', () => {
    const big = fitPlan({ maxContext: 200000, userTokens: 300, replyTokens: 7000, injected: 14141, current: now });
    assert.equal(big.values.tokenBudget, 20000);
    assert.ok(big.values.keepTurns > 30);
    const small = fitPlan({ maxContext: 32000, userTokens: 100, replyTokens: 600, injected: 14000, current: now });
    assert.equal(small.values.tokenBudget, 9000);
    const unknown = fitPlan({ maxContext: 128000, userTokens: 100, replyTokens: 600, current: { ...now, tokenBudget: 12000 } });
    assert.equal(unknown.values.tokenBudget, 12000);
});

test('자리가 모자라면 최소 4쌍을 두고 경고, 보존 수는 늘 보일 수를 넘지 않는다', () => {
    const p = fitPlan({ maxContext: 40000, maxResponse: 8000, userTokens: 300, replyTokens: 7000, injected: 14000, current: { ...now, preserveRecent: 20 } });
    assert.equal(p.level, 'short');
    assert.equal(p.values.keepTurns, 8);
    assert.equal(p.values.preserveRecent, 8);
    assert.equal(fitPlan({ maxContext: 64000, maxResponse: 8000, userTokens: 300, replyTokens: 7000, injected: 9000, current: now }).level, 'snug');
});

test('근거가 모자라면 고르지 않는다 · 중앙값은 튀는 글에 끌려가지 않는다', () => {
    assert.equal(fitPlan({ maxContext: 0, replyTokens: 500 }), null);
    assert.equal(fitPlan({ maxContext: 80000, replyTokens: 0 }), null);
    assert.equal(median([900, 1000, 1100, 9000]), 1050);
    assert.equal(median([]), 0);
});
