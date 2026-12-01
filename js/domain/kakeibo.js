// 家計簿：月ごとの集計・予算・自由に使えるお金。画面や DB には依存しない純粋な関数。
//
// 考え方（docs/KAKEIBO-PLAN.md 4章）
//   今月の収入   = その月の income の合計（固定収入＝給与を含む）
//   今月の支出   = その月の expense の合計（固定費を含む）
//   今月の貯金額 = 収入 − 支出
//   自由に使えるお金 = 収入 − 支出 − 貯金目標
// 固定費も固定収入も月初に1件ずつ記録済みなので、どの式も支出を1回しか引かない。


/** 円グラフ・店舗の色に使うパレットの数（css の --swatch-1 … に対応） */
export const PALETTE_SIZE = 10;

/** 初期の家計簿カテゴリ（支出） */
export const DEFAULT_EXPENSE_CATEGORIES = [
  '食費',
  '日用品',
  '住居',
  '水道・光熱',
  '通信',
  '交通',
  '医療・衛生',
  '交際・娯楽',
  '衣服・美容',
  '教養・趣味',
  'サブスク',
  'その他',
];

/** 初期の家計簿カテゴリ（収入） */
export const DEFAULT_INCOME_CATEGORIES = ['給与', '賞与', '副収入', 'その他'];

/** YYYY-MM の最初の日と最後の日 */
export function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

/** その日付が属する月（YYYY-MM） */
export function monthOf(date) {
  return String(date).slice(0, 7);
}

