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

test('참고 사본만 줄이고 직전 장·관련 단서·무게 있는 사건·미해결과 원본은 보존',async t=>{
    const {a,s}=await run(t,['previousSummariesForContext']);
    const text='WHEN: 밤\nPLOT:\n- 첫 장면\n- '+ '평범한 식사였다. '.repeat(70)+'\n- 나침반을 발견했다\n- ★ 사과했다\n- 시장을 걸었다\nSHIFTS: 변화\nOPEN: 행방';
    s.chunkSummaries=[1,4].map(fromTurn=>({fromTurn,toTurn:fromTurn+2,text}));
    const reduced=a.previousSummariesForContext(s,8,'나침반을 열어 다시 발견했다.');
    // 앞 요약은 평범한 줄을 접고, 직전 요약은 전문
    assert.equal(reduced.split('평범한').length,71);
    for(const word of ['나침반','★','행방','변화','첫 장면']) assert.equal(reduced.split(word).length,3);
    assert.equal(reduced.split('시장을').length,2);
    assert.match(reduced,/routine bullets omitted/);
    assert.equal(s.chunkSummaries[0].text,text);
    assert.equal(a.previousSummariesForContext(s,8,'회귀했다'),a.previousSummariesForContext(s,8));
});

test('첫 대사의 원문 대조와 사건 밀도에 따른 분량, 사용자 지시 보존',async t=>{
    const {a,s}=await run(t,['chapterPlan','mesHashOf']);
    const excerpt='그 문은 네가 직접 열어 줘.';
    const msg={mes:excerpt};
    a.context.chat.splice(0,Infinity,msg);
    s.turns[0].mesHash=a.mesHashOf(msg);
    s.memories=[memory('a',{mesId:0,excerpt,importance:.4})];
    const plan=()=>a.chapterPlan(s,1,8,'',a.getSettings().prompts.chunk);
    assert.ok(plan().proof.includes(excerpt));
    const small=plan();
    for(const x of s.turns)x.importance=.9;
    assert.ok(plan().cap>small.cap);
    assert.match(plan().prompt,/Up to 8 bullets/);
    assert.equal(a.chapterPlan(s,1,8,'','custom').prompt,'custom');
    msg.mes+='수정';
    assert.equal(plan().proof,'');
});

test('번역한 요약에서 근거가 빠지면 다시 확인하고 번호는 장부에서 제거',async t=>{
    const {a,s}=await run(t,['writeChapter','chapterInstructions']);
    s.turns[0].importance=.9;
    let count=0;
    a.llm=()=> 'PLOT:\n- She left the station carrying the last letter.'+(++count===1?'':' {src:1}');
    const result=await a.writeChapter(s,1,1,['[t1 ★] 서윤은 편지를 들고 역을 떠났다.'],'',a.chapterInstructions(a.getSettings()));
    assert.equal(count,2);
    assert.deepEqual(result.unverified,[]);
    assert.doesNotMatch(result.text,/src/);
});

test('현상실은 공개 원문만 담고 수정·숨김·별표를 구분한다', async t=>{
    const {a,s}=await run(t,['albumRows','mesHashOf']);
    const msg={mes:'가방을 건넸다.'};
    a.context.chat.splice(0,Infinity,msg);
    s.turns[0].mesHash=a.mesHashOf(msg);
    const m=memory('x',{mesId:0,summary:'건넴',excerpt:msg.mes});
    s.memories=[m,{...m,visibility:'secret'},{...m,disabled:true}];
    assert.equal(a.albumRows(s,{}).length,1);
    assert.equal(a.albumRows(s,{stars:true}).length,0);
    msg.mes+=' 바뀜';
    assert.equal(a.albumRows(s,{}).length,0);
});

test('시야에서 모르는 내용과 추측은 본문을 감춘다',async t=>{
    const {a,s}=await run(t,['albumRows']);
    s.memories=[memory('a',{summary:'비밀',owner:'린',unaware:['민'],guessers:['해']})];
    const [owner,...others]=a.albumRows(s,{view:'eyes'});
    assert.match(owner.line,/비밀/);
    assert.ok(others.length===1 && others.every(r=>!r.line.includes('비밀')));
});

