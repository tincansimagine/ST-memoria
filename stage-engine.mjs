// Memoria — Copyright (c) 2026 tincansimagine. All rights reserved.
// 수정 · 재배포 · 재업로드 금지. 허락 범위는 LICENSE 참고.
/**
 * 장면 정리 — 이야기 밖 대화, 서로 부르는 말과 누가 한 말인지, 작중 기한, 장면 인물의 지금 모습.
 * 모두 순수 함수 (화면·저장소에 의존하지 않고 모델도 부르지 않는다).
 */
const OOC_START = /^(?:\(\(|[(\[（［【]\s*ooc\b|ooc\b)/i;
const leadIn = (text) => String(text ?? "").replace(/^(?:\s|<[^<>]{0,200}>)+/, "");
function isOocText(text) {
  return OOC_START.test(leadIn(text));
}
// 이야기 밖 메모로 시작한 답에서 그 메모 뒤에 남는 글 — "(OOC: 알겠습니다!)" 한 줄 뒤에 장면이 길게 이어지면 그 답은 이야기다
function oocTail(t) {
  const open = t[0], close = { "(": ")", "（": "）", "[": "]", "［": "］", "【": "】" }[open];
  if (close) {
    let depth = 0;
    for (let i = 0; i < t.length; i++) {
      if (t[i] === open) depth++;
      else if (t[i] === close && --depth === 0) return t.slice(i + 1).trim();
    }
    return "";
  }
  const cut = t.search(/\n\s*\n/);
  return cut < 0 ? "" : t.slice(cut).trim();
}
function looksOocReply(text) {
  const t = leadIn(text).trim();
  if (!t) return false;
  if (OOC_START.test(t)) return oocTail(t).length < 200;
  const m = t.match(/^([(（\[［])+/);
  if (!m) return false;
  const close = { "(": ")", "（": "）", "[": "]", "［": "］" };
  const want = close[m[0][0]];
  if (!t.endsWith(want)) return false;
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === m[0][0]) depth++;
    else if (c === want && --depth === 0 && i < t.length - 1 && t.slice(i + 1).replace(/[)）\]］\s]/g, "")) return false;
  }
  return true;
}
const NAME_TAIL = /^(?:아|야|이|씨|님|군|양|선배(?:님)?|언니|오빠|누나|형(?:님)?|선생님|쌤|ちゃん|さん|くん|様|さま|君)$/;
const NAME_HEAD = /^(?:miss|mr|mrs|ms|dr|lady|lord|sir|captain|master|professor|prof)\.?$/i;
const TITLE_WORDS = /* @__PURE__ */ new Set([
  "오빠",
  "언니",
  "형",
  "누나",
  "형님",
  "선배",
  "선배님",
  "후배",
  "아가씨",
  "도련님",
  "주인님",
  "선생님",
  "쌤",
  "사장님",
  "대표님",
  "팀장님",
  "부장님",
  "과장님",
  "실장님",
  "교수님",
  "아저씨",
  "아줌마",
  "이모",
  "삼촌",
  "자기",
  "자기야",
  "여보",
  "당신",
  "아빠",
  "엄마",
  "아버지",
  "어머니",
  "할머니",
  "할아버지",
  "공주님",
  "왕자님",
  "전하",
  "폐하",
  "마마",
  "아씨",
  "나리",
  "대감",
  "꼬맹이",
  "아기",
  "애기",
  "귀염둥이",
  "바보",
  "멍청아",
  "꼬마",
  "손님",
  "보스",
  "마스터",
  "주군",
  "각하",
  "도령",
  "sir",
  "ma'am",
  "madam",
  "boss",
  "master",
  "captain",
  "darling",
  "honey",
  "sweetheart",
  "babe",
  "baby",
  "dear",
  "kid",
  "love",
  "princess",
  "my lord",
  "my lady",
  "your highness",
  "your majesty",
  "お兄ちゃん",
  "お姉ちゃん",
  "先輩",
  "先生",
  "ご主人様",
  "お嬢様"
]);
const lowc = (s) => String(s ?? "").toLowerCase().trim();
function dialogueSpans(text) {
  const src = String(text ?? ""), out = [];
  for (const re of [/"([^"\n]{1,400})"/g, /“([^”\n]{1,400})”/g, /「([^」\n]{1,400})」/g, /『([^』\n]{1,400})』/g]) for (const m of src.matchAll(re)) out.push({ bit: m[1], start: m.index, end: m.index + m[0].length });
  return out.sort((a, b) => a.start - b.start);
}
function dialogueBits(text) {
  return dialogueSpans(text).map((d) => d.bit);
}
function speakerAfter(after, people) {
  // 대사 뒤 같은 문단만 본다 — 다음 문단 첫머리의 이름("루광은 입술을 깨물었다")은 대개 들은 사람의 반응이다
  const a = after.replace(/^[ \t,.]+/, "").split(/\n/)[0].slice(0, 40), la = lowc(a);
  for (const p of people) for (const f of [p.name, ...p.forms]) {
    const lf = lowc(f);
    if (lf.length < 2) continue;
    if (la.startsWith(lf) && /^(?:이|가|은|는|도|께서|,|\s+(?:said|asked|says|asks|replied|whispered|shouted)\b)/.test(a.slice(f.length))) return p.name;
    if (new RegExp(`^(?:said|asked|says|asks|replied|whispered|shouted)\\s+${lf.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(a)) return p.name;
  }
  return "";
}
const SAY_EN = "(?:said|asked|says|asks|replied|whispered|shouted|murmured|muttered|answered|called|snapped|sighed|laughed)";
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function speakerTag(before, people) {
  const line = before.slice(before.lastIndexOf("\n") + 1).replace(/[*_`]/g, "").trim(), m = line.match(/^(.{1,30}?)\s*[:：|｜]$/u);
  if (!m) return "";
  const tag = lowc(m[1]);
  for (const p of people) if ([p.name, ...p.forms].some((f) => lowc(f).length >= 2 && lowc(f) === tag)) return p.name;
  return "";
}
function speakerBefore(before, people) {
  const para = before.slice(before.lastIndexOf("\n") + 1), cut = Math.max(para.lastIndexOf(". ", para.length - 3), para.lastIndexOf("? "), para.lastIndexOf("! "), para.lastIndexOf("” "), para.lastIndexOf('" '));
  const sent = para.slice(cut + 1).slice(-90), ls = lowc(sent);
  if (!sent.trim() || !/[,:.…]\s*$|(?:다|요|며|고|서)\s*$/u.test(sent.trimEnd())) return "";
  const found = [];
  // "나는 민수와 눈을 마주쳤다" — 임자말이 "나"인 문장에서 "민수와"는 함께한 상대다
  const firstPerson = /(?:^|[^\p{L}\p{N}])(?:나|내|저|제)(?:는|가|도)(?![\p{L}\p{N}])/u.test(ls);
  for (const p of people) for (const f of [p.name, ...p.forms]) {
    const lf = lowc(f);
    if (lf.length < 2) continue;
    const subj = new RegExp(`(?:^|[^\\p{L}\\p{N}])${esc(lf)}(?:이|가|은|는|께서${firstPerson ? "" : "|와|과|랑|하고"})(?![\\p{L}\\p{N}])|(?:^|[^\\p{L}\\p{N}])${esc(lf)}\\s+and\\s|(?:^|[^\\p{L}\\p{N}])${esc(lf)}\\s+${SAY_EN}\\b`, "iu");
    if (subj.test(ls)) {
      if (!found.includes(p.name)) found.push(p.name);
      break;
    }
  }
  return found.length === 1 ? found[0] : "";
}
function speakerOfSpan(src, span, people, author = "", crowded = false) {
  const tag = speakerTag(src.slice(0, span.start), people);
  if (tag) return tag;
  const after = speakerAfter(src.slice(span.end), people), called = after ? calledIn(src.slice(span.start + 1, span.end - 1), people) : "";
  if (after && lowc(after) !== lowc(called)) return after;
  const before = speakerBefore(src.slice(0, span.start), people);
  if (before && !(after && lowc(before) === lowc(called))) return before;
  return crowded || after ? "" : author;
}
// 로마자 이름은 낱말로 설 때만 — "Al · Ed · An"이 "also · walked · another" 안에서 걸리면 모든 지문이 여럿이 나오는 장면이 된다
const nameShows = (ln, lf) => lf.length >= 2 && (/^[a-z][a-z' -]*$/.test(lf) ? new RegExp(`(?:^|[^a-z])${esc(lf)}(?![a-z])`).test(ln) : ln.includes(lf));
function crowdedNarration(src, people, mine) {
  let narration = src;
  for (const d of [...dialogueSpans(src)].reverse()) narration = narration.slice(0, d.start) + " " + narration.slice(d.end);
  const ln = lowc(narration), own = new Set(mine.map(lowc));
  return people.some((p) => !own.has(lowc(p.name)) && [p.name, ...p.forms].some((f) => nameShows(ln, lowc(f))));
}
function calledIn(bit, people, speaker = "", partner = "") {
  for (const re of [HEAD_RE, TAIL_RE]) {
    const m = bit.match(re);
    if (!m) continue;
    const to = resolveTerm(m[1].replace(/[\s,.!?…~]+$/u, "").trim(), people, partner);
    if (to && lowc(to) !== lowc(speaker)) return to;
  }
  return "";
}
function attributeQuote(text, quote, { author = "", people, partner = "" }) {
  const src = String(text ?? ""), squash = (s) => s.replace(/\s+/g, " ").trim(), q = squash(String(quote ?? "")).replace(/^["“”「」『』']+|["“”「」『』']+$/g, "");
  if (!q || !src) return { by: "", to: "", found: false };
  const span = dialogueSpans(src).find((d) => {
    const b = squash(d.bit);
    return b.includes(q) || q.length >= 8 && q.includes(b) && b.length >= q.length * 0.6;
  });
  if (!span) return { by: "", to: "", found: false };
  const crowded = crowdedNarration(src, people, [author, partner]), by = speakerOfSpan(src, span, people, author, crowded);
  const to = by ? calledIn(span.bit, people, by, lowc(by) === lowc(author) ? partner : "") || (lowc(by) === lowc(author) && partner && !crowded ? partner : "") : "";
  return { by, to, found: true };
}
/**
 * 한 글 안의 대사마다 누가 누구에게 어떤 말씨로 했는지 (모델 호출 없음). 말한 사람이나 들은 사람을 가릴 수 없는 대사, 말씨가 드러나지 않는 대사는 뺀다.
 * 들은 사람은 대사 안의 부름말로, 부름말이 없으면 글쓴이가 상대 한 사람에게 한 말일 때만(다른 사람이 서술에 없을 때) 그 상대로 본다.
 * 반환: [{ by, to, reg: "polite" | "casual" }]
 */
function speechRegistersIn(text, { author = "", people, partner = "" }) {
  const src = String(text ?? ""), out = [];
  if (!src) return out;
  const crowded = crowdedNarration(src, people, [author, partner]);
  for (const span of dialogueSpans(src)) {
    const reg = lineSpeechRegister(span.bit);
    if (reg === "neutral") continue;
    const by = speakerOfSpan(src, span, people, author, crowded);
    if (!by) continue;
    // 다른 사람이 함께 있는 장면에서는 이름으로 부른 말만 센다 — "선배님" 같은 호칭만으로는 누구를 불렀는지 알 수 없다
    const solo = !crowded && lowc(by) === lowc(author) ? partner : "";
    const to = calledIn(span.bit, people, by, solo) || solo;
    if (to && lowc(to) !== lowc(by)) out.push({ by, to, reg });
  }
  return out;
}
const WORD = '[^\\s,.!?…~"“”「」『』]';
const HEAD_RE = new RegExp(`^\\s*(${WORD}{1,12}(?:\\s${WORD}{1,10})?)\\s*[,!…~]`, "u");
const TAIL_RE = new RegExp(`[,…]\\s*(${WORD}{1,12}(?:\\s${WORD}{1,10})?)\\s*[.!?~…]*\\s*$`, "u");
function resolveTerm(term, people, partner) {
  const t = term.trim(), lt = lowc(t);
  if (!t) return "";
  for (const p of people) {
    for (const f of [p.name, ...p.forms]) {
      const lf = lowc(f);
      if (lf.length < 2) continue;
      if (lt === lf) return p.name;
      if (lt.startsWith(lf) && NAME_TAIL.test(lt.slice(lf.length).trim())) return p.name;
      if (lt.endsWith(lf) && NAME_HEAD.test(lt.slice(0, lt.length - lf.length).trim())) return p.name;
    }
  }
  return partner && TITLE_WORDS.has(lt) ? partner : "";
}
function addressTermsIn(text, { speaker, people, partner = "" }) {
  if (!speaker) return [];
  const src = String(text ?? ""), spans = dialogueSpans(src), out = [], seen = /* @__PURE__ */ new Set();
  let narration = src;
  for (const d of [...spans].reverse()) narration = narration.slice(0, d.start) + " " + narration.slice(d.end);
  const ln = lowc(narration), mine = /* @__PURE__ */ new Set([lowc(speaker), lowc(partner)]);
  const crowded = people.some((p) => !mine.has(lowc(p.name)) && [p.name, ...p.forms].some((f) => nameShows(ln, lowc(f))));
  for (const d of spans) {
    const who = speakerOfSpan(src, d, people, speaker, crowded);
    if (!who) continue;
    const pal = lowc(who) === lowc(speaker) ? partner : "", me = lowc(who);
    for (const re of [HEAD_RE, TAIL_RE]) {
      const m = d.bit.match(re);
      if (!m) continue;
      const term = m[1].replace(/[\s,.!?…~]+$/u, "").trim();
      if ([...term].length < 1 || term.length > 24) continue;
      const to = resolveTerm(term, people, pal);
      if (!to || lowc(to) === me) continue;
      const k = `${me}|${lowc(to)}|${lowc(term)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ from: who, to, term });
    }
  }
  return out;
}
function tallyAddress(perMessage) {
  const rows = /* @__PURE__ */ new Map();
  for (const { at, hits } of perMessage) {
    for (const h of hits) {
      const k = `${lowc(h.from)}|${lowc(h.to)}|${lowc(h.term)}`, r = rows.get(k);
      if (r) {
        r.count++;
        r.last = Math.max(r.last, at);
      } else rows.set(k, { ...h, count: 1, last: at });
    }
  }
  return [...rows.values()];
}
function pickAddressLines(rows, present, { minCount = 2, perPair = 2, max = 6, known = () => "" } = {}) {
  const pairs = /* @__PURE__ */ new Map();
  for (const r of rows) {
    if (r.count < minCount || !present.has(lowc(r.from)) || !present.has(lowc(r.to))) continue;
    const have = lowc(known(r.from, r.to));
    if (have && have.includes(lowc(r.term))) continue;
    const k = `${lowc(r.from)}|${lowc(r.to)}`, p = pairs.get(k) || { from: r.from, to: r.to, rows: [], last: 0 };
    p.rows.push(r);
    p.last = Math.max(p.last, r.last);
    pairs.set(k, p);
  }
  return [...pairs.values()].sort((a, b) => b.last - a.last || a.from.localeCompare(b.from)).slice(0, max).map((p) => ({ from: p.from, to: p.to, terms: p.rows.sort((a, b) => b.last - a.last || b.count - a.count).slice(0, perPair).map((r) => r.term) })).sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}
function dueLabel(remaining) {
  if (!Number.isFinite(remaining)) return "";
  if (remaining > 0.75) return `D-${Math.max(1, Math.round(remaining))}`;
  if (remaining >= 1 / 24) return `D-day (in ~${Math.max(1, Math.round(remaining * 24))}h)`;
  if (remaining >= -0.5) return "D-day (due now)";
  const n = Math.max(1, Math.round(-remaining));
  return `${n} day${n === 1 ? "" : "s"} overdue`;
}
function storyDays(daysPerTurn) {
  const out = [];
  let acc = 0;
  for (const d of daysPerTurn) {
    acc += Number(d) || 0;
    out.push(acc);
  }
  return out;
}
function pickDeadlines(rows, { dayAt, turnNow, touched, staleTurns = 50, max = 5 }) {
  const now = dayAt.length ? dayAt[dayAt.length - 1] : 0, out = [];
  for (const row of rows) {
    const d = row.due;
    if (!d || !(Number(d.in) > 0) || !Number.isInteger(d.turn)) continue;
    const start = d.turn >= 0 && d.turn < dayAt.length ? dayAt[d.turn] : d.turn < 0 ? 0 : now;
    const remaining = start + Number(d.in) - now;
    if (remaining < -0.5 && turnNow - 1 - touched(row) > staleTurns) continue;
    out.push({ row, remaining, label: dueLabel(remaining) });
  }
  return out.sort((a, b) => Math.abs(a.remaining) - Math.abs(b.remaining)).slice(0, max);
}
const LOOK_SLOTS = [["location", "at"], ["whereabouts", "gone to"], ["activity", "doing"], ["outfit", "wearing"], ["injury", "injured"], ["condition", "condition"], ["holding", "holding"], ["mood", "mood"], ["goal", "wants"]];
const LOOK_ORDER = new Map(LOOK_SLOTS.map(([k], i) => [k, i]));
const LOOK_WORD = new Map(LOOK_SLOTS);
function personNowLine(name, slots) {
  const bits = [...slots].sort((a, b) => (LOOK_ORDER.get(a.slot) ?? 99) - (LOOK_ORDER.get(b.slot) ?? 99) || a.slot.localeCompare(b.slot)).map((s) => `${LOOK_WORD.get(s.slot) || s.slot.replace(/_/g, " ")} ${s.value}${s.note ? ` ${s.note}` : ""}`);
  return bits.length ? `- ${name}: ${bits.join(" · ")}` : "";
}
const KO_POLITE_RE = /(?:습니다|습니까|세요|셔요|시죠|네요|군요|거든요|잖아요|이에요|예요|죠|요)[.?!…~"'”」』\s]*$/;
const KO_BNIDA_RE = /([가-힣])(?:니다|니까)[.?!…~"'”」』\s]*$/;
const KO_TAIL_RE = /[.?!…~"'”」』\s,，、·\-—]+$/;
const KO_CASUAL_LONG_RE = /(?:잖아|거든|구나|냐고|다고|라고|지마|그래|이래|저래|뭐래|하래|아니|니까|는데|는다|하다|고파|아파|슬퍼|바빠|나빠|기뻐|예뻐)$/;
// 붙어 있든 떨어져 있든 말끝으로만 쓰이는 글자
const KO_CASUAL_ANY_RE = /[봐줘돼둬놔써쳐켜냐워려겨져혀]$/;
// 혼자 떨어져 있을 때만 말끝으로 치는 글자 (어디 가 · 빨리 와 · 하지 마)
const KO_CASUAL_ALONE_RE = /^[가와자마타서해야]$/;
// 말끝처럼 보이지만 이름씨인 낱말
const KO_NOUN_TAIL_RE = /(?:이해|오해|방해|피해|손해|공해|항해|[동서남]해|올해|새해|상해|살해|화해|침해|분해|견해|양해|나라가|[언단영국용]어가|^아가|^기자|^이자|[관대]리자|참가자|[감창계]시자|배우자|통치자|지지자|빨래|달래|몰래|비서|도서|순서|문서|용서|[경소]찰서|소방서|질서|정서|독서|부서|증서|각서|유서|엽서|낙서|육아|동아|영아|분야|광야|심야|철야|평야|재야|^아야|어머니|언니|할머니|아주머니|주머니|비키니|^거지|메시지|소시지|마사지|우리네|샤워|타워|파워|염려|배려|고려|격려|우려|화려|수려|왕겨|군데|판다)$/;
const KO_VERB_WA_RE = /(?:어|아|라|러|려|나|도|내|져|겨)와$/;
const KO_VERB_GA_RE = /(?:[어아려져라러]|^나|떠나|지나|건너|다가|도망|물러|꺼져)가$/;
const KO_VERB_JA_RE = /(?:하|가|보|먹|놀|말|자|있|죽|오|되|두|주|쉬|치|살|우|시|나|내|리|지|기|히|키|이|르|걷|앉|찾|믿|잊|잡|웃|받|닫|묻|듣)자$/;
const KO_VERB_TA_RE = /(?:올라|갈아|잡아|집어)타$/;
const KO_VERB_NA_RE = /(?:일어|나타|떠|끝|생각|화|신|겁|짜증|열|티|만|피어|살아|깨어|태어|벗어|달아|물러|빛|혼|큰일|소리|맛|냄새)나$/;
const KO_VERB_NAE_RE = /(?:끝|보|해|꺼|혼|힘|화|짜증|지|빼|쫓아|이겨|알아|찾아|밀어|잘라|드러|겁|소리|견뎌|참아|버텨|티)내$/;
const KO_VERB_EO_RE = /(?:[먹죽막식익녹작적속썩묵박찍안신남감참숨넘심담삼품쉬뛰되쥐뀌귀튀휘띄보쏘꼬])[어아]$/;
const KO_VERB_JI_RE = /(?:^하|^되|뭐|누구|아니|그러|이러|저러|모르|^거|[가-힣](?:하|되|이|가|오|보|주|두|리|시|기|치|우|르|내|러|려|워|[먹죽막남참]))지$|^[먹죽막남참]지$/;
const KO_VERB_GUN_RE = /(?:는|렇|이|로|하|좋|같|없|많|싫|쁘|프|크|르)군$/;
const KO_VERB_NE_RE = /(?:하|되|이|가|오|보|주|크|쁘|프|르|리|시|기|치|우|아니)네$/;
const KO_VERB_RA_RE = /(?:해라|마라|일어나라|떠나라|봐라|줘라|와라|가라|[가-힣][어아]라|워라|려라|져라|쳐라|켜라|거라|더라|이라|몰라|골라|달라|빨라|잘라|올라|갈라|말라|놀라|하라|너라|서라|자라|두라|으라)$/;
const koFinal = (ch) => (ch && ch >= "가" && ch <= "힣" ? (ch.charCodeAt(0) - 0xAC00) % 28 : -1);
// 받침 뒤에 붙으면 거의 풀이씨인 받침 (ㄲ ㄵ ㄶ ㄷ ㄺ ㄻ ㄼ ㅀ ㅂ ㅄ ㅅ ㅆ ㅈ ㅊ ㅌ ㅍ ㅎ)
const KO_VERB_FINALS = new Set([2, 5, 6, 7, 9, 10, 11, 15, 17, 18, 19, 20, 22, 23, 25, 26, 27]);

/** 한국어 한 줄이 반말로 끝나는지 — 마지막 어절만 본다. 이름 · 호칭 · 이름씨로 끝난 줄은 반말로 치지 않는다 */
function endsCasualKo(raw) {
  const line = raw.replace(KO_TAIL_RE, "");
  const word = line.split(/[\s,，、]+/).pop() || "";
  if (!word || !/[가-힣]$/.test(word)) return false;
  const last = word.at(-1);
  if (word.length === 1) return KO_CASUAL_ALONE_RE.test(word) || /^[봐줘돼둬놔써쳐켜]$/.test(word);
  if (KO_NOUN_TAIL_RE.test(word)) return false;
  if (KO_CASUAL_LONG_RE.test(word) || KO_CASUAL_ANY_RE.test(word)) return true;
  const fin = koFinal(word.at(-2));
  // 했어 · 있지 · 없네 · 갔냐 · 먹었니 · 그랬군 · 했나
  if ((fin === 20 || fin === 18) && "어지네니군나".includes(last)) return true;
  // 할게 · 갈래 · 할까 · 할걸
  if (fin === 8 && "게래까걸".includes(last)) return true;
  // 간다 · 온다 · 뭔데 · 놀랍다
  if ((fin === 4 && "다데".includes(last)) || (fin === 17 && last === "다")) return true;
  switch (last) {
    case "해": case "야": return true;
    // "먹어서 · 해서 · 그래서"는 말끝을 흐린 반말이지만, "어디서 · 집에서"는 자리를 가리키는 토씨다
    case "서": return /(?:[어아여해래워와져쳐려]서|라서)$/.test(word) && !/에서$/.test(word);
    case "와": return KO_VERB_WA_RE.test(word);
    case "가": return KO_VERB_GA_RE.test(word);
    case "자": return KO_VERB_JA_RE.test(word);
    case "타": return KO_VERB_TA_RE.test(word);
    case "나": return KO_VERB_NA_RE.test(word);
    case "내": return KO_VERB_NAE_RE.test(word);
    case "어": return KO_VERB_FINALS.has(fin) || fin === 8 || KO_VERB_EO_RE.test(word);
    case "아": return fin > 0 || KO_VERB_EO_RE.test(word);
    case "지": return (KO_VERB_FINALS.has(fin) && fin !== 17) || fin === 8 || KO_VERB_JI_RE.test(word);
    case "군": return KO_VERB_GUN_RE.test(word);
    case "네": return KO_VERB_FINALS.has(fin) || KO_VERB_NE_RE.test(word);
    case "니": return /[?？]/.test(raw.slice(line.length));
    case "라": return KO_VERB_RA_RE.test(word);
    default: return false;
  }
}
const JA_POLITE_RE = /(?:ございます|でしょうか|ませんか|ました|ません|ください|ですよ|ですね|です|ます)[。？！…~"'”」』\s]*$/;
const JA_CASUAL_RE = /(?:だぜ|だよ|だね|だろ|だろう|じゃん|かよ|なの|ってば|だな|だぞ|するぞ|行くぞ|だよな|じゃねえ|ないぞ)[。？！…~"'”」』\s]*$/;
const STATUS_NOISE_RE = /(?:HP\s*\d|MP\s*\d|Lv\.?\s*\d|호감도\s*\d|\d+\s*\/\s*\d+|```|\|.*\|)/i;

/**
 * 대사 한 줄의 말씨(존댓말 / 반말 / 중립)를 규칙 기반으로 판정한다 (API 0회).
 * 상태창 · 능력치 · 코드블록 줄은 무시한다.
 */
function lineSpeechRegister(text) {
  const raw = String(text ?? "").trim().replace(/^["“「『']+|["”」』']+$/g, "").trim();
  if (raw.length < 2 || STATUS_NOISE_RE.test(raw)) return "neutral";
  if (/[가-힣]/.test(raw)) {
    if (KO_POLITE_RE.test(raw)) return "polite";
    const bn = raw.match(KO_BNIDA_RE);
    if (bn && (bn[1].charCodeAt(0) - 0xAC00) % 28 === 17) return "polite"; // -ㅂ니다 / -ㅂ니까 (합니다·입니다·됩니다·계십니다 등)
    if (endsCasualKo(raw)) return "casual";
    return "neutral";
  }
  if (/[\u3041-\u3096\u30A1-\u30FC]/.test(raw)) {
    if (JA_POLITE_RE.test(raw)) return "polite";
    if (JA_CASUAL_RE.test(raw)) return "casual";
    return "neutral";
  }
  if (/\p{Script=Han}/u.test(raw)) {
    if (raw.includes("您") && !raw.includes("你")) return "polite";
    if (raw.includes("你") && !raw.includes("您")) return "casual";
  }
  return "neutral";
}

/**
 * 인물의 시간순 대사 기록(`lines: [{ text, turn }]`)에서 현재 말씨와 존댓말↔반말 전환 지점을 감지한다 (API 0회).
 * 기계적인 말끝 나열 없이, 실제로 말이 바뀐 순간(예: 존댓말 → 반말)만 깔끔하게 잡아낸다.
 */
function detectSpeechShift(lines) {
  const tagged = (lines || [])
    .map((l) => ({ turn: Number(l?.turn) || 0, reg: lineSpeechRegister(l?.text) }))
    .filter((x) => x.reg !== "neutral")
    .sort((a, b) => a.turn - b.turn);
  if (tagged.length < 2) return null;
  const polite = tagged.filter((x) => x.reg === "polite").length;
  const casual = tagged.filter((x) => x.reg === "casual").length;
  // 전환점 탐지: 앞쪽 최소 2줄이 한쪽 말씨이고, 뒤쪽 최근 최소 2줄이 반대 말씨로 확 바뀌었을 때
  if (tagged.length >= 4 && polite >= 2 && casual >= 2) {
    for (let split = 2; split <= tagged.length - 2; split++) {
      const head = tagged.slice(0, split);
      const tail = tagged.slice(split);
      const headPol = head.filter((x) => x.reg === "polite").length / head.length;
      const tailPol = tail.filter((x) => x.reg === "polite").length / tail.length;
      if (headPol >= 0.75 && tailPol <= 0.25) {
        return { current: "casual", shiftedFrom: "polite", shiftTurn: tail[0].turn, total: tagged.length };
      }
      if (headPol <= 0.25 && tailPol >= 0.75) {
        return { current: "polite", shiftedFrom: "casual", shiftTurn: tail[0].turn, total: tagged.length };
      }
    }
  }
  const ratio = polite / tagged.length;
  if (tagged.length >= 3 && ratio >= 0.8) return { current: "polite", shiftedFrom: "", shiftTurn: 0, total: tagged.length };
  if (tagged.length >= 3 && ratio <= 0.2) return { current: "casual", shiftedFrom: "", shiftTurn: 0, total: tagged.length };
  return null;
}

export {
  addressTermsIn,
  attributeQuote,
  calledIn,
  crowdedNarration,
  detectSpeechShift,
  dialogueBits,
  dialogueSpans,
  dueLabel,
  isOocText,
  lineSpeechRegister,
  speechRegistersIn,
  looksOocReply,
  personNowLine,
  pickAddressLines,
  pickDeadlines,
  speakerOfSpan,
  storyDays,
  tallyAddress
};
