// 家計簿：月ごとの集計・予算・自由に使えるお金。画面や DB には依存しない純粋な関数。
//
// 考え方（docs/KAKEIBO-PLAN.md 4章）
//   今月の収入   = その月の income の合計（固定収入＝給与を含む）
//   今月の支出   = その月の expense の合計（固定費を含む）
//   今月の貯金額 = 収入 − 支出
//   自由に使えるお金 = 収入 − 支出 − 貯金目標
// 固定費も固定収入も月初に1件ずつ記録済みなので、どの式も支出を1回しか引かない。


import { addMonths } from './plans.js';

/** 円グラフ・店舗の色に使うパレットの数（css の --swatch-1 … に対応） */
export const PALETTE_SIZE = 10;

/** 初期の家計のカテゴリ（グループの名前・色と、中のカテゴリ。どちらも並び順どおり。v1.24） */
export const DEFAULT_EXPENSE_GROUPS = [
  { name: '食費', categories: ['健康', '嗜好', '外食'] }, // i18n-ignore
  { name: '体験', categories: ['恋愛', '友達', '知識', '趣味'] }, // i18n-ignore
  { name: '環境', categories: ['日用品', '仕事', 'インテリア'] }, // i18n-ignore
  { name: '美容', categories: ['服', 'サロン', 'コスメ'] }, // i18n-ignore
];

/** グループに入っていないカテゴリの色（パレットの最後の灰色がかった紺） */
const NO_GROUP_COLOR = PALETTE_SIZE - 1;
/** 濃淡の幅（％）。いちばん上はこれだけ白を、いちばん下はこれだけ黒を混ぜる */
const LIGHTEST = -50;
const DARKEST = 28;

/**
 * グループの色。上から順番に、パレットの色を割り当てる（最後の色はグループなし用なので使わない）
 * @returns {Map<string, number>} グループID → colorIndex
 */
export function expenseGroupColors(expenseGroups = []) {
  const sorted = [...expenseGroups].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  return new Map(sorted.map((g, i) => [g.id, i % NO_GROUP_COLOR]));
}

/**
 * カテゴリの色。グループの色をもとに、並び順が下になるほど濃くする
 * @returns {Map<string, {colorIndex:number, shade:number}>} カテゴリID → 色（js/ui/swatch.js の swatchColor に渡す）
 */
export function expenseCategoryColors(categories, expenseGroups = []) {
  const colors = new Map();
  const groupColors = expenseGroupColors(expenseGroups);
  for (const { group, items } of groupExpenseCategories(categories, expenseGroups)) {
    items.forEach((c, i) => {
      const shade = items.length > 1 ? Math.round(LIGHTEST + ((DARKEST - LIGHTEST) * i) / (items.length - 1)) : 0;
      colors.set(c.id, { colorIndex: group ? groupColors.get(group.id) : NO_GROUP_COLOR, shade });
    });
  }
  return colors;
}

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
    if (!g || t.reserve) continue; // 予備費から出した分は別枠なので入れない
    if (t.type === 'expense' || t.type === 'income') g[t.type] += Number(t.amount) || 0;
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
export function summarize(transactions, { savingsGoal = 0 } = {}) {
  const income = sumAmount(transactions.filter((t) => t.type === 'income'));
  // 予備費から出した支出は、ふだんの支出とは別に数える
  const normal = transactions.filter((t) => t.type === 'expense' && !t.reserve);
  const expense = sumAmount(normal);
  const reserveSpent = sumAmount(transactions.filter((t) => t.type === 'expense' && t.reserve));
  const fixed = sumAmount(normal.filter((t) => t.source === 'fixed'));
  const goal = Math.max(0, Math.round(Number(savingsGoal) || 0));
  // 予備費は家計とは別のお金なので、貯金額にも使えるお金にも関わらない
  const savings = income - expense;
  return {
    income,
    expense,
    reserveSpent,
    fixed,
    variable: expense - fixed,
    savings,
    savingsGoal: goal,
    // 貯金目標が無い時は「使えるお金」を出さない（貯金額とまったく同じ数字になるため）
    free: goal > 0 ? savings - goal : null,
    toGoal: goal > 0 ? goal - savings : null,
    hasIncome: transactions.some((t) => t.type === 'income'),
    count: transactions.length,
  };
}

/**
 * 円グラフ・一覧用のまとまり（多い順）。ratio はその種類の合計に対する割合。
 * 固定費から入った記録は、カテゴリではなく**固定費そのもの**（名前と色）でまとめる。
 * グループに入っているカテゴリは、グループで1つにまとめ、中のカテゴリを children に入れる
 * （children は並び順どおり＝色の薄い順）。
 * @returns {Array<{key:string, categoryId:string|null, fixedCostId:string|null, groupId:string|null,
 *                  name:string, colorIndex:number, shade:number, amount:number, ratio:number, children:Array}>}
 */
