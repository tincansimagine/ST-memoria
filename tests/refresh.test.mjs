import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime, memory } from './runtime.mjs';

async function setup(t, extra = []) {
    const a = await runtime({extra});
    t.after(() => rmSync(a.dir, {recursive:true,force:true}));
    const s = a.getStore();
    s.turnCounter = 100;
    s.characters = ['은서','도현','서준'].map(name => ({name}));
    s.memories = Array.from({length:30}, (_,i) => memory(String(i), {turnIndex:i+1,mesId:i+1,entities:[i ? '서준':'은서'],cueRev:1,summary:i?'서준이 마당에서 운동했다.':'은서가 정원에서 오르골을 감췄다.'}));
    return {a,s};
}
test('호명만으로 자리에 없던 사람의 사건을 꺼내지 않는다', async t => {
    const {a}=await setup(t);
    for (const scene of ['', '도현은 창가에 서 있었다.']) {
        assert.equal((await a.retrieveMemories('은서, 오늘은 그냥 같이 영화 보자',[],scene)).selected.some(m=>m.id==='0'),false);
    }
    assert.equal((await a.retrieveMemories('은서, 정원에 숨긴 오르골 기억나?',[])).selected[0].id,'0');
});

test('장소가 같아도 행위가 다른 사건을 구별한다', async t => {
    const {a,s}=await setup(t);
    s.memories.push(memory('other',{turnIndex:90,entities:['은서'],summary:'은서가 정원에서 손수건을 선물했다.'}));
    for(const [action,id] of [['숨겨 둔','0'],['남에게 준','other']]){
        const r=await a.retrieveMemories('은서가 정원에서 '+action+' 물건이 뭐였더라?',[]);
        assert.equal(r.selected[0]?.id,id);
    }
});
