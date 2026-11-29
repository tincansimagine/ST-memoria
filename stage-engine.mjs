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
function looksOocReply(text) {
  const t = leadIn(text).trim();
  if (!t) return false;
  if (OOC_START.test(t)) return true;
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
  const a = after.replace(/^[\s,.]+/, "").slice(0, 40), la = lowc(a);
  for (const p of people) for (const f of [p.name, ...p.forms]) {
    const lf = lowc(f);
    if (lf.length < 2) continue;
    if (la.startsWith(lf) && /^(?:이|가|은|는|도|의|께서|,|\s+(?:said|asked|says|asks|replied|whispered|shouted)\b)/.test(a.slice(f.length))) return p.name;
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
  for (const p of people) for (const f of [p.name, ...p.forms]) {
    const lf = lowc(f);
    if (lf.length < 2) continue;
    const subj = new RegExp(`(?:^|[^\\p{L}\\p{N}])${esc(lf)}(?:이|가|은|는|께서|와|과|랑|하고)(?![\\p{L}\\p{N}])|(?:^|[^\\p{L}\\p{N}])${esc(lf)}\\s+and\\s|(?:^|[^\\p{L}\\p{N}])${esc(lf)}\\s+${SAY_EN}\\b`, "iu");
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
function crowdedNarration(src, people, mine) {
  let narration = src;
  for (const d of [...dialogueSpans(src)].reverse()) narration = narration.slice(0, d.start) + " " + narration.slice(d.end);
  const ln = lowc(narration), own = new Set(mine.map(lowc));
  return people.some((p) => !own.has(lowc(p.name)) && [p.name, ...p.forms].some((f) => lowc(f).length >= 2 && ln.includes(lowc(f))));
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
  const crowded = people.some((p) => !mine.has(lowc(p.name)) && [p.name, ...p.forms].some((f) => lowc(f).length >= 2 && ln.includes(lowc(f))));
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
const KO_CASUAL_RE = /(?:잖아|거든|구나|냐고|다고|라고|지마|하자|할래|갈래|볼래|줄게|할게|볼게|갈게|겠어|었어|았어|였어|했어|됐어|있어|없어|와|봐|줘|가|자|마|돼|둬|놔|써|쳐|켜|타|나|서|내|어|아|야|냐|니|지|군|네|래|라|해)[.?!…~"'”」』\s]*$/;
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
    if (KO_CASUAL_RE.test(raw)) return "casual";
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
  looksOocReply,
  personNowLine,
  pickAddressLines,
  pickDeadlines,
  speakerOfSpan,
  storyDays,
  tallyAddress
};
