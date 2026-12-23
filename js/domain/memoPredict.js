// メモの予測：過去の記録から、金額・カテゴリ・入力中の文字に合うメモを選ぶ。画面や DB には依存しない純粋な関数。
//
// ・文字は「読み」でも探す。「業務スーパー」は「き」「ぎょうむ」でも「業」でも見つかる
//   （濁点・小さい文字・カタカナの違いは区別しない。漢字の読みは data/kanji.json）
// ・何も入力していない時は、選んだカテゴリ・入れた金額と同じ記録のメモだけを出す

/** 一度に出す候補の数 */
export const MEMO_MAX = 3;
/** 古い記録の重みが半分になる日数 */
const HALF_LIFE_DAYS = 90;

const SMALL = { ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お', っ: 'つ', ゃ: 'や', ゅ: 'ゆ', ょ: 'よ', ゎ: 'わ' }; // i18n-ignore

/** 比べるための形にそろえる（ひらがな・濁点なし・大きい文字・半角小文字・空白なし） */
export function foldKana(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)) // i18n-ignore
    .normalize('NFD')
    .replace(/[\u3099\u309a\s]/g, '')
    .normalize('NFC')
    .replace(/[ぁぃぅぇぉっゃゅょゎ]/g, (c) => SMALL[c]); // i18n-ignore
}

/**
 * 漢字の読みの表を作る
 * @param {string} text data/kanji.json の readings（「業ぎょう,ごう,わざ|務む,つと|…」）
 * @returns {Map<string, string[]>}
 */
export function parseReadings(text) {
  const map = new Map();
  for (const entry of String(text ?? '').split('|')) {
    const [kanji] = entry;
    if (!kanji) continue;
    const list = new Set();
    for (const raw of entry.slice(kanji.length).split(',')) {
      const r = foldKana(raw);
      if (!r) continue;
      list.add(r);
      // 「学校」の「がっ」のように、つまる読み
      if (r.length > 1 && /[くきつち]$/.test(r)) list.add(`${r.slice(0, -1)}つ`); // i18n-ignore
    }
    map.set(kanji, [...list]);
  }
  return map;
}

/** chars の i 文字目から読んで、q で始まるか */
function readsFrom(chars, i, q, readings) {
  if (!q) return true;
  if (i >= chars.length) return false;
  const c = chars[i];
  for (const r of [c, ...(readings.get(c) ?? [])]) {
    if (r.startsWith(q)) return true;
    if (q.startsWith(r) && readsFrom(chars, i + 1, q.slice(r.length), readings)) return true;
  }
  return false;
}

/** 入力中の文字を、探す形にする。ローマ字入力の打ちかけ（「ぎょうm」の m）は外す */
function queryOf(text) {
  const q = foldKana(text);
  return q.replace(/([^\x00-\x7f])[a-z]+$/, '$1');
}

/**
 * メモが入力中の文字に合うか
 * @returns {0|1|2} 2＝先頭から合う、1＝途中から合う（2文字以上の時だけ）、0＝合わない
 */
export function matchMemo(memo, text, readings = new Map()) {
  const q = queryOf(text);
  const chars = Array.from(foldKana(memo));
  if (readsFrom(chars, 0, q, readings)) return 2;
  if (q.length < 2) return 0;
  return chars.some((_, i) => i > 0 && readsFrom(chars, i, q, readings)) ? 1 : 0;
}

/**
 * メモの候補を、合いそうな順に返す
 * @param {Array<{memo?:string, amount:number, categoryId?:string|null, date:string}>} records 過去の記録
 * @param {{ text?:string, amount?:number, categoryId?:string|null, today:string, readings?:Map<string,string[]> }} now 今の入力
 * @returns {string[]}
 */
export function predictMemos(records, { text = '', amount = 0, categoryId = null, today, readings }, max = MEMO_MAX) {
  const typed = String(text ?? '').trim();
  const memos = new Map(); // メモ → { score, fits }
  for (const r of records) {
    const memo = String(r.memo ?? '').trim();
    if (!memo || memo === typed) continue;
    const sameCategory = !!categoryId && r.categoryId === categoryId;
    const recorded = Number(r.amount) || 0;
    const sameAmount = amount > 0 && recorded === amount;
    const nearAmount = amount > 0 && Math.abs(recorded - amount) <= amount * 0.1;
    const days = Math.max(0, (Date.parse(today) - Date.parse(r.date)) / 86400000) || 0;
    const weight = 1 + (sameCategory ? 4 : 0) + (sameAmount ? 8 : nearAmount ? 2 : 0) + (sameCategory && sameAmount ? 20 : 0);
    const m = memos.get(memo) ?? { score: 0, fits: false };
    m.score += weight * 0.5 ** (days / HALF_LIFE_DAYS);
    // カテゴリを選んでいればそのカテゴリの、金額だけなら同じ金額の記録があるか
    m.fits ||= categoryId ? sameCategory : amount > 0 ? sameAmount : true;
    memos.set(memo, m);
  }
  return [...memos.entries()]
    .map(([memo, m]) => ({ memo, score: m.score, level: typed ? matchMemo(memo, typed, readings) : Number(m.fits) }))
    .filter((x) => x.level > 0)
    .sort((a, b) => b.level - a.level || b.score - a.score)
    .slice(0, max)
    .map((x) => x.memo);
}

/** そのメモを最後に付けた時のカテゴリ（今あるカテゴリの中から。なければ null） */
export function categoryOfMemo(records, memo, categoryIds) {
  const last = records
    .filter((r) => String(r.memo ?? '').trim() === memo && categoryIds.has(r.categoryId))
    .reduce((a, b) => (a && (a.date > b.date || (a.date === b.date && String(a.createdAt) >= String(b.createdAt))) ? a : b), null);
  return last?.categoryId ?? null;
}
