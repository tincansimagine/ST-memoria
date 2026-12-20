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

test('압축본은 유지하고 새 회상을 이어 붙이며 시점 변경·해제 때 빠진다', async t => {
    const {a,s}=await setup(t,['buildPacketWithinBudget','ledgerBaseFrom','replaceLedgerBase','activeLedgerBase']);
    const q='은서의 오르골 기억나?';
    a.context.chat.splice(0,Infinity,{is_user:true,mes:q});
    const parts=await a.buildPacketSections(q);
    const base=a.ledgerBaseFrom(parts,'두 사람은 항구를 떠났다.',s);
    s.packetPin={text:'이전 고정'};
    a.replaceLedgerBase(s,JSON.parse(JSON.stringify(base)));
    assert.equal(s.packetPin,undefined);
    s.turnCounter++;
    s.memories.push(memory('new',{turnIndex:101,summary:'서준의 새 소식'}));
    for(const splitInjection of [true,false]){
        a.getSettings().splitInjection=splitInjection;
        const packet=await a.buildPacketWithinBudget(q);
        assert.match(packet.text,/항구를 떠났다/);
        assert.match(packet.text,/오르골/);
        assert.ok(packet.tokens <= a.getSettings().tokenBudget);
    }
    s.turnCounter=99;
    assert.equal(a.activeLedgerBase(s),null);
    s.turnCounter=101;
    a.getSettings().ledgerOff=['story'];
    assert.equal(a.activeLedgerBase(s),null);
    a.replaceLedgerBase(s,null);
    assert.equal(s.memories.length,31);
    assert.doesNotMatch((await a.buildPacketWithinBudget(q)).text,/항구를 떠났다/);
});

test('직접 압축한 구간은 중복하지 않고 그 뒤의 줄거리는 유지한다', async t => {
    const {a,s}=await setup(t,['buildPacketWithinBudget','ledgerBaseFrom','replaceLedgerBase','removeDerivedForTurn']);
    const q='안녕';
    a.context.chat.splice(0,Infinity,{is_user:true,mes:q});
    s.turns=[{id:'old',turnIndex:90,mesId:90}];
    const parts=await a.buildPacketSections(q);
    a.replaceLedgerBase(s,a.ledgerBaseFrom(parts,'열쇠를 받았다.',s));
    const r=a.renderPacket({...parts,base:s.ledgerBase,turnNow:120,summaries:[{fromTurn:101,toTurn:110,level:'chunk',text:'문을 열었다.'}]});
    assert.match(r,/열쇠를 받았다/);
    assert.match(r,/문을 열었다/);
    a.removeDerivedForTurn(s,90);
    assert.equal(s.ledgerBase,undefined);
});

test('인용은 여유가 있고 같은 원문일 때만, 한 턴에 비밀이 있으면 주변 문장 제외',async t=>{
    const {a,s}=await setup(t,['passageRoom','exactPassage','mesHashOf']);
    const settings={tokenBudget:20000};
    const limits={maxContext:80000,maxResponse:4000};
    assert.equal(a.passageRoom(settings,limits,70000,20000),0);
    assert.equal(a.passageRoom(settings,limits,null,20000),0);
    const room=a.passageRoom(settings,limits,34000,20000);
    const msg={mes:'바람이 불었다. 오르골은 저 나무 밑에 두자. 은서는 한숨을 쉬었다.',is_system:true,extra:{memoria_hidden:true}};
    a.context.chat.splice(0,Infinity,null,msg);
    const m=s.memories[0];
    m.excerpt='오르골은 저 나무 밑에 두자.';
    s.turns=[{mesId:1,turnIndex:1,mesHash:a.mesHashOf(msg)}];
    const get=()=>a.exactPassage(s,m,room,[],true);
    assert.equal(get(),msg.mes);
    assert.equal(a.exactPassage(s,m,room,[],false),m.excerpt);
    s.memories.push(memory('p',{turnIndex:1,visibility:'private'}));
    assert.equal(get(),m.excerpt);
    msg.extra={};
    assert.equal(get(),'');
    msg.extra.memoria_hidden=true;
    msg.mes+='수정';
    assert.equal(get(),'');
});