test('부르는 말은 방향별로 같은 호칭을 한 번만 표시',async t=>{
    const {a,s}=await run(t,['albumRows']);
    s.bonds=[{from:'린',to:'민',log:['선배','선배','민아'].map(calls=>({calls}))}];
    assert.deepEqual(a.albumRows(s,{view:'calls'}).map(r=>r.line),['선배','선배  →  민아']);
});

test('물건의 이전 소지자와 지금 소지자 순서를 보존',async t=>{
    const {a,s}=await run(t,['albumRows']);
    s.items=[{name:'반지',holder:'민',valueTurn:3,hist:[{turn:1,holder:'린'}]}];
    assert.match(a.albumRows(s,{view:'things'})[0].back,/린.*민/s);
});

test('갈림길은 회귀 직전과 회귀 뒤를 다른 면에 담는다',async t=>{
    const {a,s}=await run(t,['albumRows']);
    Object.assign(s.turns[3],{rewind:true,summary:'되돌아왔다.'});
    const [r]=a.albumRows(s,{view:'paths'});
    assert.match(r.line,/되돌아/);
    assert.doesNotMatch(r.back,/되돌아/);
});

test('지윤이 있어도 지도는 단서로 남고 외자 이름은 조사까지 제외',async t=>{
    const {a,s}=await run(t,['recallNamePart']);
    assert.equal(a.recallNamePart('지도',['지윤']),false);
    assert.equal(a.recallNamePart('린도',['린']),true);
    s.characters=[{name:'지윤'},{name:'서윤'}];
    s.memories=['공항에서 지도를 누군가에게 선물했다.','공항에서 수첩을 건넸다.','식당에서 지도를 펼쳤다.'].map((summary,i)=>memory('x'+i,{summary,turnIndex:i+1,entities:['서윤']}));
    assert.ok((await a.retrieveMemories('공항에서 지도를 남에게 준 날로 회귀했다.',[])).trace.has('x0'));
});

test('오늘의 한 장은 같은 날 같은 공개 원문을 보여주며 원문 변경 시 제외',async t=>{
    const {a,s}=await run(t,['todayPhoto','mesHashOf']);
    a.context.chat.splice(0,Infinity,{mes:'눈이 왔다.'},{mes:'해가 떴다.'});
    s.memories=a.context.chat.map((m,i)=>{
        s.turns[i].mesHash=a.mesHashOf(m);
        return memory('m'+i,{turnIndex:i+1,mesId:i,excerpt:m.mes,summary:m.mes});
    });
    const shot=a.todayPhoto(s);
    assert.equal(shot,a.todayPhoto(s));
    a.context.chat[shot.mesId].mes='수정';
    assert.notEqual(shot,a.todayPhoto(s));
});

test('장문 끝에서 다시 묻는 사건은 앞 지문에만 반복된 소품보다 앞선다',async t=>{
    const {a,s}=await run(t,['buildPacketWithinBudget']);
    s.characters=['소희','지윤'].map(name=>({name}));
    s.turnCounter=1200;
    s.turns=Array.from({length:1200},(_,i)=>({turnIndex:i+1,mesId:i+1,summary:'일상'}));
    a.context.chat.splice(0,Infinity,...Array(1201).fill(null));
    const input='창문에 비가 내리고 있었다. 조용히 식어 가는 찻잔을 내려두었다. '.repeat(30)+'소희가 상점에서 지도를 망가진 채로 찾아낸 때 기억나?';
    a.context.chat.push({is_user:true,mes:input});
    s.memories=Array.from({length:50},(_,i)=>memory('x'+i,{turnIndex:i+1,mesId:i+1,importance:i===0?.4:.8,
        summary:['소희가 상점에서 지도를 고장 난 채로 발견했다.','소희가 작업실에서 찻잔을 고장 난 채로 발견했다.','소희가 세탁소에서 찻잔을 분실물로 신고했다.'][i]||'지윤은 정원에서 노래했다.',
        entities:[i<3?'소희':'지윤']}));
    const p=await a.buildPacketWithinBudget(input);
    assert.equal(p.diagnostics.rows.find(r=>r.included)?.id,'x0');
});