export function byCategory(transactions, categories, fixedCosts = [], type = 'expense', expenseGroups = []) {
  const rows = transactions.filter((t) => t.type === type);
  const total = sumAmount(rows);
  const catById = new Map(categories.map((c) => [c.id, c]));
  const fxById = new Map(fixedCosts.map((f) => [f.id, f]));
  const colors = expenseCategoryColors(categories, expenseGroups);
  const groupColors = expenseGroupColors(expenseGroups);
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
      ...(fx ? { colorIndex: fx.colorIndex ?? 0, shade: 0 } : (colors.get(t.categoryId) ?? { colorIndex: NO_GROUP_COLOR, shade: 0 })),
      order: fx ? 10000 : (c?.defaultOrder ?? 9999),
      amount: 0,
    };
    g.amount += Number(t.amount) || 0;
    groups.set(key, g);
  }

  // カテゴリをグループにまとめる
  const exById = new Map(expenseGroups.map((g) => [g.id, g]));
  const out = new Map();
  for (const row of groups.values()) {
    const g = exById.get(catById.get(row.categoryId)?.groupId);
    if (!g) {
      out.set(row.key, { ...row, groupId: null, children: [] });
      continue;
    }
    const key = `g:${g.id}`;
    const top = out.get(key) ?? {
      key,
      categoryId: null,
      fixedCostId: null,
      groupId: g.id,
      name: g.name,
      colorIndex: groupColors.get(g.id),
      shade: 0,
      order: g.sortOrder ?? 9999,
      amount: 0,
      children: [],
    };
    top.amount += row.amount;
    top.children.push({ ...row, groupId: g.id, children: [] });
    out.set(key, top);
  }

  const withRatio = (g) => ({ ...g, ratio: total ? g.amount / total : 0 });
  return [...out.values()]
    .map((g) => ({ ...withRatio(g), children: g.children.map(withRatio).sort((a, b) => a.order - b.order) }))
    .sort((a, b) => b.amount - a.amount || a.order - b.order || a.name.localeCompare(b.name, 'ja'));
}

/**
 * 家計のカテゴリをグループごとに分ける（グループの並び順。グループなしは最後に必ず1つ付ける）
 * @returns {Array<{ group: object|null, items: Array }>}
 */
export function groupExpenseCategories(categories, expenseGroups = []) {
  const sorted = [...expenseGroups].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const sections = [...sorted.map((group) => ({ group, items: [] })), { group: null, items: [] }];
  const byId = new Map(sections.map((s) => [s.group?.id ?? null, s]));
  for (const c of categories) (byId.get(c.groupId ?? null) ?? byId.get(null)).items.push(c);
  return sections;
}

/** カテゴリの名前（グループに入っていれば「食費・外食」） */
export function expenseCategoryName(category, expenseGroups = []) {
  const g = expenseGroups.find((x) => x.id === category?.groupId);
  return g ? `${g.name}・${category.name}` : (category?.name ?? ''); // i18n-ignore
}

/**
 * ドーナツグラフの区切り（js/domain/donut.js で使う）。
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

  // 収入と、固定費から入った記録はカテゴリを持たない
  if (type === 'expense' && !raw.fixedCostId && !raw.categoryId) errors.categoryId = 'カテゴリを選んでください';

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
      categoryId: raw.categoryId || null,
      memo,
      fixedCostId: raw.fixedCostId || null,
      source: raw.source === 'fixed' ? 'fixed' : 'manual',
      // 予備費から出した支出（ふだんの支出・貯金額とは別に数える）
      reserve: type === 'expense' && !!raw.reserve && raw.reserve !== 'false',
    },
  };
}

// ===================== 予備費 =====================
//
// 「xか月にy円まで」の、ふだんの家計とは別に使ってよいお金。
// ・毎月 y÷x ずつ枠が増える（たまる上限は y）
// ・記録に「予備費から出す」の印（reserve）を付けると、その支出は枠から引かれ、
//   支出・貯金額・自由に使えるお金には入らない
//   保存の形： reserve = { months: 4, amount: 100000, startMonth: '2026-12' }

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

/** 1か月あたりの目安（4か月に10万円なら 25,000円）。設定の画面で出すだけ */
export function monthlyReserve(reserve) {
  const r = normalizeReserve(reserve);
  return r ? Math.round(r.amount / r.months) : 0;
}

/**
 * その月が入っている予備費の期間（「4か月に10万円」なら4か月ひとまとまり）。
 * 始めた月から数えるので、月が変わっても同じ期間の間は同じ区切りになる。
 */
export function reservePeriod(reserve, month) {
  const r = normalizeReserve(reserve);
  if (!r) return null;
  const start = r.startMonth ?? month;
  const index = Math.floor(monthsBetween(start, month) / r.months);
  const from = addMonths(start, index * r.months);
  return { from, to: addMonths(from, r.months - 1), months: r.months };
}

/**
 * その月が入っている期間の予備費の使いぐあい。
 * 期間の間は、月が変わっても同じ枠・同じ記録を出す（記録の月を直せば、その月が入る期間に移る）。
 * @param {object|null} reserve 設定
 * @param {Array} reserveRows 予備費の印が付いた記録（全期間ぶん）
 * @param {string} month YYYY-MM
 * @returns {{target:number, months:number, from:string, to:string, rows:Array,
 *            spent:number, balance:number, over:boolean}|null}
 */
export function reserveState(reserve, reserveRows, month) {
  const r = normalizeReserve(reserve);
  if (!r) return null;
  const { from, to } = reservePeriod(r, month);
  const rows = (reserveRows ?? [])
    .filter((t) => {
      const m = monthOf(t.date);
      return m >= from && m <= to;
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const spent = sumAmount(rows);
  return { target: r.amount, months: r.months, from, to, rows, spent, balance: r.amount - spent, over: spent > r.amount };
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