/** その月から数えて n か月分の YYYY-MM（古い順。最後が month） */
export function lastMonths(month, n = 12) {
  const [y, m] = month.split('-').map(Number);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

/**
 * 月ごとの収入・支出の合計（年間グラフ用）
 * @param {Array} transactions 記録
 * @param {string[]} months lastMonths() の並び
 */
export function monthlyTotals(transactions, months) {
  const map = new Map(months.map((m) => [m, { month: m, expense: 0, income: 0 }]));
  for (const t of transactions) {
    const g = map.get(monthOf(t.date));
    if (g && (t.type === 'expense' || t.type === 'income')) g[t.type] += Number(t.amount) || 0;
  }
  return months.map((m) => map.get(m));
}

/** 金額の合計 */
export function sumAmount(list) {
  return list.reduce((s, x) => s + (Number(x.amount) || 0), 0);
}

/**
 * 月の集計
 * @param {Array} transactions その月の取引
 * @param {{ savingsGoal?: number }} opts
 */
export function summarize(transactions, { savingsGoal = 0, reserveAdd = 0, reserveUse = 0 } = {}) {
  const income = sumAmount(transactions.filter((t) => t.type === 'income'));
  const expense = sumAmount(transactions.filter((t) => t.type === 'expense'));
  const fixed = sumAmount(transactions.filter((t) => t.type === 'expense' && t.source === 'fixed'));
  const savings = income - expense;
  const goal = Math.max(0, Math.round(Number(savingsGoal) || 0));
  const add = Math.max(0, Math.round(Number(reserveAdd) || 0));
  const use = Math.max(0, Math.round(Number(reserveUse) || 0));
  // 貯金目標も予備費も無い時は「使えるお金」を出さない（貯金額とまったく同じ数字になるため）
  const planned = goal > 0 || add > 0 || use > 0;
  return {
    income,
    expense,
    fixed,
    variable: expense - fixed,
    savings,
    savingsGoal: goal,
    reserveAdd: add,
    reserveUse: use,
    free: planned ? income - expense - goal - add + use : null,
    toGoal: goal > 0 ? goal - savings : null,
    hasIncome: transactions.some((t) => t.type === 'income'),
    count: transactions.length,
  };
}

/**
 * 円グラフ・一覧用のまとまり（多い順）。ratio はその種類の合計に対する割合。
 * 固定費から入った記録は、カテゴリではなく**固定費そのもの**（名前と色）でまとめる。
 * @returns {Array<{key:string, categoryId:string|null, fixedCostId:string|null,
 *                  name:string, colorIndex:number, amount:number, ratio:number}>}
 */
export function byCategory(transactions, categories, fixedCosts = [], type = 'expense') {
  const rows = transactions.filter((t) => t.type === type);
  const total = sumAmount(rows);
  const catById = new Map(categories.map((c) => [c.id, c]));
  const fxById = new Map(fixedCosts.map((f) => [f.id, f]));
  const groups = new Map();

  for (const t of rows) {
    const fx = t.fixedCostId ? fxById.get(t.fixedCostId) : null;
    const c = fx ? null : catById.get(t.categoryId);
    const key = fx ? `fx:${fx.id}` : `c:${t.categoryId ?? ''}`;
    const g = groups.get(key) ?? {
      key,
      categoryId: fx ? null : (t.categoryId ?? null),
      fixedCostId: fx?.id ?? null,
      name: fx ? fx.name : (c?.name ?? '未分類'),
      colorIndex: (fx ? fx.colorIndex : c?.colorIndex) ?? 0,
      order: fx ? 10000 : (c?.defaultOrder ?? 9999),
      amount: 0,
    };
    g.amount += Number(t.amount) || 0;
    groups.set(key, g);
  }

  return [...groups.values()]
    .map((g) => ({ ...g, ratio: total ? g.amount / total : 0 }))
    .sort((a, b) => b.amount - a.amount || a.order - b.order || a.name.localeCompare(b.name, 'ja'));
}

/**
 * ドーナツグラフの区切り。SVG の円に stroke-dasharray / stroke-dashoffset で描くための値。
 * 一周を circumference（既定 100）として、各区切りの長さと開始位置を返す。
 */
export function donutSlices(rows, circumference = 100) {
  let offset = 0;
  return rows.map((r) => {
    const length = r.ratio * circumference;
    const slice = { ...r, length, offset };
    offset += length;
    return slice;
  });
}

/**
 * 貯金目標を決める。月ごとに違う額を入れられる。
 *   保存の形： { default: 50000, '2026-12': 80000 }（古い形の数値1つも読める）
 * @param {object|number|null} goals meta の savingsGoal
 * @param {string} month YYYY-MM
 * @returns {number} 決まらなければ 0
 */
export function resolveSavingsGoal(goals, month) {
  if (goals == null) return 0;
  if (typeof goals === 'number') return Math.max(0, Math.round(goals)); // 古い形
  const v = goals[month] ?? goals.default;
  return Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0;
}

/** その月にじかに入っている貯金目標（無ければ null）。設定画面で中身を出すのに使う */
export function rawSavingsGoal(goals, month) {
  if (goals == null || typeof goals === 'number') return month === null ? (goals ?? null) : null;
  const key = month === null ? 'default' : month;
  const v = goals[key];
  return Number.isFinite(Number(v)) ? Number(v) : null;
}

/** 月ごとの目標を入れ直した、新しい保存の形を作る */
export function withSavingsGoal(goals, month, amount) {
  const base = goals == null ? {} : typeof goals === 'number' ? { default: goals } : { ...goals };
  const key = month === null ? 'default' : month;
  if (amount == null) delete base[key];
  else base[key] = amount;
  return base;
}

/** YYYY-MM の差（月数） */
export function monthsBetween(from, to) {
  const [y1, m1] = from.split('-').map(Number);
  const [y2, m2] = to.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}

/**
 * 取引（収入・支出）の入力の検証と整形
 * @returns {{ ok:true, value:object } | { ok:false, errors:Record<string,string> }}
 */
export function validateTransactionInput(raw) {
  const errors = {};
  const type = raw.type === 'income' ? 'income' : 'expense';

  const amountText = String(raw.amount ?? '').replace(/[,円\s]/g, ''); // i18n-ignore
  const amount = amountText === '' ? NaN : Number(amountText);
  if (amountText === '') errors.amount = '金額を入力してください';
  else if (!Number.isInteger(amount) || amount <= 0 || amount > 100000000) errors.amount = '1円以上の整数で入力してください';

  if (!raw.categoryId) errors.categoryId = 'カテゴリを選んでください';

  const date = String(raw.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) errors.date = '日付を入力してください';

  const memo = String(raw.memo ?? '').trim();
  if (memo.length > 200) errors.memo = '200文字以内にしてください';

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      type,
      amount,
      date,
      categoryId: raw.categoryId,
      memo,
      storeId: raw.storeId || null,
      fixedCostId: raw.fixedCostId || null,
      source: raw.source === 'fixed' ? 'fixed' : 'manual',
    },
  };
}