test('서로 다른 요약 셋에서도 참고량이 실제로 줄고 약속·남은 변화는 남는다',async t=>{
    const {a,s}=await run(t,['previousSummariesForContext']);
    const chapter=(n,extra)=>'WHEN: '+n+'일째\nPLOT:\n'+['아침에 '+n+'번째 골목을 지나 빵집에 들렀다.','점심엔 '+n+'층 창가에서 국수를 먹었다.','오후에 '+n+'번 버스를 타고 도서관에 갔다.','저녁에 '+n+'호실 앞에서 우산을 털었다.',extra].map(x=>'- '+x+' 그 뒤로 한참 동안 별일 없이 시간이 흘렀고, 하늘은 내내 흐렸으며 바람이 조금 불었고, 거리에는 사람이 드문드문 지나갔으며 가게들은 하나둘 불을 켰다.').join('\n')+'\nSHIFTS: '+n+'일째 변화\nOPEN: '+n+'일째 남은 일';
    s.chunkSummaries=[1,4,7].map((fromTurn,i)=>({fromTurn,toTurn:fromTurn+2,text:chapter(i+1,i===0?'창틀에 열쇠를 숨기기로 약속했다.':'라디오를 고쳤다.')}));
    const full=s.chunkSummaries.map(c=>c.text).join('').length;
    const reduced=a.previousSummariesForContext(s,10,'밤에 돌아와 차를 끓였다.');
    assert.ok(reduced.length < full*0.75, reduced.length+' / '+full);
    assert.match(reduced,/열쇠를 숨기기로 약속/);
    for(const n of [1,2,3]) assert.match(reduced,new RegExp(n+'일째 변화'));
    assert.equal(reduced.split('3번 버스').length,2);
    assert.match(reduced,/1번째 골목/);
    assert.doesNotMatch(reduced,/1번 버스/);
    s.chunkSummaries[0].edited=true;
    assert.match(a.previousSummariesForContext(s,10,'밤에 돌아와 차를 끓였다.'),/1번 버스/);
});

test('시점 뒤에 드문 행동이 이어진 기억은 주변 장면보다 먼저 장부에 실린다',async t=>{
    const {a,s}=await run(t,['buildPacketWithinBudget']);
    s.turnCounter=60;
    s.memories=Array.from({length:45},(_,i)=>memory('e'+i,{
        mesId:i,turnIndex:i+1,entities:['서윤'],cueRev:1,
        summary: ['서윤이 오래된 비리를 폭로하며 떠났다.', '서윤이 마당에서 우산을 펼쳤다.',
            '서윤이 출발 직전 숨긴 계약을 폭로하며 사표를 냈다.', '서윤이 퇴근 직전 전화를 걸었다.'][i] || '가게 문을 닫았다.'
    }));
    const q='직전 폭로하며 그때 무슨 일이 있었더라?';
    a.context.chat.splice(0,Infinity,...Array(61).fill(null),{is_user:true,mes:q});
    const packet=await a.buildPacketWithinBudget(q);
    const included=packet.diagnostics.rows.filter(r=>r.included);
    assert.equal(included[0]?.id,'e2');
    assert.equal(included[0]?.mode,'direct');
});

test('시점과 행동은 같은 문장에서 같은 순서로 한 사건에만 맞아야 한다',async t=>{
    const {a}=await run(t,['timedActionRecall']);
    const q='직후 귀환하며 그때 무슨 일이 있었지?';
    const match=(texts,question=q,df=1)=>a.timedActionRecall(question,[['귀환하며']],texts.map((summary,i)=>memory(i,{summary})),
        {n:50,wordDf:new Map([['귀환',df],['귀환하',df]])});
    const line='출항 직후 귀환하며 소식을 알렸다.';
    assert.equal(match([line])?.id,0);
    assert.equal(match([line,line]),null);
    assert.equal(match([line],q,30),null);
    assert.equal(match([line],'귀환하며 떠난 직후 그때 무슨 일이 있었지?'),null);
    assert.equal(match(['출항 직후였다. 귀환하며 소식을 알렸다.']),null);
    assert.equal(match(['출항 직전 귀환하며 소식을 알렸다.']),null);
    assert.equal(match(['귀환하며 출항 직후 소식을 알렸다.']),null);
});

