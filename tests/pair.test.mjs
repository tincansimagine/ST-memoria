import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime } from './runtime.mjs';

const from = '유진', to = '다희', key = '달구경';
const code = { kind:'code', from, to, key, line:'달구경은 둘이 산책하자는 뜻', proof:'유진이 다희에게 달구경을 가자고 했다.' };
const habit = { kind:'habit', from, to, key:'이다희', condition:'걱정되면', contrast:'평소에는 다희', line:'걱정되면 이다희라고 부른다',
    proof:'평소에는 다희라고 부르다가 걱정되면 이다희라고 불렀다.' };

async function setup(t) {
    const a = await runtime({extra:['recordBondNotes','notesForScene','dropTies','noteShown','shownEvidence','itemPairLines','renumberTurns','tieReview','readPairReview','acceptPairReview']});
    t.after(() => rmSync(a.dir,{recursive:true, force:true}));
    a.context.chat.length = 0;
    a.getSettings().itemTracking = true;
    const s = a.getStore();
    s.bonds.push({from,to,log:[{turn:1}]},{from:to,to:from,log:[{turn:1}]});
    const add = (x, where='공원', shown=[]) => {
        const mes = {mes:x.proof}, mesId = a.context.chat.push(mes)-1;
        const turn = {where,turnIndex:++s.turnCounter,mesId};
        s.turns.push(turn);
        a.noteShown(s,mes,mesId,{ evidence:a.shownEvidence({ tieNotes:shown },shown.map(y=>y.line).join(' ')) },30);
        a.recordBondNotes(s,[x],[{turn,mes,mesId,text:x.proof}]);
    };
    const read = (text=key) => a.notesForScene(s,new Set([from,to]),text,3);
    const review = value => {
        const batch = a.tieReview(s,1,s.turnCounter);
        const result = a.readPairReview('PAIR: '+value,batch);
        a.acceptPairReview(s,result.decisions);
        return batch;
    };
    return {a,s,add,read,review};
}

test('약속된 말은 명시적인 합의나 서로 다른 화자의 사용이 필요하다',async t=>{
    const {add,read,a,s,review} = await setup(t);
    add(code);
    add({...code,proof:'유진은 또 달구경을 가고 싶었다.'});
    assert.equal(read().length,0);
    add({...code,from:to,to:from,proof:'다희가 유진에게 달구경을 가자고 말했다.'});
    review('q1');
    assert.equal(read().length,1);
    assert.equal(read('평범한 일상').length,0);
    a.dropTies(s,1);
    assert.equal(read().length,0);
    add({...code,agreement:'산책하자는 암호로 정했다',proof:'둘은 달구경을 산책하자는 암호로 정했다.'});
    review('q1');
    assert.equal(read().length,1);
});

test('같은 장면·장부에서 반복한 호칭·평소와 차이가 없는 호칭은 새 근거가 아니다',async t=>{
    const {add,read,a,s,review} = await setup(t);
    add(habit);
    add({...habit,proof:habit.proof+' 또.'});
    assert.ok(review('none').block.includes('공원'));
    const next = {...habit,proof:'이번에도 '+habit.proof};
    add(next,'역',[habit]);
    add({...next,contrast:'',proof:'확인되지 않은 문장'},'역');
    assert.equal(read(habit.condition).length,0);
    add(next,'역');
    assert.equal(read(habit.condition).length,0);
    assert.ok(review('q1').block.includes('역'));
    assert.equal(read(habit.condition)[0].line,habit.line);
    s.turns.splice(1,1);
    assert.ok(a.renumberTurns(s));
    assert.equal(read(habit.condition).length,1);
    a.dropTies(s,1);
    assert.equal(read(habit.condition).length,0);
});

test('두 사람에게만 의미 있는 물건은 도감과 관련 장면에서만 보인다',async t=>{
    const {a,s,add,read,review} = await setup(t);
    const it = {id:'i',name:'은반지',meaning:'은으로 된 반지'};
    s.items.push(it);
    const x = {...code,kind:'item',key:'반지',item:it.name,line:'함께 돌아오겠다는 약속',proof:'둘에게 은반지는 함께 돌아오겠다는 약속이었다.'};
    add(x);
    assert.equal(read(it.name).length,0);
    add({...x,meaning:x.line});
    review('q9');
    assert.equal(read(it.name).length,0);
    review('q1');
    assert.equal(read(it.name).length,1);
    assert.equal(it.meaning,'은으로 된 반지');
    assert.match(a.itemPairLines(s,it),/약속/);
    it.disabled = true;
    assert.equal(read(it.name).length,0);
});
