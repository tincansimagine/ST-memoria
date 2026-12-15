import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { runtime } from './runtime.mjs';

const from = '유진', to = '하린', proof = '하린이 말없이 사라지면 유진은 여전히 불안했다.';
const trace = { from, to, kind: 'trace', key: '부재', action: 'open', cues:['말없이 사라지'], line:'다시 혼자 남을까 걱정함', proof };
async function setup(t) {
    const a = await runtime({extra:['commitTurns','recordBondNotes','notesForScene','dropTies','noteDetails','tieReview','readPairReview','acceptPairReview']});
    t.after(() => rmSync(a.dir,{recursive:true, force:true}));
    a.context.chat.length = 0;
    Object.assign(a.getSettings(), {storyClock:false, summaryLanguage:'auto', tieNotes:true, characterTracking:true});
    return a;
}

test('실제 기록 경로에서 한 번의 응답으로 원문 근거와 방향을 보존하고 상황이 맞을 때만 싣는다', async t => {
    const a = await setup(t), s = a.getStore();
    a.context.chat.push({name:from,mes:proof});
    let calls = 0;
    a.llm = () => { calls++; return JSON.stringify({digest:'유진이 불안해했다.',bonds:[{from,to,stage:'친구'}],tieNotes:[trace]}); };
    await a.commitTurns([0]);
    assert.equal(calls,1);
    const both = new Set([from,to]);
    assert.equal(a.notesForScene(s,both,proof,3).length,0);
    a.llm = ({prompt}) => {
        calls++;
        assert.ok(JSON.stringify(prompt).includes(proof));
        return 'PLOT:\n- 유진은 하린과 함께 항구를 걷다가 남겨진 사람에 대해 이야기를 나눴다.\nPAIR: q1\nCLOSED: none';
    };
    await a.summarizeChunks(s, {flushAll:true,strict:true});
    assert.equal(calls,2);
    assert.doesNotMatch(s.chunkSummaries[0].text,/PAIR/);
    assert.equal(a.notesForScene(s,both,'데이트를 했다.',3).length,0);
    assert.equal(a.notesForScene(s,new Set([from]),proof,3).length,0);
    assert.equal(a.notesForScene(s,both,proof,3)[0].line,trace.line);
    assert.match(a.noteDetails(s.bonds[0],0),/잔향/);
    const packet = await a.buildPacketSections(proof,null);
    assert.ok(a.renderPacket(packet).includes(trace.line));
    assert.ok(!a.renderPacket(packet,{stateLimit:0}).includes(trace.line));
});

test('근거 없는 잔향은 제외하고 두 개까지 유지하며 완화·해소·되감기를 따른다', async t => {
    const a = await setup(t), s = a.getStore();
    s.bonds.push({from,to,log:[{turn:1}]});
    const add = (turn, row) => {
        a.recordBondNotes(s,[{...trace,...row}],[{turn:{turnIndex:turn}, text:row.text || row.proof || proof}]);
        a.acceptPairReview(s,a.readPairReview('PAIR: q1',a.tieReview(s,turn,turn)).decisions);
    };
    const read = () => a.notesForScene(s,new Set([from,to]),proof,3);
    add(1,{text:'근거 없음'});
    assert.equal(read().length,0);
    add(2,{});
    add(3,{key:'안심',line:'기다려 줄 거란 신뢰',proof:'말없이 사라지더라도 기다려 줄 거라 믿었다.'});
    add(4,{key:'긴장',line:'긴장한다'});
    assert.equal(read().length,2);
    add(15,{action:'ease',proof:'혼자 있어도 전보다 마음이 편했다.'});
    assert.equal(read().find(x=>x.key==='부재').soft,true);
    add(20,{action:'clear',proof:'이제는 사라져도 걱정되지 않았다.'});
    assert.equal(read().length,1);
    a.dropTies(s,20); a.dropTies(s,15);
    assert.equal(read().find(x=>x.key==='부재').soft,undefined);
    s.turns.push({turnIndex:21,rewind:true});
    assert.equal(read().length,0);
});

test('요약의 판정 누락·엉뚱한 번호는 보류하고 다음 요약 때 다시 확인한다', async t => {
    const a = await setup(t), s = a.getStore();
    s.bonds.push({from,to,log:[{turn:1}]});
    a.recordBondNotes(s,[trace],[{turn:{turnIndex:1},text:proof}]);
    const summary = 'PLOT:\n- 유진은 하린과 함께 항구를 걷다가 남겨진 사람에 대해 이야기를 나눴다.';
    const answers = [summary,summary+'\nPAIR: q1, q6',summary+'\nPAIR: q1'];
    let calls = 0;
    a.llm = () => answers[calls++];
    for (let i=1;i<=3;i++) {
        s.turns.push({turnIndex:i,mesId:i-1,summary:'유진이 하린과 항구를 걸었다.'});
        s.turnCounter=i;
        await a.summarizeChunks(s,{flushAll:true,strict:true});
        assert.equal(calls,i);
        assert.equal(s.summaryCursor,i);
        assert.doesNotMatch(s.chunkSummaries.at(-1).text,/PAIR/);
        assert.equal(a.notesForScene(s,new Set([from,to]),proof,3).length,i===3?1:0);
    }
});

test('두 글자 한글·가나·한자는 저장하고 이름·한 글자·짧은 영문은 버린다', async t => {
    const a = await setup(t), s = a.getStore();
    const b = {from,to,log:[{turn:1}]};
    s.bonds.push(b);
    for (const cues of [['연락','이별','재회'], ['ゆめ','ユメ','失联']]) {
        b.tieEvidence = [];
        a.recordBondNotes(s,[{...trace,cues:[from,to,'비','雨','go',null,...cues]}],[{turn:{turnIndex:1},text:proof}]);
        assert.deepEqual(b.tieEvidence[0].cues,cues);
        a.acceptPairReview(s,a.readPairReview('PAIR: q1',a.tieReview(s,1,1)).decisions);
        for (const cue of cues) assert.equal(a.notesForScene(s,new Set([from,to]),cue,3).length,1);
    }
});

test('연락 두절은 표현이 바뀌어도 찾고 안부와 평범한 데이트는 거른다', async t => {
    const a = await runtime({extra:['traceTouches']});
    t.after(() => rmSync(a.dir,{recursive:true,force:true}));
    const cues = ['연락 두절','잠적'];
    for (const text of ['연락 두절','갑자기 연락이 끊겼다','연락이 안 돼','또 잠적했다']) assert.ok(a.traceTouches(cues,text),text);
    for (const text of ['연락이 잘 된다','집에 도착하면 연락해','카페에서 함께 차를 마셨다','연락이 끊기지 않았다']) assert.ok(!a.traceTouches(cues,text),text);
    assert.equal(a.traceTouches(['연락 두절'],'연락이 끊겼다',false),false);
});