test('시점과 행동이 맞아도 다른 인물·비공개·오해·지난 사실에는 적용하지 않는다',async t=>{
    const {a}=await run(t,['timedActionRecall']);
    const match=extra=>a.timedActionRecall('전날 도망쳤던 거 기억나?', [['도망쳤던']],
        [memory('x',{summary:'전날 도망쳤던 사람이다.',entities:['린'],...extra})],
        {n:50,wordDf:new Map([['도망',1],['도망치',1]])},new Set(['린']));
    assert.equal(match({})?.id,'x');
    for(const extra of [{entities:['민']},{visibility:'secret'},{misbelief:true},{retired:true}]) assert.equal(match(extra),null);
});

test('현상실의 별표 상태와 원문 바로가기는 키보드와 화면 낭독기로 구별한다',async t=>{
    const {a}=await run(t,['albumButton','albumJump']);
    const star=a.albumButton('star','별표 해제',true,true);
    assert.match(star,/aria-pressed="true"/);
    assert.match(star,/aria-label="별표 해제"/);
    assert.match(a.albumJump(0),/data-mes="0"/);
    assert.equal(a.albumJump(-1),'');
    assert.equal(a.albumJump(null),'');
});

test('시야는 그 사람을 직접 짚은 기록만 세고 상관없는 비밀은 세지 않는다',async t=>{
    const {a,s}=await run(t,['albumRows']);
    const note=(id,summary,extra)=>({id,summary,kind:'secret',visibility:'private',turnIndex:1,...extra});
    s.memories.push(note('a','미나가 반지를 숨겼다',{owner:'미나',unaware:['준']}),note('b','준의 형이 돌아왔다',{knowers:['준']}),
        note('c','서윤의 일기장',{owner:'서윤',guessers:['미나']}),note('d','다른 비밀',{owner:'하람'}),note('e','또 다른 비밀',{owner:'하람'}));
    const rows=a.albumRows(s,{view:'eyes'});
    const of=n=>rows.find(r=>r.head===n+'의 시야');
    assert.match(of('준').line,/^알고 있음 1　모름 1\n/);
    assert.equal(of('준').back,undefined);
    assert.match(of('미나').line,/^알고 있음 1　모름 0\n/);
    assert.doesNotMatch(rows.map(r=>r.line).join(''),/미확인/);
});

test('결혼·이사·부상 같은 무게 있는 사건은 이번 구간과 겹치지 않아도 참고문에 남는다',async t=>{
    const {a,s}=await run(t,['previousSummariesForContext']);
    const pad=' 그날은 바람이 조금 불었고 거리엔 사람이 드물었으며 가게들이 일찍 문을 닫았고, 골목 끝 가로등이 하나둘 켜지기 시작했다.';
    const text='WHEN: 밤\nPLOT:\n'+['시장에서 사과를 골랐다.','언니가 다음 달 결혼한다고 알렸다.','옆집이 이사를 갔다.','계단에서 넘어져 발목을 다쳤다.','강변을 오래 걸었다.','국수를 먹었다.'].map(x=>'- '+x+pad).join('\n')+'\nSHIFTS: 변화\nOPEN: 남은 일';
    s.chunkSummaries=[1,4].map(fromTurn=>({fromTurn,toTurn:fromTurn+2,text}));
    const reduced=a.previousSummariesForContext(s,8,'라디오를 켜고 차를 마셨다.');
    for(const word of ['결혼','이사','다쳤다']) assert.equal(reduced.split(word).length,3,word);
    assert.equal(reduced.split('사과를').length,3);
    for(const word of ['강변을','국수를']) assert.equal(reduced.split(word).length,2,word);
});

test('시야에서 무관한 비밀은 세지 않고 모르는 상대에게 내용을 노출하지 않는다',async t=>{
    const {a,s}=await run(t,['albumRows']);
    s.memories=[memory('a',{owner:'린',knowers:['린','윤'],summary:'기차표'}),
        memory('b',{owner:'민',unaware:['윤'],summary:'편지'}),
        memory('c',{owner:'민',guessers:['윤'],summary:'반지'})];
    const rows=a.albumRows(s,{view:'eyes'});
    assert.match(rows[0].line,/알고 있음 1　모름 0/);
    const yun=rows.find(r=>r.head==='윤의 시야');
    assert.match(yun.line,/알고 있음 1　모름 1/);
    assert.doesNotMatch(yun.line,/편지|반지|미확인|짐작/);
});
