// Memoria — Copyright (c) 2026 tincansimagine. All rights reserved.
// 수정 · 재배포 · 재업로드 금지. 허락 범위는 LICENSE 참고.
/**
 * Memoria 보조 엔진 — 화면·실리태번에 의존하지 않는 순수 함수.
 *
 * - 대기 상한: 응답 생성을 붙잡는 작업에 시간 제한을 건다
 * - 묵은 말투·삼갈 표현: 장부에서 금지 표현을 걷어내고, 반복되는 표현을 찾는다
 * - 설정 세트: 봇·채팅마다 다른 설정을 이름 붙여 저장하고 갈아 끼운다
 * - 고정 장부: 장부의 안정 구간을 얼려 두고 달라진 줄만 따로 싣는다 (프롬프트 캐시)
 * - 사서 일지: 저절로 일어난 일을 알림 대신 기록으로 남긴다
 */

/* ------------------------------------------------------------
 * 대기 상한
 * ------------------------------------------------------------ */

/**
 * 약속이 `ms` 안에 끝나지 않으면 `fallback`으로 넘어간다. 원래 약속은 뒤에서 마저 끝난다
 * (결과가 캐시에 남아 다음 턴에 쓰인다). `ms`가 0 이하·무한이면 제한 없이 기다린다.
 * 반환: { value, timedOut }
 */
export function withDeadline(promise, ms, fallback = null) {
    const guarded = Promise.resolve(promise).then(value => ({ value, timedOut: false }));
    if (!Number.isFinite(ms)) return guarded;
    if (ms <= 0) {
        guarded.catch(() => {});
        return Promise.resolve({ value: fallback, timedOut: true });
    }
    let timer;
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve({ value: fallback, timedOut: true }), ms); });
    return Promise.race([guarded, timeout]).finally(() => { clearTimeout(timer); guarded.catch(() => {}); });
}

/* ------------------------------------------------------------
 * 묵은 말투 · 삼갈 표현
 * ------------------------------------------------------------ */

/** 줄바꿈·쉼표로 나눈 금지 표현 목록. 한 글자짜리는 받지 않는다 (글 전체가 구멍 난다). */
export function parsePhraseList(raw) {
    const seen = new Set();
    const out = [];
    for (const piece of String(raw ?? '').split(/[\n,，、]+/)) {
        const phrase = piece.replace(/\s+/g, ' ').trim();
        const key = phrase.toLowerCase();
        if ([...phrase].length < 2 || seen.has(key)) continue;
        seen.add(key);
        out.push(phrase);
    }
    return out.sort((a, b) => b.length - a.length); // 긴 표현부터 — 짧은 것이 긴 것을 반토막 내지 않게
}

function escapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const phraseRegexCache = new Map();
function phraseRegex(phrases) {
    const key = phrases.join('\u0001');
    if (!phraseRegexCache.has(key)) {
        if (phraseRegexCache.size > 8) phraseRegexCache.clear();
        // 표현 안의 공백은 어떤 공백(줄바꿈 포함)과도 맞는다
        const body = phrases.map(p => escapeRegex(p).replace(/ /g, '\\s+')).join('|');
        phraseRegexCache.set(key, body ? new RegExp(body, 'giu') : null);
    }
    return phraseRegexCache.get(key);
}

export function hasPhrase(text, phrases) {
    const rx = phrases?.length ? phraseRegex(phrases) : null;
    if (!rx) return false;
    rx.lastIndex = 0;
    return rx.test(String(text ?? ''));
}

