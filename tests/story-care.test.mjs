import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime, memory } from './runtime.mjs';
async function run(t,extra=[]){
    const a=await runtime({extra});
    t.after(()=>rmSync(a.dir,{recursive:true,force:true}));
    const s=a.getStore();
    s.turns=Array.from({length:10},(_,i)=>({turnIndex:i+1,mesId:i,summary:'서윤은 가게로 걸어갔다.',importance:0.4}));
    s.turnCounter=10;
    a.getSettings().chunkTurns=8;
    return {a,s};
}
test('회귀를 한 묶음에 넣지 않고 접을 때도 경계를 지킨다',async t=>{
    const {a,s}=await run(t,['timelineRuns']);
    s.turns[2].rewind=true;
    const prompts=[];
    a.llm=({prompt,systemPrompt})=>{prompts.push(systemPrompt+JSON.stringify(prompt));return 'PLOT:\n- 서윤이 가게 앞에 도착해 안으로 들어갔다.';};
    await a.summarizeChunks(s,{flushAll:true,strict:true});
    assert.deepEqual(s.chunkSummaries.map(x=>[x.fromTurn,x.toTurn]),[[1,2],[3,10]]);
    assert.equal(a.timelineRuns(s,s.chunkSummaries).length,2);
    assert.match(prompts.at(-1),/Time rewinds/);
});