// ===================== 予備費 =====================
//
// 「xか月でy円ためておき、出費が多すぎる月はそこから回す」ための積み立て。
// 貯金目標と同じく、毎月の「自由に使えるお金」から積立額を先に引く。
// 回した額（uses）はその月の「自由に使えるお金」に足し戻す。
//   保存の形： reserve      = { months: 4, amount: 100000, startMonth: '2026-12' }
//             reserveUses  = { '2026-12': 30000 }

/** 予備費の設定を整える（おかしい値は null） */
export function normalizeReserve(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const months = Math.floor(Number(raw.months));
  const amount = Math.round(Number(raw.amount));
  if (!Number.isFinite(months) || months < 1 || months > 60) return null;
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000) return null;
  const startMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(raw.startMonth ?? '')) ? String(raw.startMonth) : null;
  return { months, amount, startMonth };
}

/** 毎月積む額（4か月で10万円なら 25,000円） */
export function monthlyReserve(reserve) {
  const r = normalizeReserve(reserve);
  return r ? Math.round(r.amount / r.months) : 0;
}

/**
 * その月までの予備費の動き。始めた月から1か月ずつ積み、回した分を引く。
 * ためた額が目標に届いたらそれ以上は積まない（回した後はまた積む）。
 * @param {object|null} reserve 設定
 * @param {Record<string, number>} uses 月ごとに回した額
 * @param {string} month YYYY-MM
 * @returns {{target:number, monthly:number, add:number, use:number, before:number, balance:number, full:boolean}|null}
 */
export function reserveState(reserve, uses, month) {
  const r = normalizeReserve(reserve);
  if (!r) return null;
  const monthly = monthlyReserve(r);
  const start = r.startMonth && r.startMonth <= month ? r.startMonth : month;
  const used = uses && typeof uses === 'object' ? uses : {};
  let balance = 0;
  let add = 0;
  let use = 0;
  let before = 0;
  for (const m of lastMonths(month, monthsBetween(start, month) + 1)) {
    before = balance;
    add = Math.max(0, Math.min(monthly, r.amount - balance));
    balance += add;
    use = Math.min(balance, Math.max(0, Math.round(Number(used[m]) || 0)));
    balance -= use;
  }
  return { target: r.amount, monthly, add, use, before, balance, full: balance >= r.amount };
}

/** その月に回した額を入れ直した、新しい保存の形を作る */
export function withReserveUse(uses, month, amount) {
  const base = uses && typeof uses === 'object' ? { ...uses } : {};
  if (!amount) delete base[month];
  else base[month] = amount;
  return base;
}

/**
 * 予備費の設定の検証
 * @returns {{ ok:true, value:object } | { ok:false, errors:Record<string,string> }}
 */
export function validateReserveInput(raw) {
  const errors = {};
  const months = Math.floor(Number(raw.months));
  if (!Number.isFinite(months) || months < 1 || months > 60) errors.months = '1〜60か月で入力してください';

  const amountText = String(raw.amount ?? '').replace(/[,円\s]/g, ''); // i18n-ignore
  const amount = amountText === '' ? NaN : Number(amountText);
  if (amountText === '') errors.amount = '金額を入力してください';
  else if (!Number.isInteger(amount) || amount <= 0 || amount > 100000000) errors.amount = '1円以上の整数で入力してください';

  const startMonth = String(raw.startMonth ?? '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(startMonth)) errors.startMonth = '月を選んでください';

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { months, amount, startMonth } };
}

/** 金額の入力の検証（空欄は「設定しない」＝ null）。貯金目標で使う */
export function validateYenOrEmpty(raw) {
  const text = String(raw ?? '').replace(/[,円\s]/g, ''); // i18n-ignore
  if (text === '') return { ok: true, value: null };
  const n = Number(text);
  if (!Number.isInteger(n) || n < 0 || n > 100000000) return { ok: false, error: '0以上の整数（円）で入力してください' };
  return { ok: true, value: n };
}