/** 금지 표현을 걷어내고 그 자리에 남은 군더더기(겹친 공백, 문장부호 앞 공백)를 정리한다 */
export function stripPhrases(text, phrases) {
    const src = String(text ?? '');
    const rx = phrases?.length ? phraseRegex(phrases) : null;
    if (!rx || !src) return src;
    rx.lastIndex = 0;
    if (!rx.test(src)) return src;
    rx.lastIndex = 0;
    return src
        // 줄 맨 앞에서 걷어냈으면 뒤따르는 공백도 함께 (들여쓰기는 건드리지 않는다)
        .replace(rx, (m, ...rest) => {
            const off = rest[rest.length - 2];
            const all = rest[rest.length - 1];
            return off === 0 || all[off - 1] === '\n' ? '\u0000' : '';
        })
        .replace(/\u0000[ \t]*/g, '')
        .replace(/(\S)[ \t]{2,}/g, '$1 ')
        .replace(/[ \t]+([,.!?…。、，！？])/g, '$1')
        .replace(/([(\[“‘「『])[ \t]+/g, '$1');
}

// 겹쳐 붙는 조사("에는 · 에도 · 로는 · 와는")는 한 덩이로 뗀다 — 한 글자씩 떼면 낱말 끝 글자를 지키려는 규칙에 걸려 "현관에는"이 "현관에"로 남는다
const KO_PARTICLES = ['에서는', '에서도', '에서만', '에게는', '에게도', '한테는', '한테도', '으로는', '으로도', '까지는', '까지도', '부터는', '에는', '에도', '에만', '로는', '로도', '와는', '과는', '와도', '과도', '께는', '께도', '에게서', '으로부터', '에서부터', '이라고', '만큼', '마저', '조차', '밖에', '끼리', '으로서', '으로써', '로서', '로써', '에서', '에게', '한테', '으로', '까지', '부터', '처럼', '보다', '께서', '라고', '은', '는', '이', '가', '을', '를', '의', '에', '도', '만', '와', '과', '로'];

/**
 * 끝에 붙은 조사를 뗀 꼴. "입꼬리가"와 "입꼬리를"을 같은 표현으로 세려는 것으로, 묶는 열쇠로만 쓴다 (화면에는 실제로 쓰인 꼴을 보여 준다).
 */
export function phraseStem(word) {
    const w = String(word || '').toLowerCase();
    if (!/[가-힣]$/.test(w)) return w.replace(/[’']s$/, '');
    for (const p of KO_PARTICLES) if ([...w].length - p.length >= 2 && w.endsWith(p)) return w.slice(0, -p.length);
    return w;
}

/**
 * 회상의 낱말 맞추기에 쓰는 줄기 — 끝의 조사를 남는 글자가 두 자 아래로 줄지 않는 동안 거듭 뗀다.
 * "고양이를" · "고양이가" · "고양이"가 모두 같은 줄기가 된다 (한 번만 떼면 "고양이를"은 "고양이", "고양이"는 "고양"이 되어 어긋난다).
 * 한 글자 이름은 줄기로 남기지 않는다 — 그런 이름은 인물 이름 축이 따로 맞춘다.
 */
/*
 * 받침에 맞는 조사인가 — "은 · 을 · 이 · 과 · 으로 · 이랑 · 이야…"는 받침 뒤에만, "는 · 를 · 가 · 와 · 랑 · 야 · 라고…"는 받침 없는 글자 뒤에만 온다.
 * 이것을 안 보면 낱말 끝 글자가 조사로 잘린다 ("사과" → 사, "바다" → 바, "아이" → 아) — 잘린 한 글자가 딴 낱말의 줄기와 겹친다
 */
const TAIL_NEEDS_JONG = new Set(['은', '을', '이', '과', '으로', '이랑', '이야', '이다', '이란', '이라는', '이라고', '이에요', '이었지', '이었어', '으로부터', '다']);
const TAIL_NEEDS_OPEN = new Set(['는', '를', '가', '와', '랑', '야', '라는', '라고', '예요', '였지', '였어']);
function tailFits(stem, tail) {
    const c = stem.charCodeAt(stem.length - 1) - 0xAC00;
    if (c < 0 || c >= 11172) return true;
    const jong = c % 28;
    if (TAIL_NEEDS_JONG.has(tail)) return jong !== 0;
    if (TAIL_NEEDS_OPEN.has(tail)) return jong === 0;
    if (tail === '로') return (jong === 0 || jong === 8) && !stem.endsWith('으');   // "집으로"의 "로"만 떼어 "집으"를 남기지 않는다
    return true;
}

export function wordStem(word) {
    let w = String(word || '').toLowerCase();
    if (!/^[가-힣]{3,}$/.test(w)) return w;
    let ones = 0;
    for (let guard = 0; guard < 3; guard++) {
        const p = KO_PARTICLES.find(x => w.endsWith(x) && [...w].length - x.length >= 2 && tailFits(w.slice(0, -x.length), x) && !(x.length === 1 && ones) && !(x === '이' && KO_KEEP_I_NOUN.test(w)));
        if (!p) break;
        if (p.length === 1) ones++;
        w = w.slice(0, -p.length);
    }
    return w;
}

/** 회상 낱말 축용 느슨한 줄기 — 조사와 체언에 붙는 '-야 · -이야 · -이랑 · -하고'를 한 글자가 남을 때까지 뗀다 (낱말 그대로와 함께 쓴다) */
const LOOSE_TAILS = ['이었지', '이었어', '이에요', '에게서', '한테서', '으로부터', '이라는', '이라고', '이란', '라는', '이랑', '하고', '이야', '예요', '였지', '였어', '이다', '마다', ...KO_PARTICLES, '랑', '야', '다'];
export function looseStem(word) {
    let w = String(word || '').toLowerCase();
    if (!/^[가-힣]{2,}$/.test(w)) return w;
    let ones = 0;
    for (let guard = 0; guard < 3; guard++) {
        // 한 글자 조사는 한 번만 뗀다 — 거듭 떼면 낱말의 끝 글자까지 나간다 ("고양이를" → 고양이 → 고양)
        const p = LOOSE_TAILS.find(x => w.endsWith(x) && [...w].length - x.length >= 1 && tailFits(w.slice(0, -x.length), x) && !(x.length === 1 && ones) && !(x[0] === '이' && KO_KEEP_I_NOUN.test(w.slice(0, w.length - x.length + 1))));
        if (!p) break;
        if (p.length === 1) ones++;
        w = w.slice(0, -p.length);
    }
    // 높임 "님"은 뜻을 바꾸지 않는다 — "편집장님 · 선배님 · 사장님"은 "편집장 · 선배 · 사장"과 같은 사람이다 (손님 · 스님 같은 두 글자 말은 그대로)
    if (w.endsWith('님') && [...w].length >= 3) w = w.slice(0, -1);
    return w;
}

/*
 * 낱말 쪼개기 (모든 낱말 축이 같은 것을 쓴다 — 기억 쪽과 물음 쪽이 같아야 맞는다).
 * 한국어 · 영어처럼 띄어 쓰는 말은 예전 그대로 글자 · 숫자 덩어리로. 띄어 쓰지 않는 일본어 · 중국어는 그대로 두면 구절 전체가
 * 한 낱말이 되어 낱말 축이 꺼지므로, 브라우저 내장 Intl.Segmenter로 쪼갠다 (사전 파일 없음). 없는 브라우저는 글자 종류 경계로.
 */
const HAS_KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HAS_CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HAS_HANGUL = /[가-힣]/;
let segJa = null, segZh = null;
function segmenter(lang) {
    if (typeof Intl === 'undefined' || typeof Intl.Segmenter !== 'function') return null;
    try {
        if (lang === 'ja') return segJa || (segJa = new Intl.Segmenter('ja', { granularity: 'word' }));
        return segZh || (segZh = new Intl.Segmenter('zh', { granularity: 'word' }));
    } catch { return null; }
}
// Intl.Segmenter가 없는 브라우저: 글자 종류 경계로, 중국어는 흔한 허사(的 · 了 · 在 …)에서도 끊는다
const cjkFallback = (s) => s.replace(/([的了在是把被给着过吗呢吧啊呀和跟与])/g, ' $1 ').match(/\p{Script=Han}+|[\p{Script=Katakana}ー]+|\p{Script=Hiragana}+|[가-힣]+|[\p{L}\p{N}]+/gu) || [];
// 영어 소유격 · 줄임 ("marcus's" → marcus, "didn't" → did, "can't" → can, "won't" → will) — 's · t 같은 한두 글자 찌꺼기가 낱말로 남지 않게
const enContract = (s) => (/['’]/.test(s) ? s.replace(/\bcan['’]t\b/g, 'can').replace(/\bwon['’]t\b/g, 'will').replace(/\b([a-z]{2,})n['’]t\b/g, '$1').replace(/\b([a-z]+)['’](?:s|re|ve|ll|d|m)\b/g, '$1') : s);
// 로마자 이름 + 한글 조사가 붙은 낱말("elena가 · marcus의")은 이름을 따로 낸다 — 뒤 한글이 조사면 버리고, 내용 낱말이면 함께
const LATIN_HANGUL = /^([a-z][a-z0-9]+)([가-힣]+)$/; // 로마자로 시작하는 말만 — "10시 · 200원"처럼 숫자에 붙은 단위는 한 낱말 그대로
/**
 * 글이 정말 띄어 쓰지 않는 일본어 · 중국어 위주인가 — 한 글자가 있는지가 아니라 비율로 본다.
 * 모델이 가끔 한국어 · 영어 글에 엉뚱한 한자 · 가나 낱말을 섞어 내도("少し · 感觉") 그 글을 일본어 · 중국어로 다루지 않게.
 * 한글이 든 글은 한자 · 가나가 한글보다 많을 때만, 로마자 글은 한자 · 가나 한 글자를 로마자 두 글자로 쳐서 견준다 ("Elenaは古い時計を隠した"는 일본어)
 */
export function isNoSpaceCjk(text) {
    const s = String(text ?? '');
    if (!HAS_CJK.test(s)) return false;
    const cjk = (s.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) || []).length;
    const hangul = (s.match(/[가-힣]/g) || []).length;
    if (hangul > 0 && cjk <= hangul) return false;
    const latin = (s.match(/[a-z]/gi) || []).length;
    return cjk * 2 >= latin;
}
/*
 * 번체 → 간체 (자주 쓰는 글자만, 한 글자씩) — 번체로 쓴 채팅과 간체로 쓴 물음 · 기억이 같은 낱말로 맞게.
 * 저장된 글은 바꾸지 않고, 낱말 · 조각 · 이름 열쇠를 만들 때만 쓴다. 가나가 든 일본어 글에는 쓰지 않는다 (일본 한자는 따로 쓴다)
 */
import { T2S_MORE, JP2S_MORE, EN_IRREG_MORE, EN_STOP_MORE } from './lexicon-data.mjs';
const T2S = new Map(`燈灯 裡里 裏里 鑰钥 鎖锁 門门 開开 關关 間间 樓楼 橋桥 車车 馬马 鳥鸟 魚鱼 龍龙 樹树 葉叶 藥药 麵面 餅饼 湯汤 鹽盐 燭烛 煙烟 風风 雲云 電电 霧雾 島岛 嶺岭 廳厅 廟庙 獄狱 劍剑 槍枪 鎧铠 傷伤 醫医 癒愈 殺杀 屍尸 禮礼 約约 諾诺 語语 話话 說说 讀读 寫写 聽听 見见 觀观 買买 賣卖 錢钱 銀银 鐵铁 銅铜 鋼钢 鏡镜 書书 畫画 圖图 這这 誰谁 麼么 嗎吗 個个 們们 為为 與与 從从 對对 給给 讓让 問问 請请 謝谢 許许 願愿 覺觉 發发 髮发 現现 尋寻 歸归 離离 別别 會会 護护 幫帮 綁绑 毀毁 燒烧 滅灭 愛爱 戀恋 歡欢 厭厌 憤愤 淚泪 聲声 樂乐 詞词 紙纸 筆笔 寶宝 環环 鍊链 帶带 傘伞 櫃柜 鐘钟 錶表 歲岁 節节 溫温 熱热 陰阴 晝昼 夢梦 憶忆 舊旧 長长 遠远 輕轻 軟软 強强 貧贫 貴贵 勝胜 戰战 鬥斗 陳陈 張张 劉刘 楊杨 趙赵 黃黄 吳吴 鄭郑 孫孙 馮冯 蘇苏 盧卢 蔣蒋 韓韩 閻阎 顧顾 瑤瑶 嵐岚 衛卫 頭头 臉脸 腳脚 體体 東东 雖虽 機机 處处 號号 員员 學学 習习 題题 實实 驗验 經经 歷历 準准 備备 義义 務务 華华 麗丽 鳳凤 鎮镇 鄉乡 縣县 國国 區区 帳帐 兩两 莊庄 園园 閣阁 盜盗 竊窃 騙骗 謊谎 偽伪 戲戏 劇剧 藝艺 術术 錄录 記记 該该 認认 識识 誤误 試试 訴诉 證证 幾几 塊块 條条 隻只 雙双 頂顶 層层 齊齐 雜杂 難难 親亲 媽妈 爺爷 兒儿 婦妇 師师 傳传 統统 隊队 軍军 將将 營营 職职 業业 價价 貨货 賬账 債债 費费 貸贷 錯错 補补 換换 後后 邊边 進进 過过 還还 運运 達达 遞递 遲迟 適适 選选 連连 涼凉 凍冻 飯饭 飲饮 餓饿 飽饱 雞鸡 豬猪 貓猫 蝦虾 龜龟 蟲虫 鴿鸽 鷹鹰 鶴鹤 獅狮 陽阳 濕湿 漢汉 灣湾 灘滩 礦矿 鍋锅 盤盘 壺壶 繩绳 線线 網网 紅红 綠绿 藍蓝 點点 盞盏 騰腾 總总 廚厨 並并 紮扎 錘锤 衝冲 擊击 鬱郁 蓋盖 鹹咸 聞闻 顏颜 純纯 復复 憐怜 蕭萧 輩辈 歎叹 嘆叹 聯联 擔担 憂忧 驚惊 懼惧 嚇吓 夠够 喚唤 啞哑 鬧闹 賴赖 暫暂 敵敌 揮挥 獲获 誘诱 罰罚 審审 時时 來来 無无 氣气 樣样 種种 當当 應应 動动 結结 斷断 壞坏 懷怀 隱隐 沒没 館馆 鏈链 裝装 續续 終终 際际 報报 謎谜 爐炉 飾饰 遺遗 諒谅 獨独 擁拥 繃绷 療疗 畢毕 項项 紀纪 慶庆 閃闪 懸悬 墜坠 菸烟 紋纹 彈弹 監监 銬铐 謀谋 據据 兇凶 偵侦 詛诅 靈灵 縫缝 贈赠 鑽钻`.split(' ').map(p => [p[0], p[1]]));
for (const p of T2S_MORE.split(' ')) if (p && !T2S.has(p[0])) T2S.set(p[0], p[1]);   // 공개 표(OpenCC)로 빈 곳을 채운다 — 손으로 고른 것이 먼저다
// 일본 신자체 → 간체자 기준표 (한·중·일 3각 한자 매칭 전용 — 원문 저장 글은 절대 바꾸지 않고 검색 키에만 보조로 쓴다)
const JP2S = new Map(`剣剑 桜樱 駅驿 売卖 読读 気气 図图 変变 広广 転转 軽轻 鉄铁 銭钱 薬药 楽乐 焼烧 帰归 聴听 戦战 蔵藏 隠隐 絵绘 紙纸 経经 総总 線线 続续 実实 発发 辺边 満满 黙默 両两 霊灵 歴历 労劳 録录 払拂 脳脑 拝拜 弁辩 予预 鍵键 鎖锁 門门 開开 関关 鏡镜 書书 銀银 銅铜 鋼钢 傷伤 殺杀 語语 話话 説说 買买 問问 謝谢 願愿 覚觉 現现 離离 護护 壊坏 涙泪 鳴鸣 鳥鸟 魚鱼 馬马 車车 橋桥 島岛 雲云 電电 霧雾 葉叶 夢梦 憶忆 長长 遠远 強强 貧贫 貴贵 勝胜 頭头 顔颜 東东 機机 処处 員员 習习 題题 験验 準准 備备 義义 華华 麗丽 郷乡 県县 帳帐 園园 騙骗 偽伪 戯戏 劇剧 芸艺 術术 記记 認认 識识 誤误 試试 訴诉 証证 塊块 條条 隻只 層层 斉齐 雑杂 難难 親亲 児儿 婦妇 師师 伝传 統统 隊队 軍军 営营 職职 業业 価价 貨货 債债 費费 貸贷 錯错 補补 換换 後后 進进 過过 還还 運运 達达 遅迟 適适 選选 連连 涼凉 凍冻 飯饭 飲饮 餓饿 飽饱 鶏鸡 亀龟 鶴鹤 陽阳 漢汉 鉱矿 鍋锅 盤盘 縄绳 紅红 緑绿 藍蓝 鬱郁 蓋盖 鹹咸 聞闻 復复 憐怜 輩辈 嘆叹 聯联 憂忧 驚惊 懼惧 喚唤 頼赖 敵敌 揮挥 獲获 誘诱 罰罚 審审 時时 無无 様样 種种 応应 動动 結结 懐怀 館馆 終终 際际 報报 謎谜 飾饰 悪恶 竜龙 拡扩 検检 権权 険险 厳严 単单 団团 闘斗 訳译 揺摇 覧览 齢龄 贈赠 髪发 獄狱 歯齿`.split(' ').map(p => [p[0], p[1]]));
for (const p of JP2S_MORE.split(' ')) if (p && !JP2S.has(p[0]) && !T2S.has(p[0])) JP2S.set(p[0], p[1]);
// 이미 기준 꼴인 글자는 다시 바꾸지 않는다 — 번체에서 온 "坏"와 처음부터 간체로 쓴 "坏"가 서로 다른 글자(坏 · 坯)로 갈렸다.
// 다른 글자가 바뀌어 닿는 글자, 그리고 간체 글에서 제 뜻으로 흔히 쓰는 글자는 그대로 둔다
{
    const settled = new Set([...T2S.values(), ...JP2S.values(), ...'么俱像哩坏沈覆藉沪']);
    for (const table of [T2S, JP2S]) for (const k of [...table.keys()]) if (settled.has(k)) table.delete(k);
}
const HAS_T2S = new RegExp(`[${[...T2S.keys()].join('')}]`);
const HAN_CANON_ALL = new Map([...T2S, ...JP2S]);
/** 일본 신자체 · 번체 · 간체를 하나의 한자 기준 키로 맞춘다 (원문은 건드리지 않는다) */
export function hanCanon(text) {
    let out = '';
    for (const ch of String(text ?? '')) out += HAN_CANON_ALL.get(ch) || ch;
    return out;
}

// 가나(히라가나·가타카나) → 로마자 변환표 (이종 문자 이름 매칭용 — 외부 사전 없음)
const KANA_DIGRAPH = {
    きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo', しゃ: 'sha', しゅ: 'shu', しょ: 'sho', ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho',
    にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo', ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo', みゃ: 'mya', みゅ: 'myu', みょ: 'myo',
    りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo', ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo', じゃ: 'ja', じゅ: 'ju', じょ: 'jo',
    びゃ: 'bya', びゅ: 'byu', びょ: 'byo', ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
    ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo', てぃ: 'ti', でぃ: 'di', ヴぁ: 'va', ヴぃ: 'vi', ヴぇ: 've', ヴぉ: 'vo',
    しぇ: 'she', ちぇ: 'che', じぇ: 'je', うぃ: 'wi', うぇ: 'we', うぉ: 'wo',
    // 가타카나 ヴ는 히라가나 ゔ로 바뀐 뒤에 온다 · 작은 글자가 붙는 외래어 소리 ("デュランダル" → dyurandaru)
    ゔぁ: 'va', ゔぃ: 'vi', ゔぇ: 've', ゔぉ: 'vo', ゔゅ: 'vyu', でゅ: 'dyu', てゅ: 'tyu', ふゅ: 'fyu', つぁ: 'tsa', つぃ: 'tsi', つぇ: 'tse', つぉ: 'tso', どぅ: 'du', とぅ: 'tu', くぁ: 'kwa', ぐぁ: 'gwa', いぇ: 'ye',
};
const KANA_MONO = {
    あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o', か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
    さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so', た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
    な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no', は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
    ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo', や: 'ya', ゆ: 'yu', よ: 'yo',
    ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro', わ: 'wa', を: 'o', ん: 'n',
    が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go', ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
    だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do', ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
    ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po', ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o', ゔ: 'v',
};
export function kanaToRomaji(text) {
    // 가타카나(U+30A1..U+30F6)를 히라가나(U+3041..U+3096)로 먼저 통일
    const hira = String(text ?? '').replace(/[\u30A1-\u30F6]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
    let out = '';
    for (let i = 0; i < hira.length; i++) {
        const ch = hira[i];
        if (ch === 'ー') continue;
        if (ch === 'っ' && i + 1 < hira.length) {
            const nxt = KANA_DIGRAPH[hira.slice(i + 1, i + 3)] || KANA_MONO[hira[i + 1]] || '';
            if (nxt) out += nxt[0];
            continue;
        }
        const di = KANA_DIGRAPH[hira.slice(i, i + 2)];
        if (di) { out += di; i++; continue; }
        out += KANA_MONO[ch] || ch;
    }
    return out;
}
/** 桜(さくら) · 桜《さくら》 · <ruby>桜<rt>さくら</rt></ruby> 같은 후리가나 표기에서 본체와 읽는 법을 모두 뽑는다 */
export function extractFuriganaForms(name) {
    const raw = String(name ?? '').trim();
    if (!raw) return [];
    const out = new Set([raw]);
    const paren = /([\p{Script=Han}]+)\s*[(\[（《]([\u3041-\u3096\u30A1-\u30FC]+)[)\]）》]/gu;
    let m;
    const readings = [];
    while ((m = paren.exec(raw)) !== null) {
        out.add(m[1]);
        out.add(m[2]);
        readings.push(m[2]);
    }
    const ruby = /<ruby>\s*([^<]+?)\s*<rt>\s*([^<]+?)\s*<\/rt>\s*<\/ruby>/gi;
    while ((m = ruby.exec(raw)) !== null) {
        out.add(m[1].trim());
        out.add(m[2].trim());
        readings.push(m[2].trim());
    }
    if (readings.length > 1) out.add(readings.join(''));
    const stripped = raw.replace(/[(\[（《][^)\]）》]+[)\]）》]/g, '').replace(/<rt>[^<]*<\/rt>|<\/?ruby>/gi, '').trim();
    if (stripped) out.add(stripped);
    return [...out].filter(Boolean);
}

// 채팅 단위 — 일본어 채팅에서는 끈다. 일본어 한자(時 · 間 · 結)는 번체와 같은 글자가 많아, 가나 없는 글(한자 단서 · 짧은 물음 "時計")만
// 간체로 바뀌면 가나가 든 글과 서로 어긋났다. 글 하나가 아니라 채팅으로 정해야 양쪽이 늘 같은 꼴이 된다
let simpOn = true;
/** 번체 → 간체 맞추기를 켜고 끈다. 바뀌었으면 true (부르는 쪽이 낱말 캐시를 비운다) */
export function setSimpMode(on) {
    if (!!on === simpOn) return false;
    simpOn = !!on;
    return true;
}
export function toSimp(text) {
    const s = String(text ?? '');
    if (!simpOn || !HAS_T2S.test(s) || HAS_KANA.test(s)) return s;
    let out = '';
    for (const ch of s) out += T2S.get(ch) || ch;
    return out;
}
const wordsCache = new Map();
export function wordsOf(text) {
    const lower = String(text ?? '').toLowerCase();
    // 한글이 든 글(한자가 조금 섞여도)과 띄어 쓰는 말은 예전 그대로 — 한국어 낱말 축은 한 글자도 바뀌지 않는다
    if (!isNoSpaceCjk(lower)) {
        const raw = enContract(lower).match(/[\p{L}\p{N}]+/gu) || [];
        if (!/[a-z][a-z0-9]*[가-힣]/.test(lower)) return raw; // 로마자에 한글이 붙은 데가 없으면 낱말마다 보지 않는다
        return raw.flatMap(w => { const m = w.match(LATIN_HANGUL); return !m ? [w] : (m[2].length >= 2 && !LOOSE_TAILS.includes(m[2]) ? [m[1], m[2]] : [m[1]]); });
    }
    const key = toSimp(lower); // 중국어(가나 없음)는 간체로 맞춰 쪼갠다
    // 일본어 채팅에서는 가나 없는 한자 글("時計")도 일본어 분할기로 — 가나가 든 글과 같게 쪼개지게
    const cacheKey = simpOn ? key : `ja\u0000${key}`;
    const hit = wordsCache.get(cacheKey);
    if (hit) return hit;
    const sg = segmenter(!simpOn || HAS_KANA.test(key) ? 'ja' : 'zh');
    let out;
    if (sg) {
        out = [];
        for (const seg of sg.segment(key)) if (seg.isWordLike) out.push(seg.segment);
    } else out = cjkFallback(key);
    // 짧은 글만 담는다(긴 글은 기억 · 대화별 캐시가 따로 있다). 넘치면 통째로 비우지 않고 오래된 것부터 조금씩
    if (lower.length <= 400) {
        if (wordsCache.size >= 4000) { let drop = 800; for (const k of wordsCache.keys()) { wordsCache.delete(k); if (--drop <= 0) break; } }
        wordsCache.set(cacheKey, out);
    }
    return out;
}
/** 일본어 한자 + 히라가나 꼴의 한자 뿌리 ("隠し · 隠す" → 隠) 및 표기유레 정규화 (リンゴ=りんご · コンピューター=コンピュータ · ヴァイオリン=バイオリン) */
const ZH_FUSED = new Set(['为了', '除了', '不过', '经过', '通过', '难过', '罢了', '算了', '极了', '完了', '好了', '对了', '太过', '超过', '记住', '站住', '忍不住', '看着', '跟着', '接着', '随着', '沿着', '朝着', '顺着']);
export function jaStems(word) {
    const s = String(word || '');
    const out = [];
    // 중국어: 한두 글자 동사에 붙은 了 · 着 · 过 · 完 · 掉 · 住 를 뗀다 ("哭了" → 哭) — 낱말 가르기가 이 둘을 한 덩이로 내놓아 뜻이 같은 말끼리 못 만났다
    const zh = /^(\p{Script=Han}{1,2})[了着过完掉住]$/u.exec(s);
    if (zh && !ZH_FUSED.has(s)) out.push(zh[1]);
    const m = s.match(/^(\p{Script=Han}{1,3})\p{Script=Hiragana}{1,2}$/u);
    if (m) out.push(m[1]);
    if (/[\u30A1-\u30FC]/.test(s)) {
        // 가타카나 → 히라가나 + ヴ행 → バ행 + 끝 장음(ー) 정리
        const norm = s
            .replace(/ヴァ/g, 'ば').replace(/ヴィ/g, 'び').replace(/ヴェ/g, 'べ').replace(/ヴォ/g, 'ぼ').replace(/ヴ/g, 'ぶ')
            .replace(/[\u30A1-\u30F6]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60))
            .replace(/ー+$/, '');
        if (norm && norm !== s && norm.length >= 2) out.push(norm);
    }
    return out;
}
// 일본어 · 중국어 기능어 (조사 · 조동사 · 대명사 · 의문사) — 내용 낱말 · 반영 판정에서 뺀다
const JA_STOP = new Set(['んで', 'まっ', 'たい', 'しかっ', 'かっ', 'なかっ', 'でしょ', 'だろう', 'じゃ', 'では', 'けど', 'のに', 'ので', 'さん', 'くん', 'ちゃん', 'ちょっと', '本当', 'やっぱり', 'てい', 'した', 'する', 'ある', 'いる', 'なる', 'この', 'その', 'あの', 'それ', 'これ', 'ここ', 'そこ', 'は', 'が', 'を', 'に', 'で', 'と', 'も', 'の', 'へ', 'や', 'か', 'ね', 'よ', 'わ', 'さ', 'な', 'て', 'た', 'だ', 'っ', 'ん', 'し', 'れ', 'ら', 'る', 'う', 'い', 'く', 'す', 'です', 'ます', 'した', 'して', 'する', 'いる', 'ある', 'ない', 'なる', 'れる', 'られる', 'てる', 'てい', 'くれ', 'あげ', 'しま', 'こと', 'もの', 'これ', 'それ', 'あれ', 'ここ', 'そこ', 'どこ', 'いつ', '誰', 'だれ', '何', 'なに', 'なん', 'どう', 'なぜ', 'なんで', 'どんな', 'どれ', '私', '僕', '俺', '彼', '彼女', 'あなた', 'きみ', '自分', 'そして', 'しかし', 'でも', 'から', 'まで', 'より', 'だけ', 'ほど', 'など', 'って', 'という', 'ような', 'みたい']);
const ZH_STOP = new Set(['的', '了', '在', '是', '把', '被', '给', '着', '过', '吗', '呢', '吧', '啊', '呀', '嘛', '哦', '嗯', '和', '跟', '与', '就', '都', '也', '很', '太', '还', '又', '再', '才', '只', '刚', '从', '向', '对', '到', '于', '为', '而', '但', '却', '或', '并', '我', '你', '您', '他', '她', '它', '们', '我们', '你们', '他们', '自己', '这', '那', '这个', '那个', '这里', '那里', '个', '一', '不', '没', '没有', '有', '会', '能', '要', '想', '去', '来', '说', '让', '叫', '什么', '哪里', '哪儿', '哪', '谁', '怎么', '怎样', '为什么', '为何', '多少', '几', '里', '上', '下', '中', '时候', '东西', '事情', '一直', '一起', '已经', '正在', '曾经', '如果', '因为', '所以', '但是', '然后', '虽然']);
/** 일본어 · 중국어 기능어인가 */
export function cjkStop(w) { return JA_STOP.has(w) || ZH_STOP.has(w); }

/*
 * 영어 줄기 — 굴절(-s · -es · -ies · -ed · -ing)과 롤플에 잦은 불규칙 과거만. 파생 어미(-tion · -ness)는 건드리지 않는다.
 * 흔한 낱말과 겹치는 불규칙 꼴(rose · bit · born · left · saw)은 넣지 않는다.
 */
const EN_IRREG = {
    lent: 'lend', sent: 'send', spent: 'spend', built: 'build', bent: 'bend', burnt: 'burn', felt: 'feel', kept: 'keep', slept: 'sleep', wept: 'weep', dealt: 'deal', meant: 'mean', knelt: 'kneel', leapt: 'leap', crept: 'creep', swept: 'sweep',
    lost: 'lose', hid: 'hide', hidden: 'hide', bitten: 'bite', broke: 'break', broken: 'break', spoke: 'speak', spoken: 'speak', stole: 'steal', stolen: 'steal',
    woke: 'wake', woken: 'wake', chose: 'choose', chosen: 'choose', froze: 'freeze', frozen: 'freeze', gave: 'give', given: 'give',
    forgave: 'forgive', forgiven: 'forgive', took: 'take', taken: 'take', shook: 'shake', shaken: 'shake', knew: 'know', known: 'know',
    grew: 'grow', grown: 'grow', threw: 'throw', thrown: 'throw', blew: 'blow', blown: 'blow', flew: 'fly', flown: 'fly', drew: 'draw', drawn: 'draw',
    went: 'go', gone: 'go', came: 'come', ran: 'run', swore: 'swear', sworn: 'swear', wore: 'wear', worn: 'wear', tore: 'tear', torn: 'tear',
    sang: 'sing', sung: 'sing', rang: 'ring', drank: 'drink', drunk: 'drink', sank: 'sink', sunk: 'sink', fled: 'flee', fed: 'feed', bled: 'bleed', led: 'lead', met: 'meet',
    held: 'hold', told: 'tell', sold: 'sell', found: 'find', bought: 'buy', brought: 'bring', fought: 'fight', thought: 'think', sought: 'seek', caught: 'catch',
    taught: 'teach', paid: 'pay', laid: 'lay', said: 'say', made: 'make', fell: 'fall', fallen: 'fall', wrote: 'write', written: 'write', rode: 'ride',
    ridden: 'ride', drove: 'drive', driven: 'drive', forgot: 'forget', forgotten: 'forget', forbade: 'forbid', forbidden: 'forbid', sat: 'sit',
    stood: 'stand', understood: 'understand', hung: 'hang', dug: 'dig', stuck: 'stick', struck: 'strike', won: 'win', swam: 'swim', began: 'begin', begun: 'begin',
    lit: 'light', shot: 'shoot', slid: 'slide', ate: 'eat', eaten: 'eat', spun: 'spin', stung: 'sting', swung: 'swing', clung: 'cling', flung: 'fling', forged: 'forge',
    heard: 'hear', overheard: 'overhear', seen: 'see', risen: 'rise', swum: 'swim', rung: 'ring', dreamt: 'dream', learnt: 'learn', lain: 'lie', beaten: 'beat', shown: 'show', proven: 'prove',
    awoke: 'awake', awoken: 'awake', shone: 'shine', withdrew: 'withdraw', withdrawn: 'withdraw', became: 'become', mistook: 'mistake', mistaken: 'mistake', overcame: 'overcome', undid: 'undo', undone: 'undo',
    bound: 'bind', sped: 'speed', bred: 'breed', spilt: 'spill', stank: 'stink', strode: 'stride', trod: 'tread', trodden: 'tread', wrung: 'wring', bit: 'bite', sewn: 'sew',
    shrank: 'shrink', shrunk: 'shrink', slain: 'slay', slew: 'slay', snuck: 'sneak', wove: 'weave', woven: 'weave', arose: 'arise', arisen: 'arise', bore: 'bear', borne: 'bear',
    dying: 'die', lying: 'lie', tying: 'tie', died: 'die', lied: 'lie', tied: 'tie', used: 'use', owed: 'owe', eyed: 'eye',
    knives: 'knife', wolves: 'wolf', wives: 'wife', thieves: 'thief', halves: 'half', shelves: 'shelf', scarves: 'scarf', teeth: 'tooth', feet: 'foot', women: 'woman', children: 'child', mice: 'mouse', geese: 'goose',
};
const EN_SKIP = new Set(['this', 'thus', 'plus', 'news', 'lens', 'chaos', 'series', 'species', 'always', 'sometimes', 'perhaps', 'across', 'almost', 'does', 'goes', 'yes', 'ours', 'yours', 'hers', 'theirs',
    'nothing', 'something', 'anything', 'everything', 'morning', 'evening', 'during', 'ceiling', 'wedding', 'pudding', 'speed', 'breed', 'greed', 'indeed', 'sacred', 'hundred', 'naked', 'wicked', 'beloved']);
for (const p of EN_IRREG_MORE.split(' ')) { const [k, v] = p.split(':'); if (k && v && !EN_IRREG[k]) EN_IRREG[k] = v; }
export function enStems(word) {
    const w = String(word || '').toLowerCase();
    if (!/^[a-z]{3,}$/.test(w)) return [];
    if (EN_IRREG[w]) return [EN_IRREG[w]];
    if (w.length < 4 || EN_SKIP.has(w)) return [];
    const out = new Set();
    const add = (x) => { if (x && x !== w && x.length >= 3) out.add(x); };
    const undouble = (r) => (/([bcdfghjklmnpqrstvwxz])\1$/.test(r) && !/(?:ll|ss|ff|zz)$/.test(r) ? r.slice(0, -1) : r);
    if (w.endsWith('ies') && w.length >= 5) { add(`${w.slice(0, -3)}y`); return [...out]; }
    if (/(?:ches|shes|sses)$/.test(w) && w.length >= 6) { add(w.slice(0, -2)); return [...out]; }
    if (/(?:xes|zes)$/.test(w) && w.length >= 5) { add(w.slice(0, -2)); return [...out]; }
    if (w.endsWith('s') && !/(?:ss|us|is|os)$/.test(w)) { add(w.slice(0, -1)); return [...out]; }
    // 겹친 닿소리를 하나로 줄였으면(running → run) -e 꼴을 내지 않는다 ("rune · stope" 같은 엉뚱한 말이 생긴다).
    // -e는 홀소리 + 닿소리 하나(hid → hide, escap → escape)이거나 rg · nc · rs · nv(forg → forge, danc → dance)로 끝날 때만 ("working → worke"가 되지 않게)
    // -ing 앞의 ng(sing · bring)에는 -e를 붙이지 않는다 ("singing → singe"). change · arrange 같은 -ange · -unge는 둘 다
    // w · x로 끝나는 줄기(show · fix)에는 -e가 없다. c는 rc(force) · 홀소리+nc(dance)만 — sync는 아니다
    const needsE = (r) => /(?:[aeiouy][bcdfghjklmnpqrstvz]|[rl]g|[aeou]ng|rc|[aeiou]nc|[rln]s|[rn]v)$/.test(r) && !/[aeiouy]{2}[bcdfghjklmnpqrstvz]$/.test(r);
    // -e 꼴만 내는 경우: 영어 낱말은 v · c · rg · lg로 끝나지 않고(lov → love, danc → dance), 닿소리를 겹쳐 쓰지 않은 한 음절 줄기는
    // 거의 늘 끝의 e가 빠진 것이다 (hoping → hope, scared → scare — "hop · scar"는 hopping · scarred로 쓴다)
    const onlyE = (r) => /(?:v|[aeiou]c|[aeiou]nc|[rl]g)$/.test(r) || /^[bcdfghjklmnpqrstvwxz]{0,3}[aeiou][bcdfghjklmnpqrstvz]$/.test(r);
    const emit = (r0) => {
        const r = undouble(r0);
        if (!/[aeiouy]/.test(r)) return;
        if (r === r0 && onlyE(r)) { add(`${r}e`); return; }
        add(r);
        if (r === r0 && needsE(r)) add(`${r}e`);
        // 홀소리 둘 + z · s (freezing → freeze, choosing → choose, seizing → seize, pleased → please)
        if (r === r0 && /[aeiou]{2}[zs]$/.test(r)) add(`${r}e`);
    };
    if (w.endsWith('ing') && w.length >= 6) { emit(w.slice(0, -3)); return [...out]; }
    if (w.endsWith('ied') && w.length >= 5) { add(`${w.slice(0, -3)}y`); return [...out]; }
    if (w.endsWith('ed') && w.length >= 5) emit(w.slice(0, -2));
    // 뒷가지를 뗀 꼴도 함께 (긴 낱말만) — "forgiveness ↔ forgive", "punishment ↔ punish", "sleepless ↔ sleep", "confession ↔ confess", "quietly ↔ quiet"
    if (!out.size && w.length >= 7 && w !== 'business' && w !== 'witness') {
        const d = /^(.{4,})(?:ness|ment|ful|less)$/.exec(w) || /^(.{5,})ly$/.exec(w) || /^(.{3,}ss)ion$/.exec(w);
        if (d) { const r = d[1]; add(/i$/.test(r) ? `${r.slice(0, -1)}y` : r); }
    }
    return [...out];
}
// 영어 기능어 — 세 글자 내용어(map · run · cup · key)를 살리면서 흔한 말은 뺀다
const EN_STOP = new Set(['the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was', 'one', 'our', 'out', 'has', 'his', 'how', 'man', 'new', 'now', 'old', 'see', 'two', 'way', 'who', 'did', 'get', 'may', 'say', 'she', 'too', 'use', 'its', 'let', 'put', 'any', 'try', 'ask', 'own', 'why', 'got', 'yet', 'him', 'with', 'that', 'this', 'from', 'they', 'been', 'have', 'were', 'what', 'when', 'your', 'will', 'more', 'into', 'than', 'them', 'some', 'time', 'very', 'just', 'know', 'take', 'come', 'make', 'like', 'back', 'only', 'over', 'also', 'after', 'about', 'where', 'which', 'there', 'their', 'would', 'could', 'should', 'does', 'doing', 'done', 'being', 'here', 'then', 'once', 'every', 'still', 'again', 'while',
    // 일상 대화에 늘 나오는 말 — 드문 낱말로 읽혀 아무 기억이나 끌어오지 않게
    'myself', 'yourself', 'himself', 'herself', 'someone', 'anyone', 'everyone', 'something', 'anything', 'everything', 'nothing', 'because', 'before', 'between', 'without', 'really', 'maybe', 'already', 'actually',
    'today', 'tonight', 'yesterday', 'tomorrow', 'going', 'went', 'gone', 'came', 'said', 'told', 'asked', 'looked', 'thing', 'things', 'these', 'those', 'other', 'another', 'much', 'many', 'even', 'well', 'through', 'though', 'around', 'each', 'both', 'such', 'most', 'okay', 'yeah', 'sure']);
for (const w of EN_STOP_MORE.split(' ')) if (w) EN_STOP.add(w);
export function enStop(w) { return EN_STOP.has(w); }

/*
 * 용언 줄기 — 사전 없이 활용형에서 어간 후보를 뽑는다 ("빚졌다" → 빚지 · 빚, "지낸다" → 지내, "다퉜다" → 다투, "갔었다" → 가).
 * 조사만 떼는 looseStem 으로는 "빚이 / 빚졌다", "지내 / 지낸다", "싸웠던 / 싸우다"가 서로 남남이었다.
 * 오탐을 막는 규칙:
 *   · 받침 ㅆ(었 · 았 · 였 · 했 · 졌 …)은 거의 용언에만 붙는다 — 이것을 풀 때만 한 글자 줄기를 낸다 ("샀다" → 사). 있 · 없 · 겠은 풀지 않는다.
 *   · 받침 ㄴ은 "-ㄴ다 · -ㄴ다고"처럼 용언 어미가 뒤에 붙어 있을 때만 푼다 ("지낸다" → 지내). 맨 낱말 "사건 · 주인 · 사진"은 건드리지 않는다.
 *   · 과거 표지 없이 어미만 뗄 때는 두 글자 이상 남아야 한다 ("사고" → 사 ✗, "지내고" → 지내 ✓).
 * 반환: 낱말 자신과 다른 후보들 (없으면 빈 배열)
 */
const HANGUL0 = 0xAC00;
const D_IRR = new Set(['걷', '듣', '묻', '싣', '깨닫', '긷', '붇', '일컫']);
const S_IRR = new Set(['낫', '붓', '짓', '잇', '젓', '긋', '잣']);
const D_FORMS = [['걸', '걷'], ['들', '듣'], ['물', '묻'], ['실', '싣'], ['깨달', '깨닫']];
const S_TAILS = new Set(['은', '을', '으면', '으니', '으니까', '으며', '으려고']);
const S_FORMS = [['나', '낫'], ['부', '붓'], ['지', '짓'], ['이', '잇'], ['저', '젓'], ['그', '긋']];
const H_FORMS = new Map([['빨개', '빨갛'], ['빨간', '빨갛'], ['파래', '파랗'], ['파란', '파랗'], ['하얘', '하얗'], ['하얀', '하얗'], ['노란', '노랗'], ['까매', '까맣'], ['까만', '까맣'], ['이래', '이렇'], ['이런', '이렇'], ['그래', '그렇'], ['그런', '그렇'], ['저래', '저렇'], ['저런', '저렇'], ['어때', '어떻'], ['어떤', '어떻']]);
const ONE_FUSED = new Map([['써', '쓰'], ['커', '크'], ['꺼', '끄'], ['떠', '뜨'], ['와', '오'], ['봐', '보'], ['줘', '주'], ['둬', '두'], ['놔', '놓'], ['돼', '되']]);
const ONE_OPEN_VERBS = new Set([...'쓰크끄뜨가오자서사주타차파켜펴세매개내대재베메떼깨새쉬뛰쥐되하보두']);
const JI_NOUN_VERBS = new Set(['빚지', '등지', '값지', '멋지', '숨지', '건지']);
const FUSE_CHO = new Set([...'쳐셔져려겨켜혀펴텨춰꿔눠줘둬뤄숴']);
const EU_DROP = new Set([...'파빠퍼뻐']);
const RYEO_VERBS = new Set(['버려', '내려', '느려', '흐려', '그려', '때려', '차려', '노려', '꾸려', '부려', '저려', '어려', '다려', '기려', '서려']);
const L_DROP_SHY = new Set(['나', '주', '부', '무', '다', '도', '버', '비', '터', '드', '사', '거', '미', '머']);
const B_ADJ = new Set(['추', '더', '매', '쉬', '어려', '무서', '가까', '무거', '가벼', '뜨거', '차가', '즐거', '고마', '반가', '부끄러', '귀여', '더러', '시끄러', '부드러', '미', '고', '도', '구', '누', '아까', '안타까', '두려', '그리', '놀라', '서러', '간지러', '어두', '징그러', '싱거', '무더', '역겨', '버거', '힘겨', '정겨', '눈부셔']);
const FUSE_NOUNS = new Set(['감겨', '전혀', '오히려', '과연', '배려', '염려', '격려', '고려', '장려', '독려', '우려', '심려', '아빠', '오빠', '양파', '대파', '소파', '스파', '좌파', '우파', '종파', '전파', '음파', '뇌파', '간파', '돌파', '격파', '아파트']);
const L_DROP = new Map([['사', '살'], ['아', '알'], ['우', '울'], ['여', '열'], ['파', '팔'], ['만드', '만들'], ['노', '놀'], ['드', '들'], ['거', '걸'], ['미', '밀'], ['다', '달'], ['머', '멀'], ['주', '줄'], ['느', '늘'], ['부', '불'], ['무', '물'], ['끄', '끌'], ['떠', '떨'], ['푸', '풀'], ['버', '벌'], ['나', '날'], ['도', '돌'], ['조', '졸'], ['비', '빌'], ['터', '털'], ['흔드', '흔들'], ['이끄', '이끌'], ['매다', '매달'], ['시드', '시들']]);
const sylOf = (ch) => { const c = ch.charCodeAt(0) - HANGUL0; return c >= 0 && c < 11172 ? { cho: Math.floor(c / 588), jung: Math.floor((c % 588) / 28), jong: c % 28 } : null; };
const sylMake = (cho, jung, jong = 0) => String.fromCharCode(HANGUL0 + (cho * 21 + jung) * 28 + jong);
// 과거 표지(받침 ㅆ) 뒤에 오는 어미 — 긴 것부터
const PAST_ENDS = ['습니다', '잖아요', '거든요', '더라고', '더라', '잖아', '거든', '구나', '는데', '더니', '다고', '다는', '다가', '다며', '다면', '지만', '으니', '으면', '어요', '어서', '어도', '던가', '던지', '을지', '다', '어', '지', '죠', '네', '고', '던', '나', '니', '냐', '는지', '을까', '을', '군', '대', '래'];
// 과거 표지 없이 용언 어간 뒤에 오는 어미 (명사 끝과 겹치는 한 글자 어미는 넣지 않는다)
const PLAIN_ENDS = ['는다고', '는다면', '는다', '다고', '다는', '다가', '다며', '다면', '는데', '더니', '면서', '려고', '도록', '지만', '니까', '던', '고', '며', '면'];
// 용언에만 붙는 어미 — 앞에 한 글자만 남아도 줄기로 본다 ("굽던" → 굽, "먹는다" → 먹)
const VERB_ONLY_ENDS = new Set(['는다고', '는다면', '는다', '는데', '더니', '면서', '려고', '도록', '니까', '던']);
// 받침 있는 줄기 + 어/아 (+서 · 도 · 야): "적어 두었다" → 적, "꽂아" → 꽂. 받침 ㄴ · ㄹ · ㅇ은 이름씨("단어 · 연어 · 상어 · 문어")와 겹쳐 뺀다
const EO_JONG_SKIP = new Set([0, 4, 8, 21]);
const EO_NOUNS = new Set(['악어', '숙어', '약어', '국어', '독어', '목어', '법어', '속어', '격어', '탁아', '복어']);
const PAST_SYL = new Set(['었', '았', '였']);
// 받침 없는 글자 뒤 '-러'(사러 · 보러)를 풀 때 빼는 외래어 — 받침 ㄹ 뒤의 "달러 · 컬러 · 킬러"는 규칙에서 이미 빠진다
const REO_LOAN = new Set(['미러', '에러', '테러', '호러', '오러', '투어러']);
// 받침 ㄴ 꾸밈꼴 가운데 이름씨와 겹치지 않는 것만 — 규칙으로는 "숨긴"과 "사진 · 주인 · 여신"을 가를 수 없다
const VERB_N_ADNOM = { 숨긴: '숨기', 감춘: '감추', 만든: '만들', 보낸: '보내', 남긴: '남기', 바꾼: '바꾸', 맡긴: '맡기', 훔친: '훔치', 지킨: '지키', 다친: '다치', 들킨: '들키', 태운: '태우', 키운: '키우', 배운: '배우', 던진: '던지', 깬: '깨', 쓴: '쓰', 구운: '굽', 찢긴: '찢기', 버린: '버리', 잊은: '잊', 잃은: '잃' };
// 본용언 뒤에 붙여 쓴 보조용언 — 이미 용언으로 확인된 줄기에서만 뗀다 ("잃어버리" → 잃, "찾아내" → 찾)
const AUX_TAIL = /^(.+?)(?:어버리|아버리|어주|아주|어두|아두|어놓|아놓|어내|아내)$/;
// 어미 없는 두 글자 "-해" 가운데 용언인 것 (나머지 "이해 · 오해 · 새해 · 항해 · 피해"는 이름씨)
const HAE_TWO = new Set(['말해', '전해', '변해', '정해', '원해', '향해', '구해', '행해']);
// 받침 없는 한 글자 줄기 가운데 용언으로 풀지 않는 것 (잡음씨 · 지시어 · 가벼운 용언)
const ONE_SYL_SKIP = new Set(['이', '하', '되', '그', '저', '어', '아', '여', '거', '애', '의']);
/** 낱말 하나의 줄기는 늘 같다 — 같은 낱말을 턴마다 수천 번 다시 풀지 않게 적어 둔다 (장부를 지을 때 가장 오래 걸리던 곳) */
const verbStemMemo = new Map();
export function verbStems(word) {
    const w = String(word || '').toLowerCase();
    if (!/^[가-힣]{2,}$/.test(w)) return [];
    const hit = verbStemMemo.get(w);
    if (hit) return hit;
    const made = verbStemsOf(w);
    if (verbStemMemo.size > 30000) verbStemMemo.clear();
    verbStemMemo.set(w, made);
    return made;
}
function verbStemsOf(w) {
    const out = new Set();
    const add = (x, minLen = 1) => { if (x && x !== w && [...x].length >= minLen) out.add(x); };
    // 하다 · 되다 · 지다로 끝나는 줄기는 앞의 말도 줄기다 ("약속하" → 약속, "빚지" → 빚)
    // 피동/사동 접미(-리 · -히 · -기 · -이)가 붙은 용언 줄기("열리" → 열, "닫히" → 닫, "잡히" → 잡, "숨기" → 숨, "보이" → 보)도 원뿌리를 함께 낸다
    const light = (stem) => {
        add(stem);
        if (/[하되]$/.test(stem) && stem.length >= 3) add(stem.slice(0, -1), 2);
        else if (JI_NOUN_VERBS.has(stem)) add(stem.slice(0, -1));   // "빚지" → 빚 — "가지 · 만지"는 그 자체가 줄기라 "가 · 만"을 내지 않는다
        const aux = stem.match(AUX_TAIL);
        if (aux) add(aux[1]);
        // 힘줌 '-뜨리 · -트리'를 뗀 꼴도 줄기다 ("깨뜨리" → 깨, "넘어뜨리" → 넘어)
        if (/(?:뜨리|트리)$/.test(stem) && stem.length >= 3) add(stem.slice(0, -2));
        // 피동/사동 접미(-리 · -히 · -기 · -이): "열리"→열, "들리"→들·듣, "닫히"→닫, "잡히"→잡, "숨기"→숨, "보이"→보, "붙잡히"→붙잡·잡
        if (stem.length >= 2) {
            const tailCh = stem.slice(-1), base = stem.slice(0, -1), bj = sylOf(base.slice(-1));
            if (tailCh === '리' && bj && bj.jong === 8) {
                add(base);
                { const d = base.slice(0, -1) + sylMake(bj.cho, bj.jung, 7); if (d === '듣' || d === '싣') add(d); } // 들리 → 듣 ("울리 · 살리"를 욷 · 삳으로 풀지 않는다)
            } else if ((tailCh === '히' || tailCh === '기' || tailCh === '이') && bj && (tailCh === '이' ? bj.jong === 0 || bj.jong === 27 || bj.jong === 1 || bj.jong === 2 : bj.jong > 0)) {
                if (stem !== '잠기') add(base);   // "잠기"(잠그다)의 뿌리는 "잠"(자다)이 아니다
                if (base.length === 2 && /^(?:붙|되|내|들|끌|떼|찢|꺾|부)/.test(base)) add(base.slice(1)); // 붙잡히 → 잡
            }
        }
    };
    // 한국어 표준 불규칙 활용 역추적 (ㄷ · ㅂ · ㅅ · 르 · ㅎ) — 모음 어미(-었/-았/-어/-아) 앞 줄기에만 적용
    const addIrregFromVowelHead = (head) => {
        if (!head) return;
        const h = sylOf(head.slice(-1));
        if (!h) return;
        // ㄷ 불규칙: "걸었"→걷, "들었"→듣, "물었"→묻, "실었"→싣, "깨달았"→깨닫
        { const d = head.slice(0, -1) + sylMake(h.cho, h.jung, 7); if (h.jong === 8 && D_IRR.has(d)) add(d); }
        // ㅅ 불규칙: "지었"→짓, "부었"→붓, "나았"→낫, "저었"→젓, "그었"→긋 (받침 없는 1~2음절 줄기 + 었/았)
        // ㅅ 불규칙 용언은 몇 개뿐이다 — 아무 줄기에나 ㅅ을 붙이면 "모았" → 못, "보였" → 봇이 나온다
        { const x = head.slice(0, -1) + sylMake(h.cho, h.jung, 19); if (h.jong === 0 && S_IRR.has(x)) add(x); }
    };
    if (VERB_N_ADNOM[w]) { add(VERB_N_ADNOM[w]); return [...out]; }
    // 받침 ㅆ을 푼다 — "다투었" → 다투, "갔" → 가, "다퉜" → 다투, "숨겼" → 숨기, "했" → 하
    const openPast = (r) => {
        const last = r.slice(-1), head = r.slice(0, -1), j = sylOf(last);
        if (!j || j.jong !== 20 || last === '있' || last === '없' || last === '겠') return false;
        if (PAST_SYL.has(last) && head) {
            // "갔었" · "했었"처럼 과거가 겹치면 앞 글자를 다시 푼다
            if (!openPast(head)) {
                light(head);
                addIrregFromVowelHead(head);
                // "먹였 · 죽였 · 속였 · 높였" — 받침 뒤의 "였"은 시킴 · 입음의 "-이"가 줄어든 것이다 (먹이 · 죽이 · 속이 · 높이)
                if (last === '였' && (sylOf(head.slice(-1))?.jong || 0) > 0) add(`${head}이`);
            }
            return true;
        }
        if (last === '했') { light(`${head}하`); return true; }
        if (last === '됐') { light(`${head}되`); return true; }
        light(head + sylMake(j.cho, j.jung));
        const unfused = { 6: 20, 14: 13, 9: 8, 4: 18 }[j.jung]; // ㅕ→ㅣ(숨겼→숨기) · ㅝ→ㅜ(다퉜→다투) · ㅘ→ㅗ(봤→보) · ㅓ→ㅡ(썼→쓰)
        if (unfused !== undefined) light(head + sylMake(j.cho, unfused));
        // 으 탈락 (ㅏ→ㅡ): "잠갔"→잠그, "아팠"→아프, "바빴"→바쁘, "담갔"→담그 (앞 음절이 있고 ㅇ초성이 아닐 때)
        if (head && j.jung === 0 && j.cho !== 11) light(head + sylMake(j.cho, 18));
        // ㅂ 불규칙 ("구웠" → 굽, "도왔" → 돕, "무서웠" → 무섭): '웠'/'왔' 앞 글자에 받침이 없으면 ㅂ 받침 복원
        // ㅣ + 웠은 사동("지웠다 · 키웠다 · 비웠다")이라 ㅂ을 붙이지 않는다
        if ((last === '웠' || last === '왔') && head) {
            const h = sylOf(head.slice(-1));
            if (h && h.jong === 0 && (last === '왔' || h.jung !== 20)) add(head.slice(0, -1) + sylMake(h.cho, h.jung, 17));
        }
        // 르 불규칙 ("불렀" → 부르, "몰랐" → 모르, "잘랐" → 자르, "흘렀" → 흐르, "올랐" → 오르):
        // '렀'/'랐' 앞 음절에 ㄹ 받침이 있으면 ㄹ을 떼고 '르'를 붙인다
        if ((last === '렀' || last === '랐') && head) {
            const h = sylOf(head.slice(-1));
            if (h && h.jong === 8) light(head.slice(0, -1) + sylMake(h.cho, h.jung, 0) + '르');
        }
        // ㅎ 불규칙 ("하얬" → 하얗, "빨갰" → 빨갛, "파랬" → 파랗, "노랬" → 노랗, "까맸" → 까맣, "그랬" → 그렇)
        if (head && (j.jung === 1 || j.jung === 3)) {
            // "이랬 · 그랬 · 저랬 · 어땠"은 이렇 · 그렇 · 저렇 · 어떻이다 (ㅓ 줄기) — 빛깔말(빨갰 → 빨갛)과 홀소리가 다르다
            if (/^(?:이|그|저|요|고|조)랬$/.test(head + last)) add(`${head}렇`);
            else if (head + last === '어땠') add('어떻');
            else { const hh = sylMake(j.cho, j.jung === 3 ? 2 : 0, 27); if ('갛랗맣얗떻렇겋멓옇'.includes(hh)) add(head + hh); }   // "화냈 · 보냈"을 화낳 · 보낳으로 풀지 않는다
        }
        return true;
    };
    for (const end of PAST_ENDS) {
        if (!w.endsWith(end) || w.length - end.length < 1) continue;
        if (openPast(w.slice(0, -end.length))) return [...out];
    }
    // 목적 '-으러' · 받침 없는 글자 뒤 '-러' ("먹으러" → 먹, "사러" → 사)
    if (w.endsWith('으러') && w.length >= 3) { light(w.slice(0, -2)); return [...out]; }
    if (w.endsWith('러') && !REO_LOAN.has(w)) { const r = w.slice(0, -1), j = sylOf(r.slice(-1)); if (j && j.jong === 0) { light(r); return [...out]; } }
    // 해 · 해서 · 해요 · 해도 · 해야 — 하 + 어가 줄어든 꼴 ("좋아해" → 좋아하 · 좋아). 어미 없는 두 글자는 용언인 것만 ("이해 · 오해"는 이름씨)
    const hae = w.match(/^(.+)해(서|요|도|야|라)?$/);
    if (hae && (hae[2] || hae[1].length >= 2 || HAE_TWO.has(w))) { light(`${hae[1]}하`); return [...out]; }
    // 하 + 짧은 어미 ("공부하지 · 약속하고 · 좋아하는") — 앞에 두 글자 이상 남을 때만
    const ha = w.match(/^(.{2,})하(?:지|고|며|면|니|는|던|자|게|기|냐|나|려|러)$/);
    if (ha) { light(`${ha[1]}하`); return [...out]; }
    // 받침 ㄴ으로 끝난 꾸밈꼴 가운데 뜻이 분명한 둘 — 주(다) · 하(다): "빌려준" → 빌려주, "약속한" → 약속하 · 약속 (세 글자 이상만)
    const nForm = w.match(/^(.{2,})([준한])$/);
    if (nForm) { light(`${nForm[1]}${nForm[2] === '준' ? '주' : '하'}`); return [...out]; }
    for (const end of PLAIN_ENDS) {
        if (!w.endsWith(end)) continue;
        const r = w.slice(0, -end.length);
        if (!r) continue;
        const j = sylOf(r.slice(-1));
        // "-ㄴ다"류: 받침 ㄴ을 푼다 ("지낸다고" → 지내, "싸운다면" → 싸우)
        if (/^다/.test(end) && j?.jong === 4) { light(r.slice(0, -1) + sylMake(j.cho, j.jung)); return [...out]; }
        if ([...r].length >= 2 || (VERB_ONLY_ENDS.has(end) && j && (j.jong !== 0 || !ONE_SYL_SKIP.has(r)))) { light(r); return [...out]; }
    }
    const eo = w.match(/^(.+)[어아](?:서|도|야|요)?$/);
    if (eo && !EO_NOUNS.has(w) && !EO_NOUNS.has(w.replace(/요$/, ''))) {
        const j = sylOf(eo[1].slice(-1));
        if (j && !EO_JONG_SKIP.has(j.jong)) { light(eo[1]); addIrregFromVowelHead(eo[1]); }
    }
    // ㅂ 불규칙 모음 연결 ("도와 · 추워 · 구워 · 무거워") 및 르 불규칙 ("불러 · 몰라 · 잘라 · 흘러") — 모음조화(ㅏ/ㅗ→라, 그 외→러)와 외래어(달러·컬러·킬러·딜러 등) 제외
    const bw = w.match(/^(.+)[워와](?:서|도|야|요)?$/);
    // "-와"로 잇는 ㅂ 불규칙은 돕다 · 곱다 둘뿐이다 — 나머지 "…와"는 명사에 붙은 조사다 ("친구와"를 "친굽"으로 읽지 않는다)
    if (bw && (!/와(?:서|도|야|요)?$/.test(w) || /^(?:도|고)$/.test(bw[1]))) {
        const h = sylOf(bw[1].slice(-1));
        // "-워"는 "-우다" 움직씨의 이음꼴이기도 하다 ("싸워 · 배워 · 세워" → 싸우 · 배우 · 세우) — 아는 ㅂ 그림씨가 아니면 그 꼴을 먼저 낸다
        const bAdj = B_ADJ.has(bw[1]) || /(?:스러|로|다)$/.test(bw[1]);
        if (h && h.jong === 0 && /워(?:서|도|야|요)?$/.test(w) && !bAdj) light(`${bw[1]}우`);
        if (h && h.jong === 0 && h.jung !== 20) add(bw[1].slice(0, -1) + sylMake(h.cho, h.jung, 17));
    }
    // "-돼"는 되 + 어가 줄어든 꼴 ("안돼 · 잘돼서" → 안되 · 잘되)
    { const dwae = w.match(/^(.+)돼(?:서|도|야|요)?$/); if (dwae) light(`${dwae[1]}되`); }
    // 받침 뒤의 "-는"은 움직씨의 꾸밈꼴이다 ("먹는 · 웃는 · 읽는") — 받침 있는 이름씨에는 "은"이 붙는다. 지난 일 받침(ㅆ)과 "있 · 없"은 뺀다
    { const nn = w.match(/^(.+)는$/), j = nn && sylOf(nn[1].slice(-1)); if (j && j.jong > 0 && j.jong !== 8 && j.jong !== 20 && j.jong !== 4 && !/[없]$/.test(nn[1])) light(nn[1]); }
    const RL_LOAN = new Set(['달러', '컬러', '킬러', '딜러', '셀러', '롤러', '힐러', '필러', '쿨러', '텔러', '볼러', '스텔라', '빌라', '콜라', '벨라']);
    const rl = !RL_LOAN.has(w) && w.match(/^(.+)([러라])(?:서|도|야|요)?$/);
    if (rl) {
        const h = sylOf(rl[1].slice(-1));
        const yang = h && (h.jung === 0 || h.jung === 8); // ㅏ · ㅗ 양성모음은 '-라', 음성모음은 '-러'
        if (h && h.jong === 8 && (rl[2] === '라' ? yang : !yang)) light(rl[1].slice(0, -1) + sylMake(h.cho, h.jung, 0) + '르');
    }
    {
        const bare = w.replace(/(?:서|도|야|요)$/, '');
        // ㄷ 불규칙의 이제 · 이음 · 꾸밈꼴 ("걸어 · 걸어서 · 걸을 · 걸으면" → 걷, "들어" → 듣, "물어" → 묻, "깨달아" → 깨닫) — 지난 일 꼴에서만 풀던 것
        for (const [l, d] of D_FORMS) if (w.startsWith(l) && /^(?:어|아|으|을|은)/.test(w.slice(l.length)) && [...w.slice(l.length)].length <= 3) { add(d); add(l); }
        // ㅅ 불규칙 ("나아 · 나은 · 나으면" → 낫, "지어 · 지은" → 짓, "부어" → 붓, "이어" → 잇)
        for (const [o, x] of S_FORMS) if (bare === o + '아' || bare === o + '어' || (w.startsWith(o) && S_TAILS.has(w.slice(o.length)))) add(x);
        // ㅎ 불규칙 ("빨개 · 빨간" → 빨갛, "하얘 · 하얀" → 하얗, "이래 · 이런" → 이렇)
        if (H_FORMS.has(bare)) add(H_FORMS.get(bare)); else if (H_FORMS.has(w)) add(H_FORMS.get(w));
        // 한 글자 줄기의 줄어든 꼴 ("써 · 써서" → 쓰, "커" → 크, "꺼" → 끄, "와" → 오, "봐" → 보, "줘" → 주, "둬" → 두)
        if (ONE_FUSED.has(bare) && (bare !== w || !['와'].includes(w))) add(ONE_FUSED.get(bare));
        // 받침 없는 한 글자 줄기 + "-다" ("쓰다 · 크다 · 끄다")
        if (w.length === 2 && w[1] === '다' && ONE_OPEN_VERBS.has(w[0])) add(w[0]);
        // "-ㅂ니다 · -습니다" ("갑니다" → 가, "삽니다" → 사 · 살, "먹습니다" → 먹)
        const sp = w.match(/^(.+)습니[다까]$/), bp = !sp && w.match(/^(.+)니[다까]$/);
        if (sp) light(sp[1]);
        else if (bp) { const h = sylOf(bp[1].slice(-1)); if (h && h.jong === 17) { const r = bp[1].slice(0, -1) + sylMake(h.cho, h.jung); light(r); if (L_DROP.has(r)) add(L_DROP.get(r)); } }
    }
    {
        // 모음이 줄어든 이음꼴 ("다쳐서" → 다치, "마셔" → 마시, "가져" → 가지, "바꿔" → 바꾸, "나눠서" → 나누) — 지난 일 꼴에서만 풀던 것
        const fu = w.match(/^(.+)(?:서|도|야|요)?$/), body = w.replace(/(?:서|도|야|요)$/, '');
        const tail = body.slice(-1), tj = sylOf(tail);
        // 받침 없는 한 글자 뒤의 "-려"는 하려는 뜻의 어미다 ("보려 · 오려 · 주려"를 보리 · 오리 · 주리로 읽지 않는다) — 그 꼴의 움직씨는 아는 것만
        const ryeo = tail === '려' && [...body].length === 2 && sylOf(body[0])?.jong === 0 && !RYEO_VERBS.has(body);
        if (fu && [...body].length >= 2 && tj && tj.jong === 0 && !FUSE_NOUNS.has(body) && !/[하으]려$/.test(body) && !ryeo) {
            const to = { 6: 20, 14: 13, 9: 8 }[tj.jung];
            if (to !== undefined && FUSE_CHO.has(tail)) light(body.slice(0, -1) + sylMake(tj.cho, to));
            // ㅡ 탈락 ("아파" → 아프, "바빠서" → 바쁘, "슬퍼" → 슬프, "기뻐" → 기쁘, "배고파" → 배고프)
            if (EU_DROP.has(tail)) light(body.slice(0, -1) + sylMake(tj.cho, 18));
        }
        // ㅂ 불규칙 꾸밈꼴 ("추운 · 추울" → 춥, "무서운" → 무섭, "어려운" → 어렵, "가까운" → 가깝)
        // "-우다" 움직씨의 꾸밈꼴(세운 · 채운 · 깨운 · 싸운)과 외래어(다운 · 타운)가 같은 꼴이라, 아는 ㅂ 그림씨와 "-스럽 · -롭 · -답"만 푼다
        const bn = w.match(/^(.+)[운울]$/);
        if (bn && (B_ADJ.has(bn[1]) || ([...bn[1]].length >= 2 && /(?:스러|로|다)$/.test(bn[1])))) { const h = sylOf(bn[1].slice(-1)); if (h && h.jong === 0) add(bn[1].slice(0, -1) + sylMake(h.cho, h.jung, 17)); }
        // ㄹ 탈락 ("사는 · 아는 · 우는 · 만드는 · 파는" → 살 · 알 · 울 · 만들 · 팔) — 받침 없는 이름씨에 "는"이 붙은 것과 꼴이 같아, 자주 쓰는 ㄹ 용언만
        // "나는 · 주는 · 부는 · 다는 · 도는"처럼 이름씨 · 딴 움직씨에 "는"이 붙은 꼴로 훨씬 자주 쓰이는 것은 높임 어미에서만 푼다
        const rd = w.match(/^(.+?)(는|니|세요|시는|신|십니다)$/);
        if (rd && L_DROP.has(rd[1]) && !((rd[2] === '는' || rd[2] === '니' || rd[2] === '신') && L_DROP_SHY.has(rd[1]))) add(L_DROP.get(rd[1]));
    }
    // 맨 "-ㄴ다" ("지낸다" · "흥얼거린다" · "한다") 및 1~2음절 원형 "-다" ("걷다 · 듣다 · 돕다 · 짓다 · 붓다 · 열다 · 숨다")
    if (w.endsWith('다') && w.length >= 2) {
        const r = w.slice(0, -1), j = sylOf(r.slice(-1));
        if (j?.jong === 4) light(r.slice(0, -1) + sylMake(j.cho, j.jung));
        else if ([...r].length >= 2) { if (!(/니$/.test(r) && (/습니$/.test(r) || sylOf(r.slice(-2, -1))?.jong === 17))) light(r); }   // "-ㅂ니다 · -습니다"는 위에서 풀었다 ("삽니 · 먹습니"를 줄기로 내지 않는다)
        else if (j && j.jong > 0) add(r); // 1글자 받침 용언 원형("걷다"→걷, "듣다"→듣, "돕다"→돕, "짓다"→짓)
    }
    return [...out];
}

/*
 * 개념 묶음 — 임베딩 없이 "싸웠다 ↔ 다투었다", "노래 ↔ 자장가 · 흥얼거리다"를 잇는 작은 표. 낱말 축(어휘 점수)에만 "~c:묶음" 조각으로 들어간다.
 * 그 채팅에서 얼마나 흔한지로 무게가 매겨지므로, 매 장면 나오는 묶음(로맨스 채팅의 "사랑")은 무게가 저절로 0에 가깝다.
 * 줄기(조사 · 어미를 뗀 꼴)와 견준다: 한 글자 말은 그대로 같을 때만, 두 글자 이상은 그 말로 시작하면.
 * 뜻이 여럿인 말(차 · 살 · 배 · 안 · 화 · 주문 · 보수 · 구속 · 연고 · 중독 · 태우다, 일본어 割 · 打 · 走 · 看 · 手 · 心)은 넣지 않는다.
 * 일본어 · 중국어는 쪼갠 낱말(喧嘩 · 争吵)과 뜻이 좁은 한 글자(隠 · 逃 · 偷 · 哭)로 넣는다. 과장 표현에 잘 쓰이는 한 글자(死 · 碎)와 두 말에서 뜻이 갈리는 글자(欠)는 넣지 않는다.
 */
const CONCEPT_TERMS = {
    fight: ['싸우', '싸움', '다투', '다툼', '말다툼', '말싸움', '언쟁', '실랑이', '몸싸움', '시비', 'fight', 'argu', 'quarrel', '喧嘩', '口論', '争', '揉', '争吵', '吵架', '争执', '吵'],
    music: ['노래', '자장가', '흥얼', '콧노래', '멜로디', '선율', '가락', '휘파람', '연주', 'song', 'sang', '=hum', '=humming', '=hummed', 'lullab', 'melod', '歌', '子守唄', '鼻歌', 'メロディ', '演奏', '唱歌', '歌曲', '摇篮曲', '旋律', '=piano', '피아노', '바이올린', '=violin', '=guitar'],
    fond: ['좋아하', '짝사랑', '호감', '설레', '반하', '연모', '사모', '사랑하', 'crush', 'fond', '好き', '片思い', '惚', '喜欢', '暗恋', '心动', '动心'],
    dislike: ['싫어하', '미워하', '질색', '혐오', '꺼리', 'hate', 'dislik', 'loath', '嫌', '大嫌い', '讨厌', '厌恶', '憎'],
    debt: ['빚', '채무', '빌리', '갚', '외상', '이자', 'debt', 'owe', 'loan', '借金', '欠债', '欠钱', '债', '借钱'],
    fear: ['무섭', '무서워', '두렵', '두려', '공포', '겁', '악몽', '트라우마', 'afraid', 'fear', 'scare', 'terrif', 'nightmare', '怖', '恐怖', '怯', '悪夢', '害怕', '恐惧', '噩梦', '怕'],
    hurt: ['흉터', '상처', '다치', '부상', '화상', '=scar', '=scarred', 'wound', 'injur', 'hurt', '怪我', '火傷', '負傷', '受伤', '伤口', '伤疤', '烫伤'],
    drink: ['마시', '홍차', '커피', '우유', '음료', 'drink', 'tea', 'coffee', '飲', '喝'],
    alcohol: ['술', '소주', '맥주', '와인', '위스키', '막걸리', '칵테일', '회식', '술자리', '음주', '알코올', '과음', '숙취', '취하', '술을', '술이', '술은', '술도', '술만', 'alcohol', 'whiskey', 'whisky', 'beer', 'wine', 'liquor', 'vodka', 'drunk', 'お酒', '飲酒', '酔い', '酒', '喝酒', '醉'],
    dwell: ['지내', '머물', '머무르', '거처', '숙소', '묵', '살아', '살고', '살던', '살았', '살다', '이사', '거주', 'lodg', '=lived', 'reside', '住', '暮ら', '居住', '搬家'],
    gift: ['선물', '증표', 'gift', '贈', 'プレゼント', '礼物', '赠送'],
    vow: ['약속', '맹세', '서약', '다짐', '기약', 'promis', 'vow', '=swear', '=swore', '=sworn', 'oath', '約束', '誓', '约定', '承诺', '发誓'],
    secret: ['비밀', '숨기', '감추', '몰래', '들키', 'secret', 'hide', 'hid', 'conceal', '秘密', '隠', '内緒', '藏', '隐瞒', '偷偷'],
    lie: ['거짓말', '거짓', '속이', 'liar', 'lied', 'deceiv', '嘘', '騙', '撒谎', '谎', '骗'],
    death: ['죽', '죽음', '사망', '숨졌', '숨진', '목숨', 'die', 'dead', 'death', 'kill', '死ん', '亡くな', '去世', '死亡', '身亡', '遇害'],
    kiss: ['키스', '입맞추', '입맞춤', '뽀뽀', 'kiss', 'キス', '口づけ', '接吻', '亲吻', '吻'],
    cry: ['울', '눈물', '흐느끼', '훌쩍', 'cry', 'cried', '=tears', '=tearful', '=teary', 'sob', '泣', '涙', '哭', '眼泪', '流泪'],
    anger: ['화내', '화나', '분노', '짜증', '격분', 'angry', 'anger', 'furious', 'rage', '怒', '激怒', '生气', '愤怒', '发火'],
    part: ['떠나', '작별', '이별', '헤어지', 'farewell', 'goodbye', '別', 'さよなら', '告别', '离别', '分手'],
    meet: ['만나', '만남', '재회', '마주치', 'meet', 'met', 'reunit', '再会', '重逢', '相遇', '见面'],
    break: ['깨뜨리', '깨지', '깨져', '깨졌', '=부수', '=부숴', '부서지', '부서져', '망가지', '망가져', '박살', 'smash', 'shatter', 'break', 'broke', '壊', '砕', '破損', '割れ', '打碎', '摔碎', '打破', '砸'],
    seafood: ['해산물', '해물', '갑각류', '새우', '대하', '꽃게', '대게', '킹크랩', '조개', '오징어', '문어', '낙지', '전복', '가리비', '홍합', '랍스터', '바닷가재', '생선', '횟집', '어패류', '초밥', 'seafood', 'shellfish', 'shrimp', 'prawn', 'lobster', 'crab', 'clam', 'oyster', 'mussel', 'squid', 'octopus', '海鮮', '海老', 'エビ', '蟹', '牡蠣', '海鲜', '虾', '螃蟹', '龙虾', '扇贝'],
    caffeine: ['커피', '카페인', '에스프레소', '아메리카노', '라떼', '카푸치노', '모카', '원두', 'coffee', 'caffeine', 'espresso', 'americano', 'latte', 'コーヒー', 'カフェイン', '咖啡', '咖啡因'],
    cook: ['요리', '수프', '스튜', '국물', '끓이', '볶', '반찬', '레시피', 'cook', 'soup', 'stew', 'bake', '料理', '做饭', '煮', '汤'],
    vessel: ['돛단배', '범선', '선박', '보트', '요트', '나룻배', '함선', '군함', '갑판', '항해', '유람선', '여객선', '페리', '배멀미', '뱃멀미', 'boat', 'sail', 'vessel', 'ferry', 'cruise', 'seasick', 'フェリー', '船酔い', '遊覧船', '晕船', '渡轮'],
    escape: ['도망', '달아나', '도주', '탈출', '탈옥', '도피', '쫓기', 'flee', 'fled', 'escap', '逃', '脱出', '逃走', '逃跑', '逃脱'],
    sick: ['열병', '병들', '앓', '감기', '고열', '기침', '몸살', '병상', 'sick', 'fever', 'illness', '風邪', '病気', '咳', '发烧', '感冒', '生病', '咳嗽'],
    heal: ['치료', '치유', '붕대', '해독', '진찰', '처방', 'cure', 'bandag', 'medicin', '治療', '手当', '包帯', '看病', '治疗', '包扎', '绷带'],
    poison: ['독초', '독약', '독살', '맹독', '독침', 'poison', 'venom', 'toxin', '毒', '毒薬', '毒药', '下毒'],
    combat: ['결투', '전투', '교전', '습격', '매복', '검술', 'duel', 'battle', 'ambush', 'combat', '決闘', '戦闘', '襲撃', '决斗', '战斗', '袭击', '埋伏'],
    weapon: ['장검', '단검', '검집', '칼날', '단도', '목검', '화살', '권총', '총알', 'sword', 'dagger', 'blade', 'pistol', '剣', '短剣', '拳銃', '弓矢', '剑', '匕首', '手枪'],
    magic: ['마법', '마력', '저주', '결계', '마도서', '주술', 'magic', '=spell', '=spells', '=spellbook', 'curse', '魔法', '呪', '魔力', '結界', '诅咒', '咒语', '魔咒'],
    betray: ['배신', '배반', '밀고', '첩자', '스파이', '내통', 'betray', 'traitor', '裏切', 'スパイ', '背叛', '叛徒', '出卖'],
    forgive: ['사과하', '용서', '화해', '뉘우치', '참회', 'forgiv', 'apolog', 'reconcil', '謝', '許', '謝罪', '道歉', '原谅'],
    confess: ['고백', '청혼', '프로포즈', '구혼', 'confess', 'propos', '告白', 'プロポーズ', '求婚', '表白'],
    jealous: ['질투', '시기하', '샘내', '시샘', 'jealous', 'envy', 'enviou', '嫉妬', '妬', '嫉妒', '吃醋'],
    hug: ['포옹', '껴안', '끌어안', '안아주', 'embrace', 'hug', '抱', 'ハグ', '拥抱'],
    steal: ['훔치', '도둑', '소매치기', '절도', '약탈', 'steal', 'stole', 'thief', '盗', '泥棒', '偷', '小偷', '扒手'],
    prison: ['감옥', '감금', '결박', '수갑', '족쇄', '포박', '지하감옥', 'prison', 'captiv', 'shackl', '牢', '地下牢', '監禁', '投獄', '监狱', '地牢', '关押'],
    sleep: ['불면', '잠들', '선잠', '숙면', '졸리', '낮잠', 'insomnia', 'asleep', 'nap', '眠', '不眠', '昼寝', '失眠', '睡着', '午睡'],
    letter: ['편지', '서신', '쪽지', '전보', '봉투', '답장', '유서', '=envelope', '=envelop', '일기장', '=diary', '=letter', '=letters', '手紙', '日記', '封筒', '遺書', '信封', '日记', '书信', '遗书'],
    jewelry: ['=반지', '결혼반지', '약혼반지', '커플링', '은반지', '금반지', '목걸이', '팔찌', '귀걸이', '브로치', '펜던트', 'necklac', 'pendant', '=bracelet', '=earring', '指輪', 'ネックレス', '腕輪', '戒指', '项链', '手镯', '耳环'],
    money: ['금화', '은화', '동전', '지폐', '현상금', '몸값', '전당포', '흥정', '=coin', 'bounty', 'ransom', '월세', '전세금', '金貨', '賞金', '身代金', '家賃', '金币', '赏金', '赎金', '房租'],
    storm: ['천둥', '번개', '벼락', '폭풍', '태풍', '폭설', '우박', 'thunder', 'lightn', 'storm', '雷', '嵐', '台風', '吹雪', '暴风', '雷电', '闪电', '台风'],
    fire: ['화재', '불길', '불타', '불꽃', '모닥불', '캠프파이어', '불멍', '화염', '화로', '불씨', '=방화', '방화범', '잿더미', '전소', 'arson', '=blaze', 'campfire', 'bonfire', 'flame', '炎', '焚き火', '火事', '火焰', '篝火', '火灾', '=burn', '=burned', '=burnt', '화상'],
    water: ['수영', '익사', '잠수', '깊은물', '물속', '바닷가', '바다', '호수', '강물', 'swim', 'drown', '=dive', '泳', '溺', '游泳', '溺水'],
    height: ['고소공포', '전망대', '절벽', '낭떠러지', '추락', 'acrophobia', 'cliff', '=ledge', '高所', '崖', '悬崖'],
    allergy: ['알레르기', '알러지', '두드러기', 'allergy', 'allergic', 'hives', 'アレルギー', '过敏'],
    peach: ['복숭아', '백도', 'peach', '桃', '桃子'],
    nuts: ['땅콩', '견과', '아몬드', '호두', '피스타치오', '캐슈넛', 'peanut', 'almond', 'walnut', 'hazelnut', 'ピーナッツ', 'ナッツ', '花生', '坚果'],
    pollen: ['꽃가루', '화분증', '벚꽃', '개나리', '진달래', '꽃밭', 'pollen', 'sakura', '=blossom', '=blossoms', '花粉', '桜', '樱花'],
    dog: ['강아지', '반려견', '유기견', '애견', '멍멍', '견공', 'puppy', 'dog', 'hound', '犬', '子犬', '狗', '小狗'],
    cat: ['고양이', '길고양이', '길냥', '냥이', '반려묘', 'kitten', 'cat', '猫', '小猫'],
    bug: ['벌레', '곤충', '거미', '바퀴벌레', '나방', '지네', 'bug', 'insect', 'spider', 'cockroach', '虫', '蜘蛛', 'ゴキブリ', '虫子', '蟑螂'],
    enclosed: ['엘리베이터', '승강기', '폐소', '폐쇄', '밀실', '벽장', 'elevator', 'claustrophob', 'enclosed', 'エレベーター', '閉所', '密室', '电梯', '幽闭', '狭', '狭い', '狭窄', '密闭'],
    blood: ['선혈', '출혈', '유혈', '피투성이', '코피', '피가', '피를', '베였', '베여', 'blood', 'bleed', 'bled', 'hematophob', '血', '出血', '流血'],
    meat_veg: ['삼겹살', '스테이크', '소고기', '돼지고기', '갈비', '불고기', '육류', '채식', '비건', '베지테리언', 'steak', 'pork', 'beef', 'meat', 'vegan', 'vegetarian', '肉', 'ステーキ', '焼肉', 'ベジタリアン', '素食', '烤肉'],
    sweet: ['설탕', '시럽', '바닐라', '카라멜', '단맛', 'sugary', 'vanilla', 'caramel', 'バニラ', '香草'],   // '달콤 · sweet · 甘い · 甜'은 빼 둔다 — "달콤한 목소리 · sweetheart"처럼 맛이 아닌 데 더 자주 쓰인다
    dance: ['춤', '춤추', '무도회', '왈츠', '=연회', '연회장', 'dance', 'waltz', 'ballroom', '踊', 'ダンス', '舞踏会', '跳舞', '舞会', '华尔兹'],
    funeral: ['=무덤', '묘지', '묘비', '장례', '추모', '영정', '=tomb', '=tombstone', 'funeral', 'graveyard', '墓', '葬式', '葬儀', '墓地', '坟墓', '葬礼', '墓碑'],
    snow: ['눈사람', '눈보라', '한파', '동상', '눈싸움', '얼음판', 'snowman', 'blizzard', 'frostbite', 'snowfall', '雪', '吹雪', '下雪', '暴雪', '冻伤'],
    dark: ['정전', '암흑', '어둠', '캄캄', 'blackout', 'darkness', '停電', '暗闇', '停电', '黑暗'],
    picture: ['초상화', '스케치', '앨범', '액자', '사진첩', '카메라', 'portrait', 'sketch', '=photo', '=photos', 'photograph', '=camera', '写真', '肖像', '照片', '相机', '画像'],
    birthday: ['생일', '기념일', 'birthday', 'annivers', '誕生日', '記念日', '生日', '纪念日'],
    orphan: ['고아', '입양', '양부모', '양아버지', '양어머니', '친부', '친모', 'orphan', 'adopt', '孤児', '養子', '孤儿', '收养', '养父', '养母'],
    school: ['졸업', '입학', '전학', '기말', '중간고사', '교복', 'graduat', '=exam', '=exams', 'classroom', '卒業', '試験', '教室', '毕业', '考试', '校服'],
    scent: ['꽃다발', '장미', '향수', '향기', 'bouquet', 'perfume', '=scent', '=roses', '花束', '香水', '薔薇', '玫瑰', '香味'],
    smoke: ['담배', '흡연', '재떨이', '금연', 'cigar', '=smoking', 'ashtray', 'タバコ', '煙草', '喫煙', '抽烟', '香烟', '戒烟'],
    spicy: ['매콤', '고추', '떡볶이', '청양', '=spicy', 'chili', '辛', '辣', '辣椒'],
    pastry: ['쿠키', '디저트', '마카롱', '홍차', '찻잔', 'cookie', 'dessert', 'macaron', 'teacup', 'クッキー', '紅茶', '蛋糕', '红茶', '饼干'],
    tattoo: ['문신', '낙인', '타투', 'tattoo', '刺青', '入れ墨', '纹身', '烙印'],
    wedding: ['결혼', '약혼', '이혼', '임신', '신부', '신랑', 'wedding', 'engag', 'divorce', 'pregnan', '結婚', '婚約', '離婚', '妊娠', '结婚', '订婚', '离婚', '怀孕'],
    crime: ['살인', '수사', '증거', '범인', '용의자', '알리바이', 'murder', 'evidence', 'alibi', 'detective', '殺人', '証拠', '犯人', '容疑', '杀人', '证据', '凶手', '嫌疑'],
    travel: ['기차', '열차', '공항', '여권', '승강장', '비행기', '기차역', 'railway', 'airport', 'passport', '列車', '空港', '駅', '火车', '机场', '护照', '车站'],
};
const CONCEPT_EXACT = new Map(), CONCEPT_PREFIX = new Map();
for (const [key, terms] of Object.entries(CONCEPT_TERMS)) {
    for (const t of terms) {
        // "=낱말"은 그 낱말과 꼭 같을 때만 — 앞머리만 같은 딴 낱말(scar ↔ scarf · scared, 반지 ↔ 반지하, 무덤 ↔ 무덤덤)을 끌어오지 않게. 줄기를 미리 뽑아 넣으니 활용 · 복수는 그대로 잡힌다
        const exact = t.startsWith('='), w = exact ? t.slice(1) : t;
        const short = exact || [...w].length < 2 || /^[a-z]{1,3}$/.test(w);
        const bag = short ? CONCEPT_EXACT : CONCEPT_PREFIX, k = short ? w : w.slice(0, 2);
        if (!bag.has(k)) bag.set(k, []);
        bag.get(k).push(short ? key : [w, key]);
    }
}
/** 줄기 모음에 든 개념 묶음 조각 ("~c:fight" …) */
export function conceptTags(stems) {
    const out = new Set();
    for (const st of stems) {
        for (const key of CONCEPT_EXACT.get(st) || []) out.add(`~c:${key}`);
        for (const [t, key] of CONCEPT_PREFIX.get(st.slice(0, 2)) || []) if (st.startsWith(t)) out.add(`~c:${key}`);
    }
    return out;
}

// 표현의 처음이나 끝에 오면 안 되는 말 — 그 자체로는 아무 버릇도 아닌 대명사·접속어·흔한 서술어
const KO_STOP_HEADS = '그|그녀|그것|이것|저것|그들|우리|나|내|너|네|당신|자신|서로|모두|무엇|누구|어디|언제|여기|거기|저기|이|저|것|수|때|곳|중|안|속|위|앞|뒤|옆|말|일|더|또|다시|아직|이미|그리고|그러나|하지만|그런데|그래서|그러자|그때|그런|이런|저런|어떤|모든|마치|정말|아주|매우|너무|조금|잠시|이제|바로|다만|역시|혹은|또는|및|등|한|두|세';
const KO_STOP_RE = new RegExp(`^(?:${KO_STOP_HEADS})(?:은|는|이|가|을|를|의|에|에게|에서|도|만|와|과|로|으로|께|한테|처럼|보다|까지|부터|라고|이라고)?$`);
const KO_STOP_WORDS = new Set('했다 한다 하는 하고 하며 했고 했지만 하지 됐다 된다 되었다 되는 있다 있었다 있는 있던 있고 있을 없다 없었다 없는 없이 없을 같다 같았다 같은 같이 않았다 않는다 않고 않은 않을 것이다 것이었다 것처럼 이었다 였다 아니다 아니었다 아닌 말했다 보았다 봤다'.split(' '));
const EN_STOP_WORDS = new Set('the a an and or but of to in on at for with from by as is was were be been are it its his her he she they them their this that these those i you your my me we our not had has have do did does so then than there here when while if into out up down over just very would could should will can him himself herself which who what about before after again still even back more some one no all'.split(' '));
export const isStopWord = (w) => { const lw = String(w || '').toLowerCase(); return EN_STOP_WORDS.has(lw) || KO_STOP_WORDS.has(lw) || KO_STOP_RE.test(lw); };

/**
 * 여러 답변에 되풀이된 표현 찾기 — 모델이 자기 최근 답변을 보고 같은 말을 또 쓰는 고리의 재료.
 * 단어 1~4개짜리 조각을 "몇 개의 답변에 나왔는지"로 센다 (한 답변 안의 반복은 한 번).
 *  · 조사만 다른 꼴("입꼬리가 / 입꼬리를 미세하게")은 한 표현으로 묶고, 가장 많이 쓰인 꼴을 대표로 보여 준다 (forms에 나머지).
 *  · 대명사·접속어·흔한 서술어로 시작하거나 끝나는 조각, 인물 이름, 더 긴 표현에 그대로 든 짧은 조각은 뺀다.
 *  · 같은 횟수면 긴 표현이 위로 온다 — 길수록 우연이 아니라 버릇이다.
 */
/*
 * 채팅 말 단서 고르기 전용 — 한국어 낱말 하나가 이름씨(찾을 만한 말)인가, 용언 활용형인가 (사전 없이).
 * 회상의 낱말 축 · 벡터(verbStems · stemSet)는 건드리지 않는다. 조사는 받침과 맞을 때만 뗀다
 * ("바다 · 지도 · 사과 · 가을"의 끝 글자는 조사가 아니다 — 받침 없는 말 뒤의 '을 · 이 · 과'는 없는 꼴이다).
 */
const KO_CASE_MULTI = [
    ['에게서', 0], ['한테서', 0], ['으로부터', 1], ['이라고', 1], ['에서는', 0], ['에서도', 0], ['에게는', 0],
    ['까지는', 0], ['부터는', 0], ['에서', 0], ['에게', 0], ['한테', 0], ['께서', 0], ['으로', 3],
    ['에게도', 0], ['한테는', 0], ['한테도', 0], ['으로는', 3], ['으로도', 3], ['보다는', 0], ['에는', 0], ['에도', 0], ['에만', 0], ['에선', 0],
    ['와는', 2], ['과는', 1], ['와도', 2], ['과도', 1], ['로는', 2], ['로도', 2],
    ['까지', 0], ['부터', 0], ['처럼', 0], ['보다', 0], ['라고', 2], ['이랑', 1], ['하고', 0], ['마다', 0], ['이나', 1], ['라도', 2],
]; // 0 받침 무관 · 1 받침 있는 말 뒤 · 2 받침 없는 말 뒤 · 3 받침 있는 말 뒤(ㄹ 받침 제외)
const KO_KEEP_I_NOUN = /(?:고양이|호랑이|부엉이|거북이|어린이|목걸이|귀걸이|손잡이|떡볶이|개구리|꾀꼬리|원숭이|지팡이|곰팡이|달팽이|올챙이|지렁이|구렁이|몽둥이|주둥이|엉덩이|궁둥이|젊은이|늙은이|종이|놀이|먹이|깜빡이|옷걸이|책꽂이|재떨이|손톱깎이)$/;
const KO_TWO_I_NOUN = new Set(['종이', '길이', '높이', '깊이', '넓이', '놀이', '먹이', '벌이', '풀이', '살이', '맞이', '몰이']);
const KO_VERB_END_LONG = /(?:면서|려고|으려고|도록|지만|는데|더니|니까|으니까|거든|잖아|구나|더라|던가|던지|는지|을까|을지|다면|다며|다고|다는|다가|느라|려다|자마자|더라도|려니|는걸|는구나|는군|는대|는래)$/;
const KO_VERB_EU_END = /(?:으면|으니|으며|으나|으므로|을수록|으려)$/;
// 겹받침 · 용언에 흔한 받침 (ㄲ ㄳ ㄵ ㄶ ㄷ ㄺ ㄻ ㄼ ㄽ ㄾ ㄿ ㅀ ㅄ ㅆ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ)
const KO_JONG_VERB = new Set([2, 3, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 18, 20, 22, 23, 24, 25, 26, 27]);
const KO_PASSIVE_JI = /(?:어|아|여|워|해|서|너|라|겨|혀|려|켜|꺼|써|떠|퍼|커|세|되)(?:진|질|져|졌|지는|지고|지면|지며|지게|지다|지니)$/;
const KO_COMP_VERB = /(?:돌아|들어|올라|내려|지나|다가|따라|뛰어|걸어|달려|날아|찾아|받아|잡아|끌어|밀어|열어|닫아|집어|넘어|건너|바라|지켜|쳐다|빼앗|훔쳐|숨겨|감춰|빌려|건네|남겨|버려|찢어|깨뜨)(?:가|간|갈|갔|오|온|올|왔|보|본|볼|봤|주|준|줄|줬|두|둔|둘|뒀|놓|낸|낼|내|났|나|난|날|서|선|설|앉|들|든|지|진|질|버리|버린|버릴)(?:지|고|면|며|게|는|다|어|아|니|나|자)?$/;
const KO_B_IRREG_WO = /(?:어|아|여|거|서|러|두|외|괴|고|반|즐|그|부|까|무|가|새|따|귀|우|미|려|마)(?:워|워서|워도|워요|워하)$/;
const KO_B_IRREG_UN = /(?:거|서|러|두|외|괴|고|반|즐|그|까|새|려|마|가|다)(?:운|울)$/;
const KO_WO_LOAN = /(?:샤워|타워|파워|플라워|^가운|목욕가운|실내가운|타운|카운트다운|록다운|셧다운)$/; // "가운"은 그 낱말일 때만 — "차가운"은 형용사
const KO_HA_DO_END = /(?:하는|되는|하고|되고|하며|되며|하면|되면|하게|되게|하지|되지|된|될|스러운|스러워|스럽게|로운|로워|롭게|다운|다워|답게)$/;
const KO_GE_NOUN = /(?:가게|무게|집게|꽃게|대게|참게|털게)$/;
const KO_RIEUL_EO_NOUN = new Set(['활어', '발아']);
// 뒤 낱말이 매인 이름씨 그 자체(+ 조사)일 때만 — "어릴 때 · 갈 수 · 먹을 것". "등불 때문에 · 은반지를 건넸다"는 아님
const KO_ADNOM_NEXT = /^(?:때|적|것|거|걸|건|게|수|줄|듯|뿐|만큼|정도|뻔|채|리)(?:[은는이가을를도만에]|부터|까지|에도|에는|야|예요|이다|였다|이야|이었다|이지|처럼)?$/;
const KO_NEUN_STEM = /(?:하|되|오|가|주|두|보|쓰|치|타|자|서|나|지|쉬|뛰|피|끼|드|부|사|파|흐르|부르|모르|오르|내리|기다리|만드|흔들리|울리|떨리|열리|닫히|잡히|먹히|보이|들리|쓰이|놓이|쌓이|바뀌|남기|숨기|맡기|지키|다치|들키|태우|키우|배우|던지|버리|살리|알리|올리|돌리|불리|흘리|말리|달리|밀리|끌리|풀리|잘리|깔리|뚫리|걸리|팔리)는$/;
const koJong = (ch) => { const c = ch ? ch.charCodeAt(0) - 0xAC00 : -1; return c >= 0 && c < 11172 ? c % 28 : -1; };
const koCondOk = (j, cond) => cond === 0 || (cond === 1 && j > 0) || (cond === 2 && j === 0) || (cond === 3 && j > 0 && j !== 8);
/**
 * 매인 이름씨 앞의 꾸밈꼴에서 용언 줄기를 꺼낸다 — "깬 게 · 산 거 · 본 적 · 빌린 거 · 받은 거 · 먹을 수" (앞 낱말 · 뒤 낱말이 있어야 판단한다).
 * 받침 ㄴ · ㄹ을 떼거나(깬 → 깨, 빌린 → 빌리), 받침 있는 말 뒤 '은 · 을'을 뗀다(받은 → 받). 혼자 있는 "산 · 본"은 이름씨일 수 있어 보지 않는다
 */
const KO_DEP_NOUN = /^(?:게|거|것|걸|건|적|수|줄|데)(?:$|[은는이가을를도만에야요]|였|예)/;
export function adnominalStems(words) {
    const out = [];
    for (let i = 0; i + 1 < words.length; i++) {
        const w = words[i], next = words[i + 1];
        if (!/^[가-힣]{1,4}$/.test(w) || next.length > 4 || !KO_DEP_NOUN.test(next)) continue;
        const last = w[w.length - 1], j = koJong(last);
        if ((last === '은' || last === '을') && w.length >= 2 && koJong(w[w.length - 2]) > 0) { out.push(w.slice(0, -1)); continue; }
        if (j === 4 || j === 8) out.push(w.slice(0, -1) + String.fromCharCode(last.charCodeAt(0) - j));
    }
    return out;
}
/** 단서 고르기 전용: 한국어 낱말이 용언 활용형인가 (next: 바로 뒤 낱말 — "어릴 때") */
export function isKoCueVerb(word, next = '') {
    const w = String(word || '').toLowerCase();
    if (!/^[가-힣]{2,}$/.test(w)) return false;
    if (verbStems(w).length) return true;
    const len = w.length;
    if (KO_VERB_END_LONG.test(w)) return true;
    if (len >= 3 && KO_VERB_EU_END.test(w)) { const tail = w.match(KO_VERB_EU_END)[0]; if (koJong(w[len - tail.length - 1]) > 0) return true; }
    // 두 글자: 겹받침 · 용언에 흔한 받침 + 고/며/게/지/어/아 ("갖고 · 읽고 · 넓게 · 믿어" — "앞면 · 겉면"은 아님)
    if (len === 2 && /[고며게지어아]$/.test(w) && KO_JONG_VERB.has(koJong(w[0]))) return true;
    // ㄹ 받침 + 어/아 ("걸어 · 열어 · 울어 · 알아")
    if (!KO_RIEUL_EO_NOUN.has(w) && /^[가-힣][어아](?:서|도|야|요)?$/.test(w) && koJong(w[0]) === 8) return true;
    if (len >= 3 && KO_PASSIVE_JI.test(w)) return true; // 찢어진 · 부서진 · 사라진
    if (len >= 3 && KO_COMP_VERB.test(w)) return true; // 돌아가지 · 바라보는 · 찾아낸
    if (len >= 3 && !KO_WO_LOAN.test(w) && (KO_B_IRREG_WO.test(w) || KO_B_IRREG_UN.test(w))) return true; // 무서워 · 차가운
    if (len >= 3 && KO_HA_DO_END.test(w)) return true; // 조용하게 · 오래된
    if (len >= 3 && w.endsWith('게') && !KO_GE_NOUN.test(w)) return true; // 서툴게
    if (len >= 3 && w.endsWith('히')) return true; // 조용히 · 꼼꼼히 · 천천히 (어찌씨)
    // 받침 뒤 '-는'은 조사일 수 없다(조사는 '은') — 동사의 매김꼴 ("먹는 · 웃는")
    if (w.endsWith('는') && koJong(w[len - 2]) > 0) return true;
    if (len >= 3 && KO_NEUN_STEM.test(w)) return true; // 만드는 · 기다리는
    if (next && koJong(w[len - 1]) === 8 && KO_ADNOM_NEXT.test(String(next))) return true; // 어릴 때 · 갈 수
    return false;
}
// 두 글자 말의 끝 글자로 보는 용언 꼴 (이름씨와 모양이 같아 채팅의 쓰임으로 가린다)
const KO_TWO_JI = /^[진질졌져]$/;
const KO_TWO_IN = /^[인힌린긴친킨]$/;
const KO_TWO_WO = /^[워와]$/;
// 받침 뒤 '-어' 줄임꼴 ("옮겨 · 숨겨 · 잡혀 · 열려 · 맞춰 · 붙여" / "격려 · 참여")
const KO_TWO_EO = /^[겨혀려켜쳐춰여]$/;
// '-어' 꼴 뒤에 오는 보조 용언 ("꿰매 주었다 · 건네 두고 · 꺼내 놓았다 · 데려 가")
const KO_AUX_NEXT = /^(?:주[었어고며면니는던시셨세]|줬|준|줄|주$|두[었어고며면니는던]|뒀|둔|둘|두$|놓[았아고며]|놨|놔|버리|버렸|버린|버릴|보았|봤|드리|드렸|드린|있었|있다|있던|있는|있고|오[았고며]|왔|온다|가[고며]|갔|간다)/;
/** 단서 고르기 전용: 받침에 맞는 조사만 떼고 이름씨다움 점수를 준다 — null이면 단서로 쓰지 않는다 */
export function evalKoCue(word, next = '', { skipSet = null, softEnd = /(?:고|면|며|서|게|히|도록|지만|는데|려고)$/ } = {}) {
    const w = String(word || '').toLowerCase();
    if (!/^[가-힣]{2,}$/.test(w)) return null;
    if (isStopWord(w) || skipSet?.has(w) || isKoCueVerb(w, next)) return null;
    const len = w.length;
    for (const [p, cond] of KO_CASE_MULTI) {
        if (!w.endsWith(p)) continue;
        const r = w.slice(0, -p.length);
        if (!r || !koCondOk(koJong(r[r.length - 1]), cond)) continue;
        if (r.length < 2) return null; // 한 글자 말 + 조사("문에서 · 손으로")는 단서로 약하다
        if (isStopWord(r) || skipSet?.has(r) || isKoCueVerb(r, next)) return null;
        return { key: r, score: 2 };
    }
    const last = w[len - 1], prevJ = koJong(w[len - 2]);
    if (len >= 3) {
        const r = w.slice(0, -1);
        const isCase = ((last === '은' || last === '을' || last === '과') && prevJ > 0)
            || (last === '이' && prevJ > 0 && !KO_KEEP_I_NOUN.test(w))
            || ((last === '는' || last === '를' || last === '가' || last === '와' || last === '랑') && prevJ === 0)
            || (last === '로' && (prevJ === 0 || prevJ === 8))
            || last === '에' || last === '의' || last === '도' || last === '만';
        if (isCase) {
            if (isStopWord(r) || skipSet?.has(r) || isKoCueVerb(r, next)) return null;
            return { key: r, score: 2 };
        }
    } else {
        // 두 글자: 한 글자 말 + 조사("속에 · 손을 · 낡은 · 손이 · 실로")만 빼고, 두 글자 이름씨("지도 · 바다 · 사과 · 가을 · 종이")는 그대로
        if (last === '에') return null;
        if ((last === '은' || last === '을') && prevJ > 0) return null;
        if ((last === '는' || last === '를') && prevJ === 0) return null;
        if (last === '이' && prevJ > 0 && !KO_TWO_I_NOUN.has(w)) return null;
        if (last === '로' && prevJ === 8 && w !== '철로') return null;
        // '-어' 꼴 + 보조 용언("꿰매 주었다 · 건네 두고 · 꺼내 놓았다")은 용언이다
        if (koJong(last) === 0 && next && KO_AUX_NEXT.test(String(next))) return null;
        // 용언 꼴과 이름씨가 같은 모양인 두 글자 — 점수 -2: 채팅에서 조사와 함께 쓰인 적이 있어야 남는다 ("사진을 · 범인이 · 휴가를"):
        // 입음꼴 매김("깨진 · 터진" / "사진 · 지진"), 받침 뒤 입음꼴 매김("꺾인 · 닫힌 · 열린" / "범인 · 원인"),
        // ㅂ 불규칙("주워 · 누워" / "샤워 · 타워"), 받침 뒤 '-어' 줄임꼴("옮겨 · 잡혀" / "격려 · 참여"), 한 글자 말 + 조사 '가 · 와 · 랑 · 과'("피가 · 장과" / "화가 · 휴가 · 결과")
        if (KO_TWO_JI.test(last) || (prevJ > 0 && KO_TWO_IN.test(last)) || (prevJ === 0 && KO_TWO_WO.test(last))
            || (prevJ === 0 && (last === '가' || last === '와' || last === '랑')) || (prevJ > 0 && last === '과')
            || (prevJ > 0 && KO_TWO_EO.test(last))) return { key: w, score: -2 };
    }
    return { key: w, score: softEnd.test(w) ? -1 : 0 };
}

export function collectEchoPhrases(replies, { minShare = 0.2, minReplies = 3, max = 24, names = [] } = {}) {
    const docs = (replies || []).map(r => String(r ?? '')).filter(r => r.trim());
    if (docs.length < minReplies) return [];
    const need = Math.max(minReplies, Math.ceil(docs.length * minShare));
    const nameSet = new Set(names.map(n => String(n || '').toLowerCase()).filter(Boolean));
    // 성을 뗀 이름으로도 부른다 — 카드에 "차도겸"만 있고 별칭이 없어도 글 속의 "도겸은 · 도겸의"는 이름이다 ("도겸은 시온의"가 말버릇으로 잡히던 것)
    for (const n of [...nameSet]) if (/^[가-힣]{3}$/.test(n)) nameSet.add(n.slice(1));
    const isName = (w) => {
        const lw = w.toLowerCase();
        if (nameSet.has(lw)) return true;
        for (const n of nameSet) if (n.length >= 2 && lw.startsWith(n) && lw.length - n.length <= 2) return true; // 이름+조사
        return false;
    };
    const counts = new Map(); // 묶는 열쇠 → { forms: 꼴 → 답변 수, docs, words }
    for (const doc of docs) {
        const seen = new Set();
        const seenForm = new Set();
        for (const sentence of doc.split(/[\n.!?…。！？"“”「」『』]+/)) {
            // 띄어 쓰지 않는 일본어 · 중국어: 쉼표에서도 끊고 쪼갠 낱말을 붙여서 잇는다 (표현이 글 속 그대로의 꼴이 되게)
            const noSpace = isNoSpaceCjk(sentence) && !HAS_HANGUL.test(sentence); // 한국어 문장 속 긴 일본어 인용은 한국어 쪽을 띄어 쓴 대로 본다
            for (const clause of noSpace ? sentence.split(/[、，,；;：:]+/) : [sentence]) {
            const words = noSpace ? wordsOf(clause) : (clause.match(/[\p{L}\p{N}'’]+/gu) || []);
            for (let n = 1; n <= (noSpace ? 8 : 4); n++) {
                for (let i = 0; i + n <= words.length; i++) {
                    const slice = words.slice(i, i + n);
                    const phrase = slice.join(noSpace ? '' : ' ');
                    const letters = phrase.replace(/\s/g, '');
                    // 한 단어짜리는 충분히 길고 특징적일 때만 (조사·짧은 기능어 배제)
                    if (n === 1 && [...letters].length < 3) continue;
                    if (n === 1 && /^[a-z]+$/i.test(letters) && letters.length < 7) continue;
                    if ([...letters].length < 4) continue;
                    // 이름으로 시작하거나 끝나는 조각은 안쪽 조각이 대신 잡는다 ("아리아는 웃었다" → "웃었다")
                    if (isName(slice[0]) || isName(slice[n - 1])) continue;
                    if (isStopWord(slice[0]) || isStopWord(slice[n - 1])) continue;
                    // 기능어로 시작하는 조각은 빼고, 끝은 일본어 맺음(た · だ · る)이면 네 조각 이상일 때만 둔다 ("小さく息を呑んだ")
                    if (noSpace && (cjkStop(slice[0]) || (cjkStop(slice[n - 1]) && !(n >= 4 && /^[たださるう]$/.test(slice[n - 1]))))) continue;
                    // 한자 바로 뒤의 히라가나(送り仮名 — "小 · さく")로 시작하는 조각은 낱말 한가운데서 시작한 것이다
                    if (noSpace && i > 0 && /^\p{Script=Hiragana}+$/u.test(slice[0]) && /\p{Script=Han}$/u.test(words[i - 1])) continue;
                    const key = noSpace ? phrase : slice.map(phraseStem).join(' ');
                    let row = counts.get(key);
                    if (!row) { row = { key, forms: new Map(), docs: 0, words: n }; counts.set(key, row); }
                    if (!seen.has(key)) { seen.add(key); row.docs++; }
                    const form = phrase.toLowerCase();
                    if (!seenForm.has(form)) {
                        seenForm.add(form);
                        const f = row.forms.get(form);
                        if (f) f.docs++; else row.forms.set(form, { text: phrase, docs: 1 });
                    }
                }
            }
            }
        }
    }
    let rows = [...counts.values()].filter(r => r.docs >= need);
    // 조사만 붙은 이름씨 한 낱말("목소리가 · 눈동자를 · 손가락이")은 표현이 아니라 그냥 낱말이다 — 삼갈 표현에 넣을 수도 없다.
    // 그 낱말이 든 굳은 표현("목소리가 낮게 가라앉았다")은 여러 낱말 조각으로 따로 잡힌다. 풀이말 · 꾸밈말 한 낱말("움찔했다 · 천천히")은 그대로 둔다
    rows = rows.filter(r => !(r.words === 1 && /[가-힣]$/.test(r.key) && [...r.forms.values()].some(f => phraseStem(f.text) !== f.text.toLowerCase())));
    // 더 긴 표현이 거의 같은 횟수로 나오면 짧은 조각은 그 일부일 뿐이다
    rows.sort((a, b) => b.words - a.words || b.docs - a.docs);
    const kept = [];
    for (const r of rows) {
        const inner = ` ${r.key} `;
        // 띄어 쓰지 않는 말의 열쇠에는 빈칸이 없다 — 글자 그대로 들어 있는지로 본다
        const within = (k) => (HAS_CJK.test(r.key) && !/\s/.test(r.key) ? k.key.includes(r.key) : ` ${k.key} `.includes(inner));
        if (kept.some(k => within(k) && k.docs >= r.docs * 0.8)) continue;
        kept.push(r);
    }
    // 한 단어짜리는 흔한 낱말이 많이 걸리므로 문턱을 한 단계 더 높인다
    const strong = kept.filter(r => r.words > 1 || r.docs >= Math.max(need + 1, Math.ceil(docs.length * (minShare + 0.1))));
    const score = (r) => r.docs * (1 + 0.3 * (r.words - 1));
    strong.sort((a, b) => score(b) - score(a) || b.docs - a.docs || a.key.localeCompare(b.key));
    return strong.slice(0, max).map((r) => {
        const forms = [...r.forms.values()].sort((a, b) => b.docs - a.docs);
        return { phrase: forms[0].text, count: r.docs, total: docs.length, forms: forms.slice(0, 4).map(f => f.text) };
    });
}

export const TIC_TYPES = Object.freeze({ body: '몸짓', metaphor: '비유', filler: '군말', structure: '문장 틀', emotion: '감정 묘사', other: '그 밖' });

/**
 * 모델이 고른 말버릇을 읽는다. picks: 후보 번호(1부터), extra: 모델이 답변에서 따로 찾은 표현.
 * 따로 찾은 표현은 실제 답변 두 개 이상에 글자 그대로 있어야 받는다 (지어낸 표현 차단). 이름이 든 것은 받지 않는다.
 * 반환: { picks: Map(후보 자리 → { type, why }), extra: [{ phrase, count, total, forms, type, why }] }
 */
export function readTicPicks(obj, found, replies, { names = [], max = 8 } = {}) {
    const picks = new Map();
    const typeOf = (t) => (TIC_TYPES[String(t || '').toLowerCase()] ? String(t).toLowerCase() : 'other');
    const whyOf = (w) => String(w ?? '').replace(/\s+/g, ' ').trim().slice(0, 90);
    for (const p of listOf(firstOf(obj, 'picks', 'tics', 'selected'))) {
        const isObj = p && typeof p === 'object';
        const n = Number(isObj ? firstOf(p, 'n', 'id', 'index', 'no') : p);
        if (!Number.isInteger(n) || n < 1 || n > found.length || picks.has(n - 1)) continue;
        picks.set(n - 1, { type: typeOf(isObj ? p.type : ''), why: whyOf(isObj ? firstOf(p, 'why', 'reason') : '') });
    }
    const docs = (replies || []).map(r => String(r ?? '').toLowerCase());
    const nameList = names.map(n => String(n || '').toLowerCase()).filter(n => n.length >= 2);
    const have = new Set(found.flatMap(f => [f.phrase, ...(f.forms || [])]).map(x => x.toLowerCase()));
    const extra = [];
    for (const e of listOf(firstOf(obj, 'extra', 'more', 'added'))) {
        if (extra.length >= max) break;
        const isObj = e && typeof e === 'object';
        const phrase = String((isObj ? firstOf(e, 'phrase', 'text') : e) ?? '').replace(/\s+/g, ' ').trim();
        const lower = phrase.toLowerCase();
        if ([...phrase].length < 4 || phrase.length > 60 || have.has(lower)) continue;
        if (nameList.some(n => lower.split(' ').some(w => w.startsWith(n)))) continue;
        const count = docs.filter(d => d.includes(lower)).length;
        if (count < 2) continue;
        have.add(lower);
        extra.push({ phrase, count, total: docs.length, forms: [phrase], type: typeOf(isObj ? e.type : ''), why: whyOf(isObj ? firstOf(e, 'why', 'reason') : '') });
    }
    return { picks, extra };
}

/* ------------------------------------------------------------
 * 설정 세트
 * ------------------------------------------------------------ */

/**
 * 세트에 담지 않는 설정 — 모든 채팅 공통이어야 하는 것.
 * 켜기/끄기 스위치, API 키가 든 연결 설정, 임베딩(채팅마다 바뀌면 색인을 계속 다시 만든다),
 * 프롬프트와 개정 번호(업데이트 이전 로직이 관리), 계정 공통 서술 방식, 세트 자체.
 */
export const BUNDLE_EXCLUDED = Object.freeze([
    'enabled', 'customApi', 'embedApi', 'prompts', 'promptRev', 'promptOutdated', 'settingsRev',
    'defaultPerspective', 'bundles', 'bundleByOwner', 'activeBundle', 'bundleBase', 'noticed', 'uiPaper',
]);

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export function bundleFieldKeys(defaults) {
    return Object.keys(defaults).filter(k => !BUNDLE_EXCLUDED.includes(k));
}

/** 지금 설정에서 세트에 들어갈 값만 뽑는다 */
export function pickBundleValues(settings, defaults) {
    const out = {};
    for (const k of bundleFieldKeys(defaults)) if (settings[k] !== undefined) out[k] = clone(settings[k]);
    return out;
}

function applyValues(settings, values, defaults) {
    for (const k of bundleFieldKeys(defaults)) {
        if (values && values[k] !== undefined) settings[k] = clone(values[k]);
    }
}

/** 이 채팅에 적용할 세트 이름: 채팅에 붙인 것 → 캐릭터(그룹)에 붙인 것 → 없음 */
export function resolveBundleName(settings, { chatBundle = '', ownerKey = '' } = {}) {
    const bundles = settings.bundles || {};
    if (chatBundle && bundles[chatBundle]) return chatBundle;
    const owned = ownerKey ? settings.bundleByOwner?.[ownerKey] : '';
    return owned && bundles[owned] ? owned : '';
}

/**
 * 적용 중인 세트를 `name`으로 바꾼다 ('' = 기본 설정).
 * 살아 있는 설정 객체에는 항상 "지금 적용 중인 값"이 들어 있고, 세트가 적용된 동안의
 * 기본 설정은 `bundleBase`에 맡아 둔다. 그래서 설정 패널에서 바꾼 값은 저절로 적용 중인
 * 세트의 것이 되고, 기본 설정은 건드려지지 않는다.
 * 반환: 실제로 바뀌었는지 여부.
 */
export function switchBundle(settings, name, defaults) {
    if (!settings.bundles || typeof settings.bundles !== 'object') settings.bundles = {};
    const target = name && settings.bundles[name] ? name : '';
    const active = settings.activeBundle && settings.bundles[settings.activeBundle] ? settings.activeBundle : '';
    if (settings.activeBundle && !active) {
        // 적용 중이던 세트가 지워졌다 — 맡아 둔 기본 설정으로 돌아간다
        if (settings.bundleBase) applyValues(settings, settings.bundleBase, defaults);
        settings.bundleBase = null;
        settings.activeBundle = '';
    }
    if (active) settings.bundles[active] = pickBundleValues(settings, defaults); // 그동안 바꾼 값을 세트에 저장
    if (active === target) return false;
    if (active) {
        applyValues(settings, settings.bundleBase || {}, defaults);
        settings.bundleBase = null;
    }
    if (target) {
        settings.bundleBase = pickBundleValues(settings, defaults);
        applyValues(settings, settings.bundles[target], defaults);
    }
    settings.activeBundle = target;
    return true;
}

/** 지금 설정을 새 세트로 저장 (같은 이름이면 덮어쓴다) */
export function saveBundle(settings, name, defaults) {
    const clean = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!clean) return '';
    if (!settings.bundles || typeof settings.bundles !== 'object') settings.bundles = {};
    settings.bundles[clean] = pickBundleValues(settings, defaults);
    return clean;
}

export function deleteBundle(settings, name, defaults) {
    if (!settings.bundles?.[name]) return false;
    if (settings.activeBundle === name) switchBundle(settings, '', defaults);
    delete settings.bundles[name];
    for (const [owner, bound] of Object.entries(settings.bundleByOwner || {})) {
        if (bound === name) delete settings.bundleByOwner[owner];
    }
    return true;
}

/** 이름 바꾸기 — 캐릭터(그룹)에 붙인 것은 새 이름으로 따라간다 */
export function renameBundle(settings, from, to) {
    const clean = String(to ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!clean || clean === from || !settings.bundles?.[from] || settings.bundles[clean]) return '';
    settings.bundles[clean] = settings.bundles[from];
    delete settings.bundles[from];
    if (settings.activeBundle === from) settings.activeBundle = clean;
    for (const [owner, bound] of Object.entries(settings.bundleByOwner || {})) {
        if (bound === from) settings.bundleByOwner[owner] = clean;
    }
    return clean;
}

export function exportBundle(settings, name, defaults) {
    const values = settings.activeBundle === name ? pickBundleValues(settings, defaults) : settings.bundles?.[name];
    if (!values) return '';
    return JSON.stringify({ memoriaBundle: 1, name, values }, null, 2);
}

/** 세트 파일 읽기 — 아는 설정 키만, 기본값과 같은 종류의 값만 받는다 */
export function parseBundleFile(text, defaults) {
    let data;
    try { data = JSON.parse(String(text ?? '').replace(/^﻿/, '')); } catch { return null; }
    if (!data || data.memoriaBundle !== 1 || !data.values || typeof data.values !== 'object') return null;
    const values = {};
    for (const k of bundleFieldKeys(defaults)) {
        const v = data.values[k];
        if (v === undefined) continue;
        const d = defaults[k];
        const sameKind = d === null ? true : Array.isArray(d) ? Array.isArray(v) : typeof v === typeof d;
        if (sameKind) values[k] = clone(v);
    }
    const name = String(data.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return Object.keys(values).length ? { name: name || '가져온 세트', values } : null;
}

/* ------------------------------------------------------------
 * 고정 장부 (프롬프트 캐시)
 * ------------------------------------------------------------ */

/**
 * 얼려 둔 안정 구간과 지금의 안정 구간을 항목 단위로 비교한다.
 * entries: [{ id, sec, line }]
 * stillStands(e): 이번 목록에서는 빠졌지만 서고에 그대로 있는 줄인가 — true(얼려 둔 줄 그대로 맞다) · 글(그 줄이 지금은 이렇게 달라졌다) · 그 밖(정말 사라졌다).
 *   인물이 열 명 · 관계선이 여덟 줄을 넘는 대화에서 누가 장면에 들어오면 다른 줄이 상한에 밀려 이번 목록에서 빠진다.
 *   지워진 게 아니라 자리가 없었을 뿐이므로 얼려 둔 장부의 그 줄은 그대로 맞다 (그 때문에 장부를 새로 뜨지 않는다)
 * 반환: { changed: 바뀌었거나 새로 생긴 항목들, removed: 사라진 항목 수, held: 빠졌지만 그대로 둔 줄 수 }
 */
export function diffStableEntries(frozen, current, stillStands = null) {
    const before = new Map((frozen || []).map(e => [e.id, e]));
    const now = new Set();
    const changed = [];
    for (const e of current || []) {
        now.add(e.id);
        if (before.get(e.id)?.line !== e.line) changed.push(e);
    }
    let removed = 0, held = 0;
    for (const [id, e] of before) {
        if (now.has(id)) continue;
        const v = stillStands ? stillStands(e) : false;
        if (typeof v === 'string') { if (v !== e.line) changed.push({ ...e, line: v }); held++; }
        else if (v) held++;
        else removed++;
    }
    return { changed, removed, held };
}

/**
 * 얼려 둔 장부를 새로 떠야 하는가.
 * 사라진 항목은 "달라진 줄"로 표현할 수 없고, 달라진 줄이 너무 많으면 장부가 낡은 것이다.
 */
export function shouldRefreeze(freeze, { chatId, key, level, turn, diff, maxDelta = 14, maxTurns = 24 }) {
    if (!freeze || freeze.chatId !== chatId || freeze.key !== key) return 'new';
    if (level > freeze.level) return 'budget';
    if (diff.removed > 0) return 'removed';
    if (diff.changed.length > maxDelta) return 'drift';
    if (maxTurns > 0 && turn - freeze.turn >= maxTurns) return 'age';
    return '';
}

/* ------------------------------------------------------------
 * 사서 일지
 * ------------------------------------------------------------ */

export function createActivityLog(limit = 120) {
    const rows = [];
    return {
        add(kind, text, at = Date.now()) {
            const last = rows[rows.length - 1];
            // 같은 일이 연달아 일어나면 줄을 늘리지 않고 횟수만 센다
            if (last && last.kind === kind && last.text === text) { last.count = (last.count || 1) + 1; last.at = at; return last; }
            const row = { kind, text: String(text ?? ''), at, count: 1 };
            rows.push(row);
            if (rows.length > limit) rows.splice(0, rows.length - limit);
            return row;
        },
        list() { return [...rows].reverse(); },
        clear() { rows.length = 0; },
        get size() { return rows.length; },
    };
}

/* ------------------------------------------------------------
 * 함께 쓰면 기억이 두 번 들어가는 다른 확장
 * ------------------------------------------------------------ */

const RIVAL_PATTERNS = [
    [/messagesummarize|qvink/i, 'Qvink Memory (MessageSummarize)'],
    [/cairn/i, 'Cairn'],
    [/rememory/i, 'ReMemory'],
    [/memory-?books?/i, 'Memory Books'],
];

/** 켜져 있는 확장 이름 목록에서 다른 장기기억 확장을 찾는다 */
export function findRivalExtensions(names, disabled = []) {
    const off = new Set((disabled || []).map(String));
    const found = [];
    for (const raw of names || []) {
        const name = String(raw);
        if (off.has(name) || /memoria/i.test(name)) continue;
        const hit = RIVAL_PATTERNS.find(([rx]) => rx.test(name.replace(/^third-party\//, '')));
        if (hit && !found.includes(hit[1])) found.push(hit[1]);
    }
    return found;
}

/* ------------------------------------------------------------
 * 떡밥(미해결 서약) 관리 — 끝난 일이 "미해결"로 남아 계속 실리지 않게
 * ------------------------------------------------------------ */

/** 오래돼도 장부에서 밀려나지 않게 지킬 전환점: 이야기 탭에서 직접 고정한 것 (여섯까지). 반환: 턴 순서대로 */
export function keptMilestones(list) {
    return (list || []).filter(e => !!e?.pinned).sort((a, b) => (a.turnIndex || 0) - (b.turnIndex || 0)).slice(0, 6);
}

export const THREAD_KINDS = Object.freeze(['keep_unresolved', 'loose_end', 'foreshadow', 'feeling']);

/**
 * 요약 응답 끝의 "CLOSED: o2, o5" 줄을 떼어 낸다.
 * 요약을 만드는 호출이 그 구간을 통째로 읽으므로, 어떤 떡밥이 풀렸는지도 그때 함께 묻는다
 * (호출을 따로 쓰지 않는다). 반환: { text: 요약 본문, closed: 닫힌 꼬리표들 }
 */
export function splitClosedLine(raw) {
    const closed = [];
    const stale = [];
    const text = String(raw ?? '').replace(/^[ \t>*_#-]*CLOSED[*_ \t]*[:：](.*)$/gim, (m, rest) => {
        for (const tag of String(rest).toLowerCase().match(/\bo\d{1,2}\b/g) || []) if (!closed.includes(tag)) closed.push(tag);
        return '';
    }).replace(/^[ \t>*_#-]*STALE[*_ \t]*[:：](.*)$/gim, (m, rest) => {
        // "STALE: s2, m1" — 이 구간을 읽고 보니 더는 맞지 않는 상태·물건·기억 (같은 호출에 얹어 묻는다)
        for (const tag of String(rest).toLowerCase().match(/\b[smirp]\d{1,2}\b/g) || []) if (!stale.includes(tag)) stale.push(tag);
        return '';
    }).replace(/\n{3,}/g, '\n\n').trim();
    return { text, closed, stale };
}

/* ------------------------------------------------------------
 * 회상 쉬어가기 — 같은 기억이 매 턴 되풀이해 실리지 않게
 *
 * 장면이 비슷하게 이어지면 검색은 매번 같은 기억을 1등으로 올린다. 모델은 장부에 실린 것을
 * "지금 중요한 것"으로 읽으므로, 이미 지나간 물건이나 일화가 답변마다 다시 불려 나온다.
 * 직전 몇 번의 답변에 실렸던 기억은 점수를 깎아 다른 기억에게 자리를 내주게 한다.
 * 지우는 것이 아니라 순서만 미루는 것이라, 사용자가 그 일을 직접 꺼내면 그대로 올라온다.
 * ------------------------------------------------------------ */

/**
 * history: 최근 답변들에 실렸던 기억 id 묶음 [{ at, ids:[...] }] (오래된 것부터)
 * before: 이 메시지 번호보다 앞선 답변에 실린 것만 센다 — 지금 다시 쓰는 답변(스와이프·재생성)이
 *         스스로를 깎아 같은 입력에 다른 장부가 나가는 일을 막는다.
 * direct: 사용자의 입력이 이 기억을 직접 가리킨다 (이름·단서·낱말이 닿음) — 거의 깎지 않는다.
 * echoed: 최근 답변이 이미 이 기억을 써먹었다 — 한 번 더 깎는다 (또 꺼낼 이유가 없다).
 * 반환: 점수에 곱할 값 (0~1]
 */
export function recallRest(history, id, { before = Infinity, direct = false, echoed = false, span = 3, step = 0.72 } = {}) {
    let runs = 0;
    for (const h of (history || []).filter(h => (h?.at ?? -1) < before).slice(-span)) {
        if ((h.ids || []).includes(id)) runs++;
    }
    let factor = Math.pow(step, runs);
    // 쉬고 나면 곧바로 되살아나 같은 화제를 몇 턴마다 다시 꺼내게 하던 것 — 그보다 앞선 답들에서도 여러 번 실렸으면 조금 더 쉰다
    const earlier = (history || []).filter(h => (h?.at ?? -1) < before).slice(0, -span).filter(h => (h.ids || []).includes(id)).length;
    if (earlier >= 2) factor *= Math.pow(0.85, earlier - 1);
    if (echoed && runs) factor *= 0.7;
    return direct ? Math.max(factor, 0.9) : factor;
}

/** 회상 이력에 이번 답변을 적는다 — 같은 답변을 다시 쓴 것이면 갈아 끼운다. 반환: 새 이력 */
export function pushRecallHistory(history, at, ids, keep = 4) {
    const next = (history || []).filter(h => h.at < at);
    next.push({ at, ids: [...new Set(ids || [])] });
    return next.slice(-keep);
}

/** "끝났다"는 값 — 다 나았다·빈손·없음. 잠깐 알려 주면 충분하고, 계속 싣는 것은 자리 낭비다 */
const ENDED_VALUE_RE = /^(?:none|nothing|n\/?a|no (?:injur\w*|wounds?|longer [\w ]+)|uninjured|unharmed|healed|fully (?:healed|recovered)|recovered|hands? free|empty[- ]handed|normal|fine|calm|resolved|over|ended|gone|없음|없다|해당 ?없음|무사|멀쩡\S*|회복\S*|완치\S*|다 ?나\S*|빈손|맨손|정상|평소\S*|해소\S*|끝\S*)[.!。]?$/i;
export function isEndedValue(value) {
    return ENDED_VALUE_RE.test(String(value ?? '').trim());
}

/**
 * 오래 손대지 않은 떡밥을 잠재운다 (지우지 않는다 — 서고에 남고, 다시 언급되면 깨어난다).
 * 사용자가 직접 적은 것과 최우선(P1)은 건드리지 않는다. 반환: 잠재운 개수.
 */
export function sleepStaleThreads(locks, turnNow, after = 60, { daysSince = null, staleDays = 45 } = {}) {
    if (!(after > 0)) return 0;
    let slept = 0;
    for (const l of locks || []) {
        if (l.status !== 'active' || l.manual || !THREAD_KINDS.includes(l.kind)) continue;
        // 이야기 속으로 한 달 반 넘게 아무도 건드리지 않은 떡밥은 턴 수와 상관없이 재운다 (최우선도 — 다시 언급되면 깨어난다). 건너뛴 직후 몇 턴은 기다린다
        const old = typeof daysSince === 'function' && daysSince(l) >= staleDays && turnNow - threadTouched(l) >= 6;
        if (!old && ((l.priority ?? 2) <= 1 || turnNow - threadTouched(l) < after)) continue;
        l.status = 'dormant';
        l.sleptTurn = turnNow;
        slept++;
    }
    return slept;
}

/**
 * 이번 턴에 실을 서약 고르기.
 * 비밀·동의 경계·세계 제약처럼 늘 지켜야 하는 것은 그대로 싣고, 떡밥은 지금 장면과 닿아 있거나
 * 최근 것이거나 최우선일 때만 싣는다 — 무관한 옛 떡밥이 매 턴 자리를 차지하면 모델이 억지로 꺼낸다.
 * overlap(a, b): 두 글의 겹침(0~1)
 */
export function pickPledges(locks, { turnNow = 0, sceneText = '', overlap = () => 0, cap = 8, threadCap = 4, fresh = 24, daysSince = null, staleDays = 30 } = {}) {
    const active = (locks || []).filter(l => l.status === 'active').sort((a, b) => (a.priority ?? 2) - (b.priority ?? 2));
    const sceneLow = String(sceneText || '').toLowerCase();
    const standing = active.filter(l => !THREAD_KINDS.includes(l.kind));
    const threads = active.filter(l => THREAD_KINDS.includes(l.kind)).map((l) => {
        const age = turnNow - threadTouched(l);
        // 요약 언어로 적힌 서약은 채팅 말 단서(cues)로도 장면과 견준다 — 영어 서약이 한국어 장면에 다시 나온 떡밥을 못 알아보던 것.
        // 단서는 낱말이라 장면에 조사가 붙어 나온다("편지를") — 장면 글에 든 단서가 둘 이상이면 그 비율로 (넷 중 둘이면 0.5)
        const cueHits = sceneText ? (l.cues || []).filter(c => sceneLow.includes(String(c).toLowerCase())).length : 0;
        const near = sceneText ? Math.max(overlap(`${l.summary} ${l.latest?.text || ''}`, sceneText), cueHits >= 2 ? Math.min(1, cueHits / Math.min(4, l.cues.length)) : 0) : 0;
        // 이야기 속 시간이 크게 흐른 뒤(몇 달 건너뛰기)의 떡밥은 턴으로는 가까워도 낡았다 — "일요일까지 찾아내야" · "4번 방의 괴물에게서 살아남아야"가
        // 석 달 뒤 장면에 최우선으로 실렸다. 그만큼 지난 떡밥은 장면이 다시 꺼낼 때만 싣는다
        const old = typeof daysSince === 'function' && daysSince(l) >= staleDays;
        const keep = old ? near >= 0.34 : ((l.priority ?? 2) <= 1 || age <= fresh || near >= 0.34);
        return { l, keep, rank: ((l.priority ?? 2) <= 1 && !old ? 2 : 0) + near * 2 + (old ? 0 : Math.max(0, 1 - age / 80)) };
    }).filter(x => x.keep).sort((a, b) => b.rank - a.rank).slice(0, threadCap).map(x => x.l);
    return [...standing, ...threads].sort((a, b) => (a.priority ?? 2) - (b.priority ?? 2)).slice(0, cap);
}

/** 요약 레코드에서 OPEN 줄을 뗀다 — 옛 요약의 "미해결"은 그 뒤에 풀렸을 수 있고, 지금의 미해결은 서약이 추적한다 */
export function stripOpenLines(text) {
    const out = [];
    let skipping = false;
    for (const line of String(text ?? '').split('\n')) {
        if (/^\s*OPEN\s*[:：]/i.test(line)) { skipping = true; continue; }
        if (skipping && /^\s*(?:WHEN|PLOT|SHIFTS)\s*[:：]/i.test(line)) skipping = false;
        if (!skipping) out.push(line);
    }
    return out.join('\n').trim();
}

/* ------------------------------------------------------------
 * 요약 속 숫자 검수 — 원문에 없는 숫자는 지어낸 것이다
 *
 * 요약이 틀리는 자리는 대개 숫자다: 날짜, 금액, 나이, 횟수. 문장은 그럴듯한데 숫자만 바뀌어 있으면
 * 사람도 모델도 알아채지 못하고, 그 뒤로는 그 숫자가 사실이 된다. 숫자는 글자 그대로 견줄 수 있으므로
 * 모델을 다시 부르지 않고도 가려낼 수 있다.
 * ------------------------------------------------------------ */

/** text에 나오는 숫자 가운데 source 어디에도 없는 것 (쉼표는 무시: 1,200 = 1200) */
// 한자 숫자 (열 이상, 단위 글자가 있을 때만 — "十分 · 万一 · 一般"은 숫자가 아니다)
const CJK_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CJK_NUM_SKIP = /^(?:十分|万一|萬一|十字|一般|一定|一切|一生|一度|百分|千万|千萬)$/;
function cjkNumber(s) {
    if (CJK_NUM_SKIP.test(s)) return null;
    let total = 0, cur = 0, unit = false;
    for (const ch of s) {
        if (CJK_DIGIT[ch] !== undefined) { cur = CJK_DIGIT[ch]; continue; }
        const u = ch === '十' ? 10 : ch === '百' ? 100 : ch === '千' ? 1000 : (ch === '万' || ch === '萬') ? 10000 : 0;
        if (!u) return null;
        unit = true;
        if (u === 10000) { total = (total + cur) * 10000; cur = 0; } else { total += (cur || 1) * u; cur = 0; }
    }
    total += cur;
    return unit && total >= 10 ? String(total) : null;
}
export function ungroundedFigures(text, source) {
    // 전각 숫자(３０)는 반각으로, 한자 숫자(三十)는 아라비아 숫자로 세어 견준다
    const digits = (t) => {
        const s = String(t ?? '').normalize('NFKC');
        const out = s.replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(?:\.\d+)?/g) || [];
        for (const m of s.match(/[零〇一二两兩三四五六七八九十百千万萬]{2,}/g) || []) { const v = cjkNumber(m); if (v) out.push(v); }
        // 한글로 적은 수("오백만 원")도 숫자로 세어 견준다 — 원문이 한글로 적은 수를 요약이 숫자로 옮긴 것은 지어낸 숫자가 아니다
        for (const f of koNumberForms(s)) { const d = f.match(/\d+/); if (d) out.push(d[0]); }
        return out;
    };
    const have = new Set(digits(source));
    // 한 자리 숫자는 세어서 적은 것일 수 있다("두 사람" → "2명") — 두 자리 이상과 소수만 본다
    return [...new Set(digits(text))].filter(n => n.length >= 2 && !have.has(n));
}

/* ------------------------------------------------------------
 * 쓴 만큼 보기 — 기억을 쌓는 데 오늘 얼마나 썼는지
 *
 * 기억 확장의 비용은 눈에 안 보이는 곳에서 나간다. 어떤 작업이 몇 번 불렸고 얼마나 읽고 썼는지를
 * 날짜별로 세어 두면, 묶어 기록이나 작업별 모델 같은 설정이 실제로 효과가 있었는지 볼 수 있다.
 * 토큰 수는 글자 수로 어림한다 (한글·한자·가나는 글자당 약 1토큰, 그 밖은 4글자당 1토큰).
 * ------------------------------------------------------------ */

export function roughTokens(text) {
    const s = String(text ?? '');
    const wide = (s.match(/[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
    return Math.round(wide + (s.length - wide) / 4);
}

/** usage: { day, tasks: { record: { calls, in, out }, ... } } — 날짜가 바뀌면 새로 센다. 반환: 갱신된 usage */
export function tallyUsage(usage, task, input, output, day) {
    const next = usage && usage.day === day ? usage : { day, tasks: {} };
    const row = next.tasks[task] || (next.tasks[task] = { calls: 0, in: 0, out: 0 });
    row.calls += 1;
    row.in += roughTokens(input);
    row.out += roughTokens(output);
    return next;
}

export function usageTotals(usage) {
    const rows = Object.entries(usage?.tasks || {});
    return rows.reduce((a, [, r]) => ({ calls: a.calls + r.calls, in: a.in + r.in, out: a.out + r.out }), { calls: 0, in: 0, out: 0 });
}

/* ------------------------------------------------------------
 * 근거 확인 — 닫거나 물릴 때는 장면 속 글귀를 대야 한다
 *
 * 서약을 닫고 기억을 물리는 일은 되돌리기 전까지 그 일을 장부에서 지운다. 사서가 짐작으로 닫으면
 * 아직 살아 있는 떡밥이 사라진다. 그래서 장면에서 그대로 옮긴 짧은 글귀를 함께 받고, 그 글귀가
 * 실제로 원문에 있는지 글자로 확인한다. 말끝을 흐린 판정("아직", "거의", "~인 듯")도 받지 않는다.
 * ------------------------------------------------------------ */

const squashText = (t) => String(t ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

/** phrase가 source 안에 글자 그대로 있는가 (띄어쓰기·문장부호·따옴표는 무시). 너무 짧은 글귀는 근거가 못 된다 */
export function groundedIn(phrase, source, min = 4) {
    const p = squashText(phrase);
    return p.length >= min && squashText(source).includes(p);
}

const HEDGE_RE = /(아직|거의|일부|반쯤|부분적|것 ?같|듯(?:하|싶|이|$)|모양이|지도 모른|려고 ?(?:했|한다|함)|하려|기로 ?(?:했|함)|\bnot yet\b|\balmost\b|\bnearly\b|\bpartly\b|\bpartially\b|\bseems?\b|\bappears? to\b|\bmight\b|\bmay\b|\bprobably\b|\bplans? to\b|\babout to\b|\bgoing to\b|まだ|ほぼ|ほとんど|一部|半分|たぶん|多分|おそらく|恐らく|かもしれな|かも知れな|ようだ|らしい|みたい|つもり|しようと|しかけ|还没|尚未|几乎|差点|一半|大概|也许|(?:^|[^不])可能|好像|似乎|仿佛|打算|正要|快要)/i;
/** 끝났다고 말하면서 말끝을 흐리는가 — 그런 판정으로는 닫지 않는다 */
export function soundsHedged(text) {
    return HEDGE_RE.test(String(text ?? ''));
}

/* ------------------------------------------------------------
 * 떡밥이 마지막으로 언급된 때
 *
 * 오래 진전 없는 떡밥은 잠재운다. 그런데 "진전"을 사서가 그 떡밥을 다시 적은 때로만 재면,
 * 이야기 속에서 계속 오가는 떡밥도 사서가 다시 적지 않았다는 이유로 잠들어 버린다.
 * 매 기록마다 새 턴 요약과 떡밥을 견주어, 언급된 떡밥은 "마지막으로 본 턴"을 새로 적고
 * 잠들어 있었으면 깨운다. 모델을 부르지 않는다.
 * ------------------------------------------------------------ */

const PARTICLE_TAIL = /(으로부터|이라는|이라고|에게서|한테서|이란|으로서|으로써|에서는|에서도|에게는|까지는|부터는|이라도|처럼|보다|까지|부터|에서|에게|한테|께서|으로|이랑|하고|이나|라도|은|는|이|가|을|를|에|의|로|과|와|도|만|랑)$/;

/** 견줄 낱말들 — 한국어는 붙은 조사를 떼고, 로마자는 짧은 낱말을 뺀다 */
export function contentWords(text) {
    const out = new Set();
    for (const raw of wordsOf(text)) {
        // 로마자: 세 글자부터(map · run · key), 기능어는 빼고, 굴절을 뗀 꼴도 함께
        if (/^[a-z0-9]+$/.test(raw)) {
            if (raw.length >= 3 && !EN_STOP.has(raw)) { out.add(raw); for (const st of enStems(raw)) if (!EN_STOP.has(st)) out.add(st); }
            continue;
        }
        if (/^\d+$/.test(raw)) continue;
        // 일본어 · 중국어: 기능어를 빼고, 한자는 한 글자 내용어(船 · 傘 · 藏)도 남긴다. 가나는 두 글자 이상
        if (HAS_CJK.test(raw) && !HAS_HANGUL.test(raw)) {
            if (cjkStop(raw)) continue;
            if (/\p{Script=Han}/u.test(raw) || [...raw].length >= 2) out.add(raw);
            for (const js of jaStems(raw)) if (!cjkStop(js)) out.add(js);
            continue;
        }
        const stem = raw.length >= 3 ? raw.replace(PARTICLE_TAIL, '') : raw;
        if (stem.length >= 2) out.add(stem);
    }
    return out;
}

/** text가 이 떡밥을 다루는가 — 떡밥의 낱말 가운데 둘 이상, 그리고 절반 이상이 글에 있어야 한다 */
export function mentionsThread(threadText, text) {
    const words = [...contentWords(threadText)];
    if (words.length < 2) return false;
    const hay = String(text ?? '').toLowerCase();
    const hits = words.filter(w => hay.includes(w)).length;
    return hits >= 2 && hits / words.length >= 0.5;
}

/**
 * 이번 기록에서 언급된 떡밥에 "본 턴"을 적고, 잠든 떡밥은 깨운다. 되돌리기용으로 이전 값을 남긴다.
 * 반환: { seen, woke }
 */
export function noteThreadSightings(locks, text, turn) {
    let seen = 0;
    let woke = 0;
    if (!String(text ?? '').trim()) return { seen, woke };
    for (const l of locks || []) {
        if (!THREAD_KINDS.includes(l.kind) || !['active', 'dormant'].includes(l.status)) continue;
        if (!mentionsThread(`${l.summary} ${l.latest?.text || ''}`, text)) continue;
        if (l.seenTurn !== turn) { l.seenPrev = l.seenTurn ?? null; l.seenTurn = turn; seen++; }
        if (l.status === 'dormant') { l.status = 'active'; l.wokeTurn = turn; woke++; }
    }
    return { seen, woke };
}

/** 떡밥이 마지막으로 움직인 턴 — 다시 적힌 때, 언급된 때, "지금"이 바뀐 때 가운데 가장 늦은 것 */
export function threadTouched(l) {
    return Math.max(l?.turnIndex || 0, l?.seenTurn || 0, l?.latest?.turn || 0);
}

/* ------------------------------------------------------------
 * 드문 낱말 회상
 *
 * "그 나침반 아직 있어?"의 "나침반"처럼 서고 전체에서 몇 번 안 나오는 낱말은, 그 낱말이 든 기억을
 * 가리키는 아주 강한 단서다. 흔한 낱말(이름, "오늘", "말했다")은 아무것도 가리키지 않는다.
 * 기억마다 그 낱말이 몇 개의 기억에 나오는지 세어, 드문 낱말이 닿은 기억을 끌어올린다.
 * ------------------------------------------------------------ */

/**
 * queryText의 낱말 가운데 docs(기억 색인 글, 소문자) 몇 개에만 나오는 드문 것들. 반환: [{ word, idf }]
 * share: 전체의 이 비율 이하에 나와야 드물다 (최소 1개). 기억이 적으면(8개 미만) 드물다는 말이 의미가 없어 빈 배열.
 */
// 어느 이야기에나 나오는 한국어 말 — 서고에 한두 번만 나왔다고 드문 낱말로 치면 "같이 갈래?"가 "같이"가 든 아무 기억이나 끌어온다
const KO_COMMON = new Set(['같이', '함께', '오늘', '내일', '어제', '지금', '방금', '아까', '이따', '나중', '요즘', '그냥', '진짜', '정말', '너무', '조금', '많이', '다시', '계속', '바로', '먼저', '혹시', '아마',
    '우리', '저희', '여기', '거기', '저기', '이거', '그거', '저거', '이번', '다음', '한번', '하나', '어디', '언제', '누구', '무엇', '어떻게', '그리고', '그런데', '근데', '그래서', '하지만', '때문', '정도', '경우', '이제', '아직', '벌써', '자꾸', '가끔', '항상', '모두', '전부', '각자', '서로', '역시', '별로', '완전', '약간', '되게', '엄청',
    // 말끝 · 되묻는 말
    '거야', '거지', '거니', '건가', '건데', '걸까', '거였', '거라', '뭐야', '뭐지', '뭔가', '뭐였', '뭔데', '말이야', '말인데', '있잖아', '그게', '이게', '저게', '기억나', '기억해', '알려줘', '어때', '어땠', '그랬', '했더라', '였더라', '이었지', '였지', '했지']);
export function koCommon(w) { return KO_COMMON.has(w); }
export function rareQueryWords(queryText, docs, { share = 0.05, minDocs = 8 } = {}) {
    const n = docs.length;
    if (n < minDocs) return [];
    // 작은 서고(스무 개 남짓)에서도 두 기억에만 나오는 낱말은 드문 낱말이다 — 5%로만 자르면 예순 개가 되기 전에는 한 기억에만 나오는 낱말만 남는다
    const limit = Math.max(n >= 20 ? 2 : 1, Math.floor(n * share));
    const out = [];
    for (const raw of contentWords(queryText)) {
        if (KO_COMMON.has(raw) || EN_STOP.has(raw)) continue;
        // 높임 "님"을 붙여 부른 말("편집장님 · 선배님")은 기록에 "편집장 · 선배"로 적혀 있다 — 붙인 꼴로 없으면 뗀 꼴로 센다
        const bare = /^[가-힣]{3,}님$/.test(raw) ? raw.slice(0, -1) : '';
        for (const word of bare ? [raw, bare] : [raw]) {
            let df = 0;
            // 짧은 로마자 낱말은 낱말로 설 때만 센다 — "tea"를 "instead · steady · tears" 속에서 세면 드문 낱말이 흔한 낱말로 보여 빠진다
            const whole = /^[a-z]{2,5}$/.test(word) ? new RegExp(`(?<![a-z])${word}(?:s|es|ed|ing)?(?![a-z])`) : null;
            for (const d of docs) { if ((whole ? whole.test(d) : d.includes(word)) && ++df > limit) break; }
            if (df >= 1 && df <= limit) { out.push({ word, idf: Math.log((n + 1) / df) }); break; }
            if (df > limit) break;
        }
    }
    return out;
}

/* ------------------------------------------------------------
 * 어긋난 기록 찾기 — 같은 사람에 대해 서로 다른 말을 하는 기록
 *
 * 캐논·상태·인물 카드·사실 기억은 따로 쌓이므로, "키 170cm"와 "키 165cm", "술을 마신다"와
 * "술을 마시지 않는다"가 함께 서고에 남아 둘 다 AI에게 갈 수 있다. 모델을 부르지 않고 글자로 찾는다.
 * 찾은 것은 고치지 않고 보여 주기만 한다 — 어느 쪽이 맞는지는 사용자가 고른다.
 * ------------------------------------------------------------ */

/* 한 사람에게 값이 하나뿐인 잣대 — 다르면 둘 중 하나는 틀렸다 */
const MEASURES = [
    ['age', /(\d{1,3})\s*(?:살|세(?!기)|years?[ -]old|y\/o|yo\b)/gi],
    ['height', /(\d{2,3}(?:\.\d)?)\s*(?:cm|센티(?:미터)?)/gi],
    ['weight', /(\d{2,3}(?:\.\d)?)\s*(?:kg|킬로(?:그램)?)/gi],
];
export function measuresIn(text) {
    const out = {};
    for (const [kind, re] of MEASURES) {
        for (const m of String(text ?? '').matchAll(re)) (out[kind] ||= new Set()).add(String(Number(m[1])));
    }
    return out;
}

const NEGATION_RE = /((?:^|\s)못(?:\s|[하한해했할])|\S지\s?못|않|없|아니|안\s|\bnot\b|n't\b|\bnever\b|\bno longer\b|\bcannot\b|\bwithout\b)/i;
export function negated(text) {
    return NEGATION_RE.test(String(text ?? ''));
}

/** 부정하는 말을 뗀다 — "마시지 않는다" → "마시", "cannot swim" → "swim" */
export function stripNegation(text) {
    return String(text ?? '')
        .replace(/\s*지\s*(?:않|못)\S*/g, '')
        .replace(/(^|\s)(?:안|못)\s+/g, '$1')
        .replace(/\s*(?:않|못[하한해했할]|없|아니)\S*/g, '')
        .replace(/\b(?:can't|cannot|won't|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|not|never|no longer)\b/gi, ' ')
        .replace(/n't\b/gi, '');
}

const bigramsOf = (text, drop) => {
    let s = String(text ?? '').toLowerCase();
    for (const d of drop) if (d) s = s.split(d).join(' ');
    s = s.replace(/[^\p{L}\p{N}]+/gu, '');
    const g = new Set();
    for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2));
    return g;
};

/**
 * claims: [{ key, about, text, turn }] — about은 그 기록이 다루는 사람(정식 이름 키).
 * names: 견줄 때 빼고 볼 이름들(모든 기록에 나오므로 겹쳐도 아무 뜻이 없다). ignore: 사용자가 "둘 다 맞음"으로 넘긴 쌍.
 * 반환: [{ a, b, why }] — why: 'age' | 'height' | 'weight' | 'negation'
 */
export function findConflicts(claims, { names = [], ignore = [], perGroup = 60 } = {}) {
    const skip = new Set(ignore);
    const drop = [...new Set(names.map(n => String(n).toLowerCase()).filter(n => n.length >= 2))].sort((a, b) => b.length - a.length);
    const groups = new Map();
    for (const c of claims || []) {
        if (!c?.about || !String(c.text ?? '').trim()) continue;
        if (!groups.has(c.about)) groups.set(c.about, []);
        groups.get(c.about).push(c);
    }
    const out = [];
    const seen = new Set();
    for (const list of groups.values()) {
        const recent = list.sort((x, y) => (y.turn || 0) - (x.turn || 0)).slice(0, perGroup)
            .map(c => ({ c, m: measuresIn(c.text), neg: negated(c.text), g: bigramsOf(c.text, drop) }));
        for (let i = 0; i < recent.length; i++) {
            for (let j = i + 1; j < recent.length; j++) {
                const A = recent[i], B = recent[j];
                if (A.c.key === B.c.key) continue;
                const pair = [A.c.key, B.c.key].sort().join('|');
                if (skip.has(pair) || seen.has(pair)) continue;
                let why = '';
                for (const kind of ['age', 'height', 'weight']) {
                    const a = A.m[kind], b = B.m[kind];
                    // 한쪽에 값이 여럿이면(나이 차이, 두 사람의 키) 견주지 않는다
                    if (a?.size === 1 && b?.size === 1 && [...a][0] !== [...b][0]) { why = kind; break; }
                }
                if (!why && A.neg !== B.neg) {
                    // 부정한 쪽에서 부정하는 말을 떼어 낸 나머지가 다른 쪽에 거의 다 들어 있어야 같은 일을 두고 엇갈린 것이다
                    const [N, P] = A.neg ? [A, B] : [B, A];
                    const rest = bigramsOf(stripNegation(N.c.text), drop);
                    let hit = 0;
                    for (const x of rest) if (P.g.has(x)) hit++;
                    if (rest.size >= 2 && P.g.size >= 2 && hit / rest.size >= 0.66) why = 'negation';
                }
                if (!why) continue;
                seen.add(pair);
                out.push({ a: A.c, b: B.c, why, pair });
            }
        }
    }
    return out;
}

/* ------------------------------------------------------------
 * 거절 문구 · 숨긴 원문 되돌리기 · 원문 회상 · 표기만 다른 이름 · 서약 점검 차례 · 여러 인물을 맡는 카드
 * ------------------------------------------------------------ */
const REFUSAL_RE = new RegExp([
  "\\bi(?:'m| am)? (?:really |so |very )?sorry\\b",
  "\\bi apologi[sz]e\\b",
  "\\bi (?:can(?:'|no)?t|cannot|won'?t|will not|am unable to|am not able to|must decline to)\\b[^.\\n]{0,60}\\b(?:help|assist|continue|comply|provide|create|write|generate|summar|produce|fulfil|engage|process|do that|do this)",
  "\\b(?:unable|not able) to (?:help|assist|continue|comply|provide|create|write|generate|summar|produce|process)",
  "\\bas an ai\\b",
  "\\b(?:content|usage|safety) (?:policy|policies|guidelines?)\\b",
  "\\bi (?:must|have to) (?:decline|refuse)\\b",
  "죄송(?:하지만|합니다|해요|하나)",
  "(?:도와|요약해|작성해|생성해|제공해|진행해|계속해) ?(?:드릴|줄) ?수 ?(?:가 )?없",
  "(?:요청|내용)(?:을|은|에)[^.\\n]{0,24}(?:응할|처리할|수행할|따를) ?수 ?(?:가 )?없",
  "정책(?:상|에 따라|에 위배)",
  "申し訳(?:ありません|ございません)",
  "(?:お手伝い|対応|お応え|作成|要約)(?:する|は)?(?:こと(?:が|は))?できません",
  "(?:抱歉|对不起|很遗憾)[^。\\n]{0,24}(?:无法|不能)",
  "我(?:无法|不能)(?:协助|帮助|继续|提供|完成|生成|总结)"
].join("|"), "i");
function seemsRefusal(text, max = 1200) {
  const s = String(text ?? "").trim();
  return !!s && s.length <= max && REFUSAL_RE.test(s);
}
const BLOCK_ERR_RE = /content[ _-]?(?:filter|policy|management|moderation)|safety|blocked|prohibited|recitation|refus|flagged|moderation|responsible ai|harm_category|finish_?reason[^a-z]{0,6}(?:safety|content|prohibited)/i;
function looksBlocked(err) {
  const e = err;
  if (!e || e.name === "AbortError") return false;
  const s = String(e.message ?? e);
  return !/\b(?:401|403|429)\b|api[ _-]?key|unauthori|rate limit|quota|timeout|network|failed to fetch/i.test(s) && BLOCK_ERR_RE.test(s);
}
function strayHidden(flags, coveredTo, preserve) {
  const end = Math.min(coveredTo, flags.length - Math.max(1, Math.round(preserve) || 1) - 1), out = [];
  for (let i = Math.max(0, end + 1); i < flags.length; i++) if (flags[i]) out.push(i);
  return out;
}
const transcriptTerms = (text) => contentWords(text);
function pickTranscript(lines, queries, { max = 1, size = 2, minScore = 0.34, minTerms = 2, names = [], mute = [] } = {}, terms) {
  const rows = (lines || []).filter((l) => l && String(l.text || "").trim());
  if (!rows.length || max <= 0) return [];
  const drop = /* @__PURE__ */ new Set();
  for (const n2 of names) for (const w of contentWords(n2)) drop.add(w);
  const q = /* @__PURE__ */ new Set();
  for (const text of queries) for (const w of contentWords(text)) if (!drop.has(w)) q.add(w);
  if (q.size < minTerms) return [];
  const of = terms || ((l) => transcriptTerms(l.text)), sets = rows.map(of);
  const n = Math.max(1, Math.round(size)), wins = [];
  for (let a = 0; a < rows.length; a += 1) {
    let b = a;
    while (b + 1 < rows.length && b - a + 1 < n && rows[b + 1].i - rows[b].i <= 2) b++;
    const has = /* @__PURE__ */ new Set();
    for (let k = a; k <= b; k++) for (const w of q) if (sets[k].has(w)) has.add(w);
    if (has.size) wins.push({ a, b, has });
  }
  if (!wins.length) return [];
  const df = /* @__PURE__ */ new Map();
  for (const w of wins) for (const x of w.has) df.set(x, (df.get(x) || 0) + 1);
  const total = Math.max(wins.length, rows.length / n), idf = (x) => Math.log(1 + total / (df.get(x) || total));
  let mass = 0;
  for (const x of q) if (df.has(x)) mass += idf(x);
  const rareMax = Math.max(2, Math.ceil(total * 0.06)), low = (s) => String(s ?? "").toLowerCase(), muted = mute.map(low).filter((w) => w.length >= 2);
  const scored = wins.map((w) => {
    let hit = 0, rare = 0;
    for (const x of w.has) {
      hit += idf(x);
      if ((df.get(x) || 0) <= rareMax) rare++;
    }
    return { w, rare, score: mass ? hit / mass : 0 };
  }).filter((x) => x.rare >= 1 && x.w.has.size >= minTerms && x.score >= minScore).sort((x, y) => y.score - x.score || y.w.a - x.w.a);
  const out = [];
  for (const { w, score } of scored) {
    if (out.length >= max) break;
    const part = rows.slice(w.a, w.b + 1), from = part[0].i, to = part[part.length - 1].i;
    if (out.some((o) => from <= o.to + 1 && to >= o.from - 1)) continue;
    if (muted.length && muted.some((m) => part.some((l) => low(l.text).includes(m)))) continue;
    out.push({ from, to, lines: part, score, matched: [...w.has] });
  }
  return out.sort((x, y) => x.from - y.from);
}
const RR_LEAD = ["g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p", "h"];
const RR_MID = ["a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we", "wi", "yu", "eu", "ui", "i"];
const RR_TAIL = ["", "k", "k", "k", "n", "n", "n", "t", "l", "k", "m", "l", "l", "l", "p", "l", "m", "p", "p", "t", "t", "ng", "t", "t", "k", "t", "p", "t"];
function romanize(text) {
  let out = "";
  for (const ch of String(text ?? "")) {
    const c = ch.codePointAt(0) - 44032;
    out += c < 0 || c > 11171 ? ch : RR_LEAD[Math.floor(c / 588)] + RR_MID[Math.floor(c % 588 / 28)] + RR_TAIL[c % 28];
  }
  return out;
}
const nameSkeleton = (name) => {
  const s = romanize(kanaToRomaji(String(name ?? "").toLowerCase())).replace(/[^a-z]/g, "").replace(/ng/g, "N").replace(/ch/g, "j").replace(/sh/g, "s").replace(/[wy]/g, "").replace(/[gkq]/g, "k").replace(/[dt]/g, "t").replace(/[bpf]/g, "p").replace(/[rl]/g, "l").replace(/(.)\1+/g, "$1");
  const bones = s.replace(/[aeiou]+/g, "");
  return bones.length >= 2 ? `${bones}:${(s.match(/[aeiou]+/g) || []).length}` : "";
};
const hasHangul = (s) => /[가-힣]/.test(s), plainLatin = (s) => /[a-z]/i.test(s) && !/[^\x00-\x7fÀ-ɏ]/.test(s), hasKana = (s) => /[\u3041-\u3096\u30A1-\u30FC]/.test(s);
function scriptClass(s) { return hasHangul(s) ? 'ko' : hasKana(s) ? 'ja' : plainLatin(s) ? 'la' : ''; }
/**
 * 이름에 자주 쓰이는 한자의 한국어 소리 (성씨 · 이름 글자 · 호칭 글자). 간체 · 번체를 함께 싣고, 두음법칙으로 갈리는 소리는 둘 다 적는다.
 * 같은 사람이 한자 이름(胡)과 한글 이름(호)으로 따로 적혔는지 볼 때만 쓴다 — 글을 바꾸지 않는다
 */
const HAN_NAME_SOUNDS = new Map("金김금 李이리 朴박 崔최 鄭정 郑정 姜강 趙조 赵조 尹윤 張장 张장 林임림 韓한 韩한 吳오 吴오 徐서 申신 權권 权권 黃황 黄황 安안 宋송 柳유류 劉유류 刘유류 全전 洪홍 高고 文문 梁양량 孫손 孙손 裵배 裴배 白백 許허 许허 南남 沈심 盧노로 卢노로 河하 郭곽 成성 車차 车차 朱주 禹우 具구 閔민 闵민 兪유 俞유 陳진 陈진 池지 嚴엄 严엄 蔡채 元원 千천 方방 孔공 康강 玄현 咸함 卞변 廉염렴 楊양 杨양 邊변 边변 呂여려 吕여려 秋추 魯노로 鲁노로 都도 蘇소 苏소 愼신 石석 宣선 薛설 馬마 马마 吉길 周주 延연 房방 魏위 表표 明명 奇기 潘반 羅나라 罗나라 王왕 琴금 玉옥 陸육륙 陆육륙 印인 孟맹 諸제 诸제 葛갈 牟모 蔣장 蒋장 卓탁 鞠국 余여 秦진 魚어 鱼어 殷은 片편 丁정 龍용룡 龙용룡 芮예 慶경 庆경 奉봉 史사 夫부 皇황 甫보 賈가 贾가 卜복 太태 睦목 晉진 晋진 邢형 桂계 杜두 智지 陰음 阴음 溫온 温온 董동 章장 景경 夏하 胡호 毛모 錢전 钱전 彭팽 曹조 曺조 袁원 鄧등 邓등 馮풍 冯풍 傅부 曾증 蕭소 萧소 田전 程정 謝사 谢사 鍾종 钟종 汪왕 任임 范범 範범 姚요 鄒추 邹추 熊웅 郝학 邵소 龔공 龚공 萬만 万만 段단 雷뢰뇌 侯후 賀하 贺하 顧고 顾고 郎랑낭 關관 关관 司사 歐구 欧구 陽양 阳양 上상 官관 西서 門문 门문 東동 东동 公공 慕모 容용 令영령 狐호 尉위 遲지 迟지 宇우 獨독 独독 孤고 端단 木목 百백 里리이 甘감 管관 荀순 典전 龐방 庞방 甄견 貂초 蟬선 蝉선 雲운 云운 亮량양 備비 备비 羽우 飛비 飞비 操조 策책 瑜유 布포 紹소 绍소 術술 术술 堅견 坚견 肅숙 肃숙 蒙몽 遜손 逊손 懿의 昭소 師사 师사 炎염 忠충 超초 岱대 維유 维유 禪선 禅선 統통 统통 庶서 嘉가 彧욱 攸유 褚저 韋위 韦위 遼료요 辽료요 郃합 淵연 渊연 惇돈 仁인 丕비 植식 叡예 睿예 芳방 髦모 奐환 奂환 泰태 順순 顺순 宮궁 宫궁 登등 琮종 琦기 璋장 焉언 騰등 腾등 遂수 松송 繇요 會회 会회 艾애 德덕 英영 俊준 秀수 賢현 贤현 浩호 哲철 民민 敏민 永영 泳영 正정 貞정 贞정 淑숙 姬희 熙희 喜희 善선 美미 恩은 惠혜 慧혜 珍진 眞진 真진 鎭진 镇진 鎬호 镐호 赫혁 奎규 圭규 基기 起기 相상 尙상 尚상 聖성 圣성 誠성 诚성 星성 世세 洙수 守수 壽수 寿수 承승 勝승 胜승 昇승 升승 時시 时시 始시 信신 新신 雅아 娥아 愛애 爱애 蓮연련 莲연련 妍연 姸연 榮영 荣영 映영 禮예례 礼예례 藝예 艺예 完완 勇용 祐우 佑우 雨우 旭욱 雄웅 源원 媛원 苑원 月월 有유 裕유 潤윤 润윤 允윤 銀은 银은 義의 义의 益익 寅인 日일 一일 逸일 子자 慈자 在재 載재 载재 宰재 才재 靜정 静정 廷정 庭정 晶정 濟제 济제 祚조 宗종 柱주 珠주 準준 准준 中중 重중 志지 知지 芝지 燦찬 灿찬 昌창 彩채 天천 淸청 清청 青청 靑청 春춘 澤택 泽택 弼필 學학 学학 漢한 汉한 海해 香향 憲헌 宪헌 鉉현 铉현 炫현 亨형 炯형 好호 豪호 虎호 弘홍 和화 華화 华화 花화 煥환 焕환 桓환 孝효 曉효 晓효 勳훈 勋훈 輝휘 辉휘 少소 年년연 女녀여 生생 先선 老노로 大대 小소 山산 水수 風풍 风풍 光광 國국 国국 人인 氏씨 君군 主주 帝제 后후 妃비 冬동 黑흑 紅홍 红홍 綠록녹 绿록녹 紫자 雪설 夜야 霜상 霞하 露로노 蘭란난 兰란난 梅매 菊국 竹죽 鶴학 鹤학 鳳봉 凤봉 麟린인 龜구귀 龟구귀 灰회 衣의 伯백 叔숙 仲중 季계 兄형 弟제 姉자 妹매 父부 母모 爺야 爷야 婆파 翁옹 娘낭랑 姐저 哥가".split(" ").map((t) => { const cs = [...t]; return [cs[0], cs.slice(1)]; }));
/** 한자로만 적힌 이름과 한글로만 적힌 이름이 글자마다 같은 소리인가 (글자 수가 같아야 한다) */
function hanReadsAs(han, hangul) {
  const hs = [...han], ks = [...hangul];
  if (!hs.length || hs.length !== ks.length) return false;
  return hs.every((c, i) => (HAN_NAME_SOUNDS.get(c) || []).includes(ks[i]));
}
const ALL_HAN_RX = /^[\u3400-\u9FFF]+$/, ALL_HANGUL_RX = /^[\uAC00-\uD7A3]+$/;
function crossScriptSame(a, b) {
  const x = String(a ?? "").trim(), y = String(b ?? "").trim();
  if (!x || !y) return false;
  if (ALL_HAN_RX.test(x) && ALL_HANGUL_RX.test(y) && hanReadsAs(x, y)) return true;
  if (ALL_HAN_RX.test(y) && ALL_HANGUL_RX.test(x) && hanReadsAs(y, x)) return true;
  const fx = extractFuriganaForms(x), fy = extractFuriganaForms(y);
  for (const ax of fx) {
    const sx = scriptClass(ax);
    if (!sx) continue;
    const kx = nameSkeleton(ax);
    if (!kx) continue;
    for (const ay of fy) {
      const sy = scriptClass(ay);
      if (!sy || sx === sy) continue;
      if (kx === nameSkeleton(ay)) return true;
    }
  }
  return false;
}
/** 같은 문자(한글 오타/외래어 흔들림: 세바스찬↔세바스챤, 에스더↔에스터, 라벤더↔라벤다) 및 이종 문자 음운 키 (캐시 적용) */
const phoneticCache = new Map();
export function phoneticKey(word) {
  const s = String(word ?? "").trim();
  if ([...s].length < 2) return "";
  let hit = phoneticCache.get(s);
  if (hit !== undefined) return hit;
  if (phoneticCache.size > 8000) phoneticCache.clear();
  hit = nameSkeleton(s);
  phoneticCache.set(s, hit);
  return hit;
}
function crossScriptPairs(names) {
  const out = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) if (crossScriptSame(names[i], names[j])) out.push([i, j]);
  return out;
}
function pickPledgesToCheck(locks, { text = "", turnNow = 0, cap = 12, near = 6 } = {}) {
  const active = (locks || []).filter((l) => l.status === "active");
  if (active.length <= cap) return active;
  const touched = (l) => Math.max(l.turn ?? 0, l.seenTurn ?? 0, l.latest?.turn ?? 0);
  const lowText = String(text || "").toLowerCase();
  const cueHits = (l) => (l.cues || []).filter((c) => lowText.includes(String(c).toLowerCase())).length;
  const hot = active.filter((l) => turnNow - touched(l) <= 8 || !!text && (mentionsThread(`${l.summary || ""} ${l.latest?.text || ""}`, text) || cueHits(l) >= 2)).sort((a, b) => touched(b) - touched(a)).slice(0, Math.min(near, cap));
  const rest = active.filter((l) => !hot.includes(l)).sort((a, b) => (a.checkedTurn ?? -1) - (b.checkedTurn ?? -1) || touched(a) - touched(b)).slice(0, cap - hot.length);
  return active.filter((l) => hot.includes(l) || rest.includes(l));
}
function ensembleLabel(cardName, userName, cast, soloCard) {
  const card = String(cardName ?? "").trim(), key = (s) => String(s ?? "").toLowerCase().replace(/[\s._\-'"`]+/g, "");
  if (!soloCard || !card) return "";
  const others = cast.filter((c) => key(c.name) && key(c.name) !== key(userName));
  return others.length >= 2 && !others.some((c) => [c.name, ...c.aka || []].some((n) => key(n) === key(card))) ? card : "";
}
export {
  crossScriptPairs,
  crossScriptSame,
  ensembleLabel,
  looksBlocked,
  seemsRefusal,
  pickPledgesToCheck,
  pickTranscript,
  romanize,
  strayHidden,
  transcriptTerms
};

/* ------------------------------------------------------------
 * 가벼운 모델의 답 읽기 — 형식이 조금 어긋나도 버리지 않는다
 *
 * 작은 모델은 지시한 칸 이름을 제멋대로 바꾸고("summary" 대신 "text"), 목록 대신 쉼표 글을 내고,
 * 따옴표 없는 키나 끝에 남은 쉼표가 든 JSON을 낸다. 답 하나가 통째로 버려지면 그 턴은 기록 실패가 되고
 * 다시 부르는 값이 든다. 뜻이 분명한 어긋남은 여기서 받아 준다.
 * ------------------------------------------------------------ */

/** 처음으로 값이 있는 칸 (칸 이름이 바뀌어 와도 받는다) */
export function firstOf(obj, ...keys) {
    for (const k of keys) {
        const v = obj?.[k];
        if (v !== undefined && v !== null && v !== '') return v;
    }
    return undefined;
}

/** 목록으로 — 목록이면 그대로, 쉼표로 이은 글이면 나누고, 낱개 객체면 한 칸짜리 목록으로 */
export function listOf(v) {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') return v.trim() ? v.split(/[,，、;]+/).map(s => s.trim()).filter(Boolean) : [];
    return v && typeof v === 'object' ? [v] : [];
}

/** 여러 값이 온 칸을 한 줄 글로 (["아리아","보라"] → "아리아, 보라") */
export function joinValue(v) {
    return Array.isArray(v) ? v.map(x => String(x ?? '').trim()).filter(Boolean).join(', ') : v;
}

/**
 * 무게·중요도를 0~1로. 0~1로 달라고 해도 "4/5", 4, 80 같은 값이 온다 — 버리거나 1로 뭉개지 않고 눈금을 맞춘다.
 * 읽을 수 없으면 dflt
 */
export function clampScore(x, dflt = 0.5) {
    if (typeof x === 'string') {
        const frac = x.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
        if (frac && Number(frac[2]) > 0) return Math.max(0, Math.min(1, Number(frac[1]) / Number(frac[2])));
        const num = x.match(/-?\d+(?:\.\d+)?/);
        if (!num) return dflt;
        x = Number(num[0]);
    }
    const n = Number(x);
    if (!Number.isFinite(n)) return dflt;
    if (n <= 1) return Math.max(0, n);
    if (n <= 5) return n / 5;
    if (n <= 10) return n / 10;
    return Math.min(1, n / 100);
}

/** "깡→린", "깡 -> 린", "깡 - > 린", "깡 => 린" 을 { from, to } 로. 양방향("<->")이면 both. 못 읽으면 null */
export function splitPair(raw) {
    const key = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!key) return null;
    const both = /\s*(?:<-+>|<=+>|↔|⇔)\s*/;
    if (both.test(key)) {
        const p = key.split(both).map(x => x.trim()).filter(Boolean);
        return p.length === 2 ? { from: p[0], to: p[1], both: true } : null;
    }
    const p = key.split(/\s*(?:-\s*-?>|=+>|→|⇒|➔|➜|>>)\s*/).map(x => x.trim()).filter(Boolean);
    return p.length === 2 ? { from: p[0], to: p[1], both: false } : null;
}

// 파이썬처럼 쓴 참 · 거짓 · 없음 → JSON
const PY_WORDS = { True: 'true', False: 'false', None: 'null' };

/**
 * 어긋난 JSON을 손본 판들 — 원문 그대로 읽히지 않을 때만 차례로 써 본다 (앞의 것일수록 덜 건드린다).
 * 1) 끝에 남은 쉼표  2) 따옴표 없는 키 · 파이썬 값(True/False/None) · 객체 사이에 빠진 쉼표  3) 둥근 따옴표
 * 둥근 따옴표는 맨 마지막이다 — 글 안의 “대사”를 곧은 따옴표로 바꾸면 멀쩡한 JSON이 깨진다
 */
export function jsonRepairVariants(text) {
    const t = String(text ?? '');
    const noTrailing = t.replace(/,\s*([\]}])/g, '$1');
    const keyed = noTrailing
        .replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":')
        .replace(/:\s*(True|False|None)\b/g, (_, w) => `: ${PY_WORDS[w]}`)
        .replace(/}\s*\n\s*{/g, '},\n{');
    const straight = keyed.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
    const out = [];
    for (const v of [noTrailing, keyed, straight]) if (v !== t && !out.includes(v)) out.push(v);
    return out;
}

/* ------------------------------------------------------------
 * 요약 레코드의 줄 이름 — 번역되거나 꾸며져 와도 알아본다
 *
 * 요약은 WHEN / PLOT / SHIFTS / OPEN 줄로 짜인다. 한국어로 요약하게 하면 작은 모델은 줄 이름까지 옮겨
 * "줄거리:", "미해결:"로 쓰거나 **PLOT:** 처럼 꾸민다. 그러면 이야기 이어쓰기를 잘라내는 판정도,
 * 옛 요약의 미해결 줄을 떼는 처리도 그 줄을 못 알아본다. 저장하기 전에 원래 이름으로 돌려놓는다.
 * ------------------------------------------------------------ */
const RECORD_LABEL_ALIASES = [
    ['WHEN', 'when|언제|시점|시기|때|작중\\s*시간|시간|作中時間|いつ|时间|時間'],
    ['PLOT', 'plot|줄거리|사건|전개|내용|플롯|あらすじ|出来事|情节|情節|剧情|劇情|筋書き|經過|经过'],
    ['SHIFTS', 'shifts?|변화|관계\\s*변화|달라진\\s*점|変化|变化|變化'],
    ['OPEN', 'open|미해결|열린\\s*것|남은\\s*것|남은\\s*일|떡밥|未解決|未解决|悬念|懸念|伏線|未解決事項'],
];
const RECORD_LABEL_FIX = RECORD_LABEL_ALIASES.map(([name, alts]) => [name, new RegExp(`^[ \\t]*(?:[#>]+[ \\t]*)?(?:\\*\\*|__)?[ \\t]*(?:${alts})[ \\t]*(?:\\*\\*|__)?[ \\t]*[:：][ \\t]*(?:\\*\\*|__)?[ \\t]*`, 'i')]);

/** 이름과 인용은 다른 말로 적어도 된다. 짧은 메모와 한자만으로는 중·일을 단정하지 않는다. */
export function recordLanguageMismatch(record, lang, names = []) {
    if (!['ko', 'en', 'ja', 'zh', 'hybrid'].includes(lang)) return false;
    let body = String(record || '').normalize('NFC').toLowerCase()
        .replace(/^(?:when|plot|shifts|open)\s*[:：]/gm, '')
        .replace(/"[^"\n]*"|“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|‘[^’\n]*’/gu, ' ');
    for (const name of names) {
        const n = name.toLowerCase();
        if (!n || !body.includes(n)) continue;
        if (/^[a-z ]+$/.test(n)) body = body.replace(new RegExp(`\\b${n}\\b`, 'g'), ' ');
        else body = body.replaceAll(n, ' ');
    }
    const ko = (body.match(/\p{Script=Hangul}/gu) || []).length;
    const kana = (body.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) || []).length;
    const han = (body.match(/\p{Script=Han}/gu) || []).length;
    const latin = (body.match(/[a-z]/g) || []).length;
    if (lang === 'ko') return ko < 4 && (han + kana >= 14 || latin >= 36);
    if (lang === 'en' || lang === 'hybrid') return latin < 12 && ko + han + kana >= 14;
    if (han + kana < 4 && (ko >= 14 || latin >= 36)) return true;
    return lang === 'zh' && kana >= 10 && /[はをがにのたでと]/.test(body);
}

export function normalizeRecordLabels(text) {
    return String(text ?? '').split('\n').map((line) => {
        // 불릿으로 시작하는 줄은 내용이다 ("- 시간: 저녁" 같은 줄을 줄 이름으로 읽지 않는다)
        if (/^\s*(?:[-•·]|\*(?!\*))\s/.test(line)) return line;
        for (const [name, rx] of RECORD_LABEL_FIX) {
            const m = line.match(rx);
            if (m) { const rest = line.slice(m[0].length); return `${name}:${rest ? ` ${rest}` : ''}`; }
        }
        return line;
    }).join('\n');
}

/* ------------------------------------------------------------
 * 관계의 갈래 — 관계도의 선 색 (모델을 부르지 않는다)
 *
 * 관계선에는 "마지못한 신뢰", "오랜 앙숙" 같은 단계 글이 적힌다. 그 글에서 갈래를 가려 선 색으로 쓴다.
 * 사서가 갈래를 함께 적었으면 그것을 먼저 쓰고, 없거나 모르는 값이면 글에서 가린다. 못 가리면 'other'
 * ------------------------------------------------------------ */
export const BOND_KINDS = Object.freeze({
    love: '사랑', crush: '호감·짝사랑', family: '가족', friend: '우정', ally: '동료·편', rival: '라이벌', hostile: '적대', work: '일·계약', mixed: '복잡', other: '그 밖',
});
const BOND_KIND_ALIASES = { one_sided: 'crush', unrequited: 'crush', complicated: 'mixed', complex: 'mixed', enemy: 'hostile', enemies: 'hostile', lover: 'love', lovers: 'love', romance: 'love', romantic: 'love', friends: 'friend', friendship: 'friend', colleague: 'ally', partner: 'ally', business: 'work', contract: 'work' };
// 앞의 것이 이긴다: 뒤섞인 감정은 먼저, 미움은 사랑보다 먼저 본다 ("사랑했지만 이제는 증오" → 적대)
const BOND_KIND_RULES = [
    ['mixed', /애증|복잡|미묘|뒤섞|갈팡|혼란스러운|love[- ]hate|complicated|conflicted|mixed feelings|torn/i],
    ['hostile', /적대|원수|증오|혐오|앙숙|(?<![가-힣])적으로|원한|복수|살의|경멸|hostil|enemy|enemies|hatred|hates?\b|loath|despis|nemesis|vengeance|resent/i],
    ['rival', /라이벌|경쟁|맞수|숙적|rival|competit/i],
    ['crush', /짝사랑|호감|설렘|설레|반했|반하|끌리|끌림|동경|썸|crush|infatuat|smitten|attract|pining|fancy|fond of/i],
    ['love', /사랑|연인|애인|부부|약혼|결혼|연애|사귀|남편|아내|lover|in love|romantic|dating|married|spouse|husband|wife|fianc|betroth|courting/i],
    ['family', /가족|부모|남매|형제|자매|모녀|부자|부녀|모자|아버지|어머니|아들|딸|오빠|누나|언니|동생|삼촌|이모|조카|입양|혈육|family|parent|father|mother|sibling|brother|sister|daughter|\bson\b|uncle|aunt|cousin|adopt|kin\b/i],
    ['work', /계약|고용|상사|부하|주종|주인|하인|의뢰|거래|스승|제자|선생|학생|후견|employ|contract|\bboss\b|servant|master|client|mentor|teacher|student|subordinate|superior|business|transaction/i],
    ['friend', /친구|우정|벗|단짝|소꿉|죽마고우|friend|buddy|\bpal\b|companion/i],
    ['ally', /동료|동맹|한편|같은 편|협력|전우|동지|신뢰|믿|의지|ally|allies|comrade|partner|teammate|trust|rely|loyal|protect/i],
];
export function bondKindOf(text, given = '') {
    const g = String(given || '').toLowerCase().trim();
    if (g && g !== 'other' && BOND_KINDS[g]) return g;
    if (BOND_KIND_ALIASES[g]) return BOND_KIND_ALIASES[g];
    const s = String(text ?? '');
    for (const [kind, rx] of BOND_KIND_RULES) if (rx.test(s)) return kind;
    return 'other';
}


/* ------------------------------------------------------------
 * 요약이 빈 구간
 * ------------------------------------------------------------ */

/**
 * 요약이 이미 지나간 범위(coveredTurn 이하) 안에서, 턴 기록은 있는데 그 턴을 덮는 요약이 없는 곳을 찾는다.
 * 요약을 지웠거나, 가운데 메시지를 지워 그 구간 요약이 걷혔거나, 기록이 뒤늦게 채워진 경우에 생긴다.
 * 사이에 요약된 턴이 끼어 있으면 다른 구간으로 나눈다. voids(일부러 지운 구간)에 드는 턴은 manual로 따로 묶는다.
 * 반환: [{ fromTurn, toTurn, turns, manual }]
 */
export function summaryHoles({ turnIndexes = [], spans = [], coveredTurn = 0, voids = [] } = {}) {
    const end = Number(coveredTurn) || 0;
    if (end < 1) return [];
    const ranges = (spans || []).filter(s => s && Number(s.toTurn) >= Number(s.fromTurn)).map(s => [Number(s.fromTurn), Number(s.toTurn)]);
    const covered = (i) => ranges.some(([a, b]) => i >= a && i <= b);
    const inVoid = (i) => (voids || []).some(v => v && i >= v.fromTurn && i <= v.toTurn);
    const open = [...new Set((turnIndexes || []).map(Number))].filter(i => i >= 1 && i <= end && !covered(i)).sort((a, b) => a - b);
    const gaps = [];
    for (const i of open) {
        const last = gaps[gaps.length - 1];
        const manual = inVoid(i);
        const split = !last || last.manual !== manual || ranges.some(([a, b]) => a > last.toTurn && b < i);
        if (split) gaps.push({ fromTurn: i, toTurn: i, turns: 1, manual });
        else { last.toTurn = i; last.turns++; }
    }
    return gaps;
}

/**
 * 한글로 적은 수를 기록에 적히는 꼴로 — "오백만 원" → "500만", "삼천오백" → "3500", "이십 명" → "20".
 * 사서는 수를 숫자로 적는데("500만 원을 송금") 대사는 한글로 친다. 낱말이 달라 그 기억을 찾지 못했다.
 * 헷갈리는 말("이만 · 천만에 · 백일 · 수천만")을 피하려고, 만 · 억이 든 세 글자 이상이거나 바로 뒤에 세는 말이 올 때만 바꾼다 (한 자리 수 + 억은 그대로 수다).
 */
const KO_DIGIT = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 };
const KO_UNIT = { 십: 10, 백: 100, 천: 1000 };
function koBelowMan(s) {
    let total = 0, cur = 0;
    for (const ch of s) {
        if (ch in KO_DIGIT) { if (cur) return null; cur = KO_DIGIT[ch]; }
        else if (ch in KO_UNIT) { total += (cur || 1) * KO_UNIT[ch]; cur = 0; }
        else return null;
    }
    return total + cur;
}
export function koNumberForms(text) {
    const out = [];
    // 앞에 다른 한글이 붙어 있으면 수의 머리가 아니다 ("수천만 원"의 "천만")
    const re = /(?<![가-힣])([일이삼사오육칠팔구십백천]+)(만|억)?\s?(원|명|살|개|번|년|달러|평|층|시간|분|퍼센트|프로)?/g;
    // "삼만 오천 원" — 만 단위와 그 아래가 이어진 수는 한 수다 (뒤쪽 "오천 원"만 읽어 5000으로 적지 않는다)
    const joined = /(?<![가-힣])([일이삼사오육칠팔구십백천]+)만\s?([일이삼사오육칠팔구십백천]+)\s?(원|명|개|번|년|달러|평)/g;
    const rest = String(text || '').replace(joined, (m, hi, lo) => {
        const a = koBelowMan(hi), b = koBelowMan(lo);
        if (a && b) { out.push(String(a * 10000 + b)); return ' '; }
        return m;
    });
    for (const m of rest.matchAll(re)) {
        const [, low, big, counter] = m;
        if ([...low].some(ch => ch in KO_UNIT)) {
            if (!(counter || (big && [...low].length >= 2))) continue; // "천만에 · 백일"
        } else {
            // 자릿수 말 없이 한 자리 수뿐이면("오만 원 · 일억") 만 · 억이 붙어야 수다. "이만"은 부사이기도 해서 세는 말이 뒤따를 때만
            if (!big || (big === '만' && !counter)) continue;
        }
        const n = koBelowMan(low);
        if (!n) continue;
        out.push(`${n}${big || ''}`);
    }
    // 고유어 수 + 세는 말 ("스무 살" → 20살, "두 명" → 2명, "열두 시" → 12시) — 숫자로 적은 기록과 만나게
    const TENS = { 열: 10, 스물: 20, 스무: 20, 서른: 30, 마흔: 40, 쉰: 50, 예순: 60 }, ONES = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9 };
    const nat = /(?<![가-힣])(열|스물|스무|서른|마흔|쉰|예순)?\s?(한|두|세|네|다섯|여섯|일곱|여덟|아홉)?\s?(살|명|시간|시|번|개|달|잔|마리|병|권|장|벌|대)(?![가-힣]{2,}|도(?![가-힣]))/g;
    for (const m of String(text || '').matchAll(nat)) {
        const n = (TENS[m[1]] || 0) + (ONES[m[2]] || 0);
        if (m[0] === '세대') continue;   // "세대 차이"
        if (n) out.push(`${n}${m[3]}`);
    }
    return [...new Set(out)];
}

/**
 * 요약 줄(fromTurn 순)을 "이어진 것끼리" 나눈다 — 이웃한 두 줄 사이에 기록된 턴이 끼어 있으면 거기서 끊는다.
 * 연대기 목록에서는 이웃이어도 그 사이 구간이 아직 묶음 요약으로 남아 있을 수 있다. 그런 둘을 합치면
 * 합친 글(t1–t48)이 사이 구간(t17–t32)을 건너뛴 채 그 범위를 덮고, 나중에 사이 구간이 따로 연대기가 되어 시간 순서가 뒤집힌다.
 * 반환: [[줄, ...], ...]
 */
export function adjoiningRuns(list, turnIndexes = []) {
    const turns = [...new Set((turnIndexes || []).map(Number))].sort((a, b) => a - b);
    const between = (a, b) => turns.some(t => t > a && t < b);
    const runs = [];
    for (const row of list || []) {
        const last = runs[runs.length - 1];
        if (last && !between(Number(last[last.length - 1].toTurn), Number(row.fromTurn))) last.push(row);
        else runs.push([row]);
    }
    return runs;
}

/**
 * 다른 요약을 통째로 품은 연대기를 찾아, 합치기 전 묶음(sourceChunks)으로 되돌릴 수 있는 것을 고른다.
 * 품긴 요약이 어느 묶음과도 겹치지 않고(=그 구간을 건너뛴 채 합쳐진 것) 되돌린 조각이 max 개를 넘지 않을 때만.
 * 반환: [{ arc, pieces: [{ fromTurn, toTurn, text }] }]
 */
export function nestedArcSplits(arcs, others = [], max = 8) {
    const out = [];
    const all = [...(arcs || []), ...(others || [])];
    for (const arc of arcs || []) {
        if (arc.carried) continue;
        const inside = all.filter(o => o !== arc && !o.carried && o.fromTurn > arc.fromTurn && o.toTurn < arc.toTurn);
        if (!inside.length) continue;
        const src = (Array.isArray(arc.sourceChunks) ? arc.sourceChunks : []).filter(x => x && x.text && Number(x.toTurn) >= Number(x.fromTurn));
        if (src.length < 2 || src.length > max) continue;
        if (inside.some(o => src.some(x => x.fromTurn <= o.toTurn && x.toTurn >= o.fromTurn))) continue;
        out.push({ arc, pieces: [...src].sort((a, b) => a.fromTurn - b.fromTurn).map(x => ({ fromTurn: Number(x.fromTurn), toTurn: Number(x.toTurn), text: String(x.text) })) });
    }
    return out;
}

/** 턴 번호 목록을 size개씩 나눈다. 끝에 남는 자투리(절반 미만)는 앞 묶음에 붙인다. 반환: [[...], ...] */
export function spanWindows(indexes, size) {
    const n = Math.max(1, Math.round(Number(size) || 1));
    const list = [...(indexes || [])];
    const out = [];
    for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
    if (out.length > 1 && out[out.length - 1].length < n / 2) out[out.length - 2].push(...out.pop());
    return out;
}

/* ------------------------------------------------------------
 * 인물 카드 — 겹치는 특성 · 밀려 적힌 칸
 * ------------------------------------------------------------ */

/* 같은 뜻의 특성 — "유약함"·"유약한", "체념"·"체념적", "다혈질"·"불같은 다혈질"처럼 끝만 다르거나 한쪽이 다른 쪽을 꾸민 것은 한 칸이다
   (매 턴 장부에 실리므로 겹친 칸은 토큰만 먹는다). "관심"과 "무관심"처럼 낱말 중간에 걸린 것은 같은 것으로 보지 않는다 — 낱말 단위로만 견준다 */
const TRAIT_END = /(?:스러움|스러운|스럽다|스럽게|적인|하다|하고|있음|함|한|적|임)$/;
const traitWords = (t) => String(t ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    .map(w => /[가-힣]$/.test(w) ? (w.length >= 3 ? w.replace(TRAIT_END, '') : w) : w.length > 4 ? w.replace(/(?:ness|s)$/, '') : w);

/** 두 특성이 같은 칸인가: 낱말 줄기가 같거나, 짧은 쪽의 낱말이 긴 쪽에 그대로 이어서 들어 있다 (짧은 쪽이 두 글자 이상일 때만) */
export function sameTrait(a, b) {
    const x = traitWords(a), y = traitWords(b);
    if (!x.length || !y.length) return false;
    if (x.join(' ') === y.join(' ')) return true;
    if (turnedSense(a) !== turnedSense(b)) return false;   // "완전한 신뢰" ≠ "완전한 신뢰 붕괴"
    const [sh, lo, shRaw] = x.length <= y.length ? [x, y, a] : [y, x, b];
    if (sh.length === lo.length || sh.join('').length < 2) return false;
    // "강함" · "단호함" 같은 서술어 한 낱말은 남의 말을 꾸미는 쪽이라 긴 말 속에 들어 있어도 같은 칸이 아니다 ("강함" ≠ "자존심 강함")
    if (sh.length === 1 && /(?:함|한|있음|없음|임|하다)$/.test(String(shRaw ?? '').trim())) return false;
    for (let i = 0; i + sh.length <= lo.length; i++) if (sh.every((w, j) => lo[i + j] === w)) return true;
    return false;
}

/** 특성 목록을 합친다: 겹치는 것은 한 칸으로 (꾸민 말이 붙은 쪽이 더 많은 것을 말하므로 그쪽을 남긴다 · 자리는 먼저 있던 곳). 앞에서부터 max 개 */
export function mergeTraits(base, add = [], max = 10) {
    const out = [];
    for (const t of [...(base || []), ...(add || [])]) {
        const v = String(t ?? '').trim();
        if (!v) continue;
        const i = out.findIndex(o => sameTrait(o, v));
        if (i < 0) out.push(v);
        else if (traitWords(v).length > traitWords(out[i]).length) out[i] = v;
    }
    return out.slice(0, max);
}

/* 사서가 인물 칸을 밀려 적을 때가 있다 (다른 이름 칸에 "특성: …", 나이 칸에 "직업: …", 달라진 점에 "남긴 말: …") — 그런 값은 받지 않는다 */
export const startsWithFieldLabel = (v) => /^\s*[^\s:：]{1,6}(?:\s[^\s:：]{1,4})?\s*[:：]/.test(String(v ?? ''));
/** 별칭 칸에 "없다"는 뜻으로 적힌 것 — 줄표 · 없음 · none · n/a · unknown */
const NO_ALIAS_RX = /^(?:[-–—―ー~.·?/\\\s]+|없음|없다|無し?|なし|无|無|none|n\/?a|null|nil|unknown|미상|불명)$/i;
export const looksLikeAlias = (v) => { const t = String(v ?? '').trim(); return !!t && t.length <= 30 && !/[:：]/.test(t) && !NO_ALIAS_RX.test(t); };
export const looksLikeAge = (v) => { const t = String(v ?? '').trim(); return !!t && t.length <= 24 && !/[:：]/.test(t); };

/* ------------------------------------------------------------
 * 기록에 들어가면 안 되는 것 · 요약 합치기 검수
 * ------------------------------------------------------------ */

/** 메시지 중간의 이야기 밖 메모: (OOC: …) · [OOC: …] · 【OOC …】 · ((…)) · <ooc>…</ooc> */
const OOC_SPANS = [/[(（\[［【]\s*ooc\b[^)）\]］】]{0,800}[)）\]］】]/gi, /\(\([^()]{0,800}\)\)/g, /<ooc\b[^>]*>[\s\S]{0,2000}?<\/ooc>/gi];
/** 전개 지시의 머리말 — "전개: …", "지시: …", "Direction: …" */
const DIRECT_HEAD = '(?:다음\\s*전개|전개\\s*(?:지시|방향|요청)?|진행\\s*(?:지시|방향|요청)|지시\\s*(?:사항)?|연출\\s*(?:지시|요청)?|요청\\s*사항|scene\\s*direction|story\\s*direction|direction|directive|instructions?|plot|system\\s*note|剧情|指示|展開)';
const DIRECT_LINE = new RegExp(`^[ \\t]*[*_>#\\-]*[ \\t]*[\\[(（【]?[ \\t]*${DIRECT_HEAD}[ \\t]*[:：][^\\n]*$`, 'gimu');
const DIRECT_SPAN = new RegExp(`[\\[(（【][ \\t]*${DIRECT_HEAD}[ \\t]*[:：][^\\])）】\\n]{0,800}[\\])）】]`, 'giu');

/**
 * 사서에게 보일 글에서 이야기가 아닌 대목을 걷어 낸다. 메시지 중간의 이야기 밖 메모는 누구의 글에서든, "전개: …" 같은 진행 지시는 내 메시지에서만 뺀다 —
 * 지시는 일어난 일이 아니라 바람이고, 그대로 이루어졌다면 답변에 적혀 있다. 걷어 낼 것이 없으면 받은 글 그대로
 */
export function storyOnly(text, user = false) {
    const src = String(text ?? '');
    let t = src;
    if (/ooc|\(\(/i.test(t)) for (const rx of OOC_SPANS) t = t.replace(rx, ' ');
    if (user && /[:：]/.test(t)) t = t.replace(DIRECT_SPAN, ' ').replace(DIRECT_LINE, '');
    return t === src ? src : t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
}

/**
 * 글이 문장 중간에서 끊겼는가 — 끝 글자가 글자 · 숫자 · 쉼표 · 여는 괄호처럼 "더 이어질" 것이고, 끝줄이 문장답게 길 때만 그렇게 본다.
 * 짧은 글, 목록 · 표 · "이름: 값" 꼴로 끝나는 글(상태창 · 꼬리표)은 끊긴 것으로 보지 않는다
 */
export function endsMidSentence(text) {
    const t = String(text ?? '').replace(/[\s*_~`]+$/, '');
    if (t.length < 80) return false;
    const line = t.slice(t.lastIndexOf('\n') + 1).trim();
    if (line.length < 16 || /^(?:[-*#>|•·]|\d+[.)]|[\[(（【<])/.test(line) || /^\S{1,14}\s*[:：]/.test(line) || /\|/.test(line)) return false;
    const last = [...t].pop() || '';
    return /[\p{L}\p{N},，、;；:：(（\[「『“‘—–\-]/u.test(last);
}

const mergeGrams = (s) => { const f = String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''), g = new Set(); for (let i = 0; i < f.length - 1; i++) g.add(f.slice(i, i + 2)); return g; };
const coverOf = (part, whole) => { if (part.size < 8) return 1; let hit = 0; for (const g of part) if (whole.has(g)) hit++; return hit / part.size; };

/**
 * 합친 요약이 넣은 것을 잃었는가. 'short' = 넣은 양에 비해 너무 짧다 · 'head' = 가장 앞 기록의 내용이 거의 남지 않았다(뒤쪽 이야기만 남았다) · '' = 괜찮다.
 * parts: 합치기 전 글들(오래된 것부터), max: 합친 글의 길이 상한. 넣은 것이 적으면 따지지 않는다
 */
export function mergeLoss(parts, merged, max = 2400) {
    const src = (parts || []).map(p => String(p || '')).filter(p => p.trim()), out = String(merged || ''), total = src.reduce((a, p) => a + p.length, 0);
    if (src.length < 2 || total < 800 || !out.trim()) return '';
    if (out.length < Math.min(max, total * 0.3) * 0.4) return 'short';
    const whole = mergeGrams(out), all = coverOf(mergeGrams(src.join(' ')), whole);
    if (all < 0.12) return ''; // 요약 언어가 달라 글자로 견줄 수 없다
    const head = coverOf(mergeGrams(src[0]), whole), tail = coverOf(mergeGrams(src[src.length - 1]), whole);
    return head < 0.2 && head < tail * 0.45 ? 'head' : '';
}

/* ------------------------------------------------------------
 * 사이 이름 · 변화 기록 · 지금의 마음
 * - 사이 이름: 한 사람이 다른 한 사람에게 품은 마음의 핵심을 관계 전체에서 읽어 붙인 짧은 이름 ("죄책감 섞인 집착")
 * - 변화 기록: 한 번의 기록에서 무엇이 무엇으로 왜 바뀌었는지 (관계 · 감정 · 상황 · 성장)
 * - 지금의 마음: 장면에 있는 사람들끼리의 가장 최근 마음 몇 줄 (장부의 매 턴 바뀌는 구간에 싣는다)
 * ------------------------------------------------------------ */

/** 말끝을 흐리는 말 — 사이 이름은 근거대로 단정해 적는다 */
const TIE_HEDGE = /[?？]|아마|불확실|불명|모름|미정|일지도|인 ?듯|같음|같다|maybe|perhaps|unclear|uncertain|unknown|possibl|probabl|seem|\btbd\b|\bn\/a\b|不确定|可能|也许|或许|不明|たぶん|かも/i;
const TIE_BLANK = /^(null|none|n\/a|없음|无|なし|-|—)?$/i;
const tieSquash = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** 사이 이름 다듬기: 따옴표 · 끝 문장부호를 떼고, 말끝을 흐린 괄호는 걷어 낸다. 그래도 흐린 말이 남으면 받지 않는다 ('') */
export function cleanTieName(raw, max = 60) {
    let t = tieSquash(raw, max * 2).replace(/^["'“”‘’「『《〈]+|["'“”‘’」』》〉]+$/g, '').replace(/[.。,，;；:：]+$/, '').trim();
    if (TIE_BLANK.test(t)) return '';
    if (TIE_HEDGE.test(t)) t = t.replace(/\s*[(（\[][^()（）\[\]]*[)）\]]\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t || TIE_HEDGE.test(t)) return '';
    return t.length > max ? t.slice(0, max).trim() : t;
}

export const SHIFT_KINDS = Object.freeze({ relationship: '관계', emotion: '감정', situation: '상황', growth: '성장' });
export function shiftKind(raw) {
    const t = String(raw ?? '').trim().toLowerCase();
    if (SHIFT_KINDS[t]) return t;
    if (/relat|bond|tie|관계|사이|关系|関係/.test(t)) return 'relationship';
    if (/grow|develop|matur|character|arc|성장|성숙|成长|成長/.test(t)) return 'growth';
    if (/situat|circum|status|state|event|상황|처지|신변|状况|状況|处境/.test(t)) return 'situation';
    return 'emotion';
}
/** 변화 한 줄을 정제한다 — 누가 · 무엇으로 바뀌었는지가 없으면 받지 않는다 (null) */
export function cleanShift(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const na = (v, n) => { const t = tieSquash(v, n); return TIE_BLANK.test(t) ? '' : t; };
    let who = na(raw.who, 60), toward = na(raw.toward, 60), from = na(raw.from, 90), to = na(raw.to, 90);
    if (!toward) { const p = splitPair(who); if (p) { who = p.from; toward = p.to; } }
    if (!from) { const p = splitPair(to); if (p) { from = p.from; to = p.to; } }
    if (!who || !to || tieNorm(from) === tieNorm(to)) return null;
    return { kind: shiftKind(raw.kind), who, toward, from, to, why: na(raw.why, 180) };
}
const tieNorm = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const tieGrams = (s) => { const g = new Set(); for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2)); return g; };
// 뜻을 뒤집는 말 — 한쪽에만 있으면 글이 거의 같아도 반대말이다 ("완전한 신뢰" ≠ "완전한 신뢰 붕괴", "믿게 되었다" ≠ "안 믿게 되었다")
const TURNED_RE = /붕괴|상실|파탄|무너[지졌짐진]|깨[지졌짐진]|잃[었음은고]|사라[지졌짐진]|끝[났남난]|식[었음은]|철회|거두[었음]|\b(?:lost|broken|gone|collapsed?|ended|shattered|faded)\b/i;
const turnedSense = (t) => negated(t) || TURNED_RE.test(String(t ?? ''));
/** 두 글이 사실상 같은 말인가 (띄어쓰기 · 문장부호 · 조사 조금 차이는 같은 것으로) */
export function sameText(a, b) {
    const x = tieNorm(a), y = tieNorm(b);
    if (!x || !y) return x === y;
    if (x !== y && turnedSense(a) !== turnedSense(b)) return false;
    if (x === y || (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x)))) return true;
    const ga = tieGrams(x), gb = tieGrams(y);
    if (ga.size < 3 || gb.size < 3) return false;
    let hit = 0;
    for (const g of ga) if (gb.has(g)) hit++;
    return hit / Math.min(ga.size, gb.size) >= 0.75;
}
/** 같은 변화를 두 번 적은 것인가 — 같은 사람 · 같은 상대 · 같은 종류이고 "무엇으로"가 같은 말이다. key: 이름을 견줄 열쇠 */
export function sameShift(a, b, key = tieNorm) {
    return a.kind === b.kind && key(a.who) === key(b.who) && key(a.toward || '') === key(b.toward || '') && sameText(a.to, b.to);
}
/** 사서의 답에서 사이 이름과 변화를 읽는다 — 관계선의 단계가 없어도 이름만 적힌 줄을 받는다 */
export function readTies(raw) {
    const rows = (v) => (Array.isArray(v) ? v : []).filter(x => x && typeof x === 'object');
    const out = { names: [], shifts: [] };
    for (const b of rows(raw?.bonds ?? raw?.relationships).slice(0, 14)) {
        let from = tieSquash(b.from, 60), to = tieSquash(b.to, 60);
        if (!to) { const p = splitPair(from); if (p) { from = p.from; to = p.to; } }
        const name = cleanTieName(b.name), kind = b.kind ? bondKindOf('', b.kind) : '';
        if (from && to && tieNorm(from) !== tieNorm(to) && (name || (kind && kind !== 'other'))) out.names.push({ from, to, name, kind: kind === 'other' ? '' : kind });
    }
    for (const s of rows(raw?.shifts ?? raw?.changes).slice(0, 8)) {
        const c = cleanShift(s);
        if (c && out.shifts.length < 4 && !out.shifts.some(x => sameShift(x, c))) out.shifts.push(c);
    }
    return out;
}
/**
 * 장면에 함께 있는 사람들끼리의 가장 최근 마음. 변화 기록(감정 · 관계) 가운데 그 둘 사이의 가장 늦은 것을 쓰고, 변화 기록이 없으면 사이 이름을 쓴다.
 * inScene: 그 이름이 지금 장면에 있는가. 늦게 적힌 것부터 max 줄
 */
export function recentHeartLines(shifts, bonds, inScene, key = tieNorm, max = 3) {
    const rows = new Map();
    for (const s of shifts || []) {
        if ((s.kind !== 'emotion' && s.kind !== 'relationship') || !s.toward || !s.to || !inScene(s.who) || !inScene(s.toward)) continue;
        const k = `${key(s.who)}\u0001${key(s.toward)}`, old = rows.get(k), turn = s.turnIndex ?? -1;
        if (!old || turn >= old.turn) rows.set(k, { from: s.who, to: s.toward, now: s.to, was: s.from || '', why: s.why || '', turn });
    }
    for (const b of bonds || []) {
        if (!b.name || !inScene(b.from) || !inScene(b.to)) continue;
        const k = `${key(b.from)}\u0001${key(b.to)}`;
        if (!rows.has(k)) rows.set(k, { from: b.from, to: b.to, now: b.name, was: '', why: '', turn: b.nameTurn ?? -1 });
    }
    return [...rows.values()].sort((a, b) => b.turn - a.turn || a.from.localeCompare(b.from) || a.to.localeCompare(b.to)).slice(0, Math.max(0, max));
}

/* ------------------------------------------------------------
 * 한 카드가 여러 인물을 맡는 채팅
 * ------------------------------------------------------------ */

const castNameKey = (s) => String(s ?? '').toLowerCase().replace(/[\s._\-'"`·]+/g, '');
/** 인물 소개 줄의 머리말 — "이름: 한서진", "Name: Jun", "캐릭터 1: …", "[인물] …" */
const CARD_NAME_LINE = /^[ \t>*_#\-•·\d.)\[\]【】]*(?:이름|성명|캐릭터(?:\s*이름|\s*\d+)?|인물(?:\s*\d+)?|등장인물(?:\s*\d+)?|name|full\s*name|character(?:\s*name|\s*\d+)?|npc(?:\s*\d+)?|姓名|名字|名前)[ \t*_\]】]*[:：=][ \t*_"'「『]*([^\n,，/(（|:：*"'」』]{1,40})/gimu;
/**
 * 카드 글(소개 · 성격 · 시나리오)이 인물을 둘 넘게 소개하고 그 가운데 카드 이름이 없으면, 이 카드는 여러 인물을 연기한다 — 소개된 이름들을 돌려준다 (아니면 빈 목록).
 * 인물 명단이 비어 있는 첫 턴에도 알아볼 수 있다. 내 캐릭터(사용자) 이름과 {{user}} · {{char}} 자리는 세지 않는다
 */
export function bookendOrder(items) {
    if (!Array.isArray(items) || items.length < 4) return items ? [...items] : [];
    const left = [], right = [];
    for (let i = 0; i < items.length; i++) {
        if (i % 2 === 0) left.push(items[i]);
        else right.push(items[i]);
    }
    return [...left, ...right.reverse()];
}

export function cardVoicesMany(card, userName = '') {
    const label = castNameKey(card?.name), text = [card?.description, card?.personality, card?.scenario].filter(Boolean).join('\n');
    if (!label || text.length < 40) return [];
    const names = new Map();
    let self = false;
    for (const m of text.matchAll(CARD_NAME_LINE)) {
        const raw = m[1].replace(/\{\{[^}]*\}\}/g, '').trim(), k = castNameKey(raw);
        if (!k) { if (/\{\{\s*char\s*\}\}/i.test(m[1])) self = true; continue; }
        if (k.length > 24 || k === castNameKey(userName)) continue;
        if (k === label || k.includes(label) || (label.includes(k) && k.length * 2 >= label.length)) { self = true; continue; }
        if (!names.has(k)) names.set(k, raw);
    }
    return !self && names.size >= 2 ? [...names.values()].slice(0, 12) : [];
}
