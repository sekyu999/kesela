// 家計簿の計算（月の集計・予算・カテゴリ別・貯金ペース・達成見込み）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PALETTE_ORDER } from '../js/ui/swatch.js';
import {
  monthRange,
  monthOf,
  summarize,
  byCategory,
  donutSlices,
  monthsBetween,
  validateTransactionInput,
  validateYenOrEmpty,
  normalizeReserve,
  reservePeriod,
  reserveState,
  reserveDays,
  validateReserveInput,
  expenseCategoryName,
  fillCategoryColors,
  nextCategoryColor,
  PALETTE_SIZE,
  expenseGroupColors,
  fillGroupColors,
  nextGroupColor,
  groupExpenseCategories,
} from '../js/domain/kakeibo.js';

const tx = (type, amount, extra = {}) => ({ type, amount, date: '2026-11-10', categoryId: 'c1', source: 'manual', ...extra });

test('月の範囲は末日まで（うるう年も）', () => {
  assert.deepEqual(monthRange('2026-11'), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(monthRange('2026-02'), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(monthRange('2028-02'), { from: '2028-02-01', to: '2028-02-29' });
  assert.equal(monthOf('2026-11-10'), '2026-11');
});

test('貯金額は収入−支出、固定費は支出に含まれる（二重に数えない）', () => {
  const s = summarize([
    tx('income', 300000, { source: 'fixed' }),
    tx('expense', 80000, { source: 'fixed' }),
    tx('expense', 12000, { source: 'fixed' }),
    tx('expense', 32000),
  ]);
  assert.equal(s.income, 300000);
  assert.equal(s.expense, 124000);
  assert.equal(s.fixed, 92000);
  assert.equal(s.variable, 32000);
  assert.equal(s.savings, 176000);
});

test('使えるお金は収入−支出−貯金目標。目標がなければ出さない', () => {
  const rows = [tx('income', 300000), tx('expense', 120000)];
  assert.equal(summarize(rows, { savingsGoal: 50000 }).free, 130000);
  assert.equal(summarize(rows, { savingsGoal: 50000 }).toGoal, -130000);
  assert.equal(summarize(rows).free, null);
  assert.equal(summarize(rows, { savingsGoal: 0 }).free, null);
});

test('収入が1件も無いと分かる（固定収入の未登録を知らせる用）', () => {
  assert.equal(summarize([tx('expense', 1000)]).hasIncome, false);
  assert.equal(summarize([tx('income', 1)]).hasIncome, true);
});

test('カテゴリ別は多い順、割合は支出合計に対して', () => {
  const cats = [
    { id: 'c1', name: '食費', colorIndex: 0 },
    { id: 'c2', name: '日用品', colorIndex: 1 },
  ];
  const rows = byCategory([tx('expense', 30000), tx('expense', 10000, { categoryId: 'c2' }), tx('income', 99999)], cats, []);
  assert.deepEqual(
    rows.map((r) => [r.name, r.amount, Math.round(r.ratio * 100)]),
    [
      ['食費', 30000, 75],
      ['日用品', 10000, 25],
    ]
  );
});

test('固定費はカテゴリではなく固定費の名前と色でまとめる', () => {
  const cats = [{ id: 'c1', name: '食費', colorIndex: 0 }];
  const fixed = [{ id: 'f1', name: '家賃', colorIndex: 4 }];
  const rows = byCategory(
    [
      tx('expense', 80000, { categoryId: null, fixedCostId: 'f1', source: 'fixed' }),
      tx('expense', 12000, { categoryId: null, fixedCostId: 'f1', source: 'fixed' }),
      tx('expense', 30000),
    ],
    cats,
    fixed
  );
  assert.deepEqual(
    rows.map((r) => [r.name, r.amount, r.colorIndex, r.fixedCostId]),
    [
      ['家賃', 92000, 4, 'f1'],
      ['食費', 30000, 0, null],
    ]
  );
});

test('ドーナツの区切りは前の分だけずれる', () => {
  const slices = donutSlices([{ ratio: 0.5 }, { ratio: 0.3 }, { ratio: 0.2 }]);
  assert.deepEqual(
    slices.map((s) => [s.length, s.offset]),
    [
      [50, 0],
      [30, 50],
      [20, 80],
    ]
  );
});

test('年月の差を数えられる（隔月の判定などで使う）', () => {
  assert.equal(monthsBetween('2026-11', '2027-03'), 4);
  assert.equal(monthsBetween('2026-11', '2026-11'), 0);
  assert.equal(monthsBetween('2027-01', '2026-11'), -2);
});

test('記録の入力：金額は1円以上の整数、カテゴリと日付は必須', () => {
  const base = { type: 'expense', amount: '1,280', categoryId: 'c1', date: '2026-11-20' };
  assert.equal(validateTransactionInput(base).value.amount, 1280);
  assert.equal(validateTransactionInput({ ...base, amount: '' }).errors.amount, '金額を入力してください');
  assert.equal(validateTransactionInput({ ...base, amount: '0' }).ok, false);
  assert.equal(validateTransactionInput({ ...base, amount: '1.5' }).ok, false);
  assert.equal(validateTransactionInput({ ...base, categoryId: '' }).ok, false);
  assert.equal(validateTransactionInput({ ...base, date: '2026-13-01' }).ok, false);
  assert.equal(validateTransactionInput({ ...base, type: 'income' }).value.type, 'income');
});

test('金額の入力（貯金目標）：空欄は「設定しない」', () => {
  assert.deepEqual(validateYenOrEmpty(''), { ok: true, value: null });
  assert.deepEqual(validateYenOrEmpty('200,000'), { ok: true, value: 200000 });
  assert.equal(validateYenOrEmpty('-1').ok, false);
});

test('貯金目標は月ごとに決められる（古い形の数値1つも読める）', async () => {
  const { resolveSavingsGoal, rawSavingsGoal, withSavingsGoal } = await import('../js/domain/kakeibo.js');
  const goals = { default: 50000, '2026-12': 80000 };
  assert.equal(resolveSavingsGoal(goals, '2026-11'), 50000); // 既定にさかのぼる
  assert.equal(resolveSavingsGoal(goals, '2026-12'), 80000); // その月の分が優先
  assert.equal(resolveSavingsGoal(null, '2026-11'), 0);
  assert.equal(resolveSavingsGoal(30000, '2026-11'), 30000); // 古い形

  assert.equal(rawSavingsGoal(goals, null), 50000);
  assert.equal(rawSavingsGoal(goals, '2026-12'), 80000);
  assert.equal(rawSavingsGoal(goals, '2026-11'), null); // その月にはじかに入っていない

  assert.deepEqual(withSavingsGoal(goals, '2026-11', 60000), { default: 50000, '2026-12': 80000, '2026-11': 60000 });
  assert.deepEqual(withSavingsGoal(goals, '2026-12', null), { default: 50000 }); // 空欄で既定に戻す
  assert.deepEqual(withSavingsGoal(30000, null, 40000), { default: 40000 }); // 古い形からも作れる
});

// ===================== 予備費 =====================

const RESERVE = { months: 4, amount: 100000, startMonth: '2026-09' };
const used = (date, amount) => ({ type: 'expense', amount, date, reserve: true });

test('予備費の期間は、始めた月からxか月ずつ', () => {
  assert.deepEqual(reservePeriod(RESERVE, '2026-09'), { from: '2026-09', to: '2026-12', months: 4 });
  assert.deepEqual(reservePeriod(RESERVE, '2026-12'), { from: '2026-09', to: '2026-12', months: 4 });
  assert.deepEqual(reservePeriod(RESERVE, '2027-01'), { from: '2027-01', to: '2027-04', months: 4 });
});

test('期間の間は、月が変わっても同じ枠・同じ記録を出す', () => {
  const rows = [used('2026-09-10', 30000), used('2026-12-02', 20000), used('2027-01-05', 5000)];
  const nov = reserveState(RESERVE, rows, '2026-11');
  assert.equal(nov.spent, 50000);
  assert.equal(nov.balance, 50000);
  assert.equal(nov.rows.length, 2);
  // 12月も同じ中身（期間が同じ）
  assert.deepEqual(reserveState(RESERVE, rows, '2026-12').rows.map((r) => r.date), nov.rows.map((r) => r.date));
  // 次の期間に入ると、その期間の記録だけになる
  const jan = reserveState(RESERVE, rows, '2027-01');
  assert.equal(jan.spent, 5000);
  assert.equal(jan.rows.length, 1);
});

test('予備費の期間のあと何日は、今日を含めて末日まで数える', () => {
  const p = reservePeriod(RESERVE, '2026-12'); // 9月〜12月 = 122日
  assert.deepEqual(reserveDays(p, '2026-09-01'), { day: 1, totalDays: 122, daysLeft: 122 });
  assert.deepEqual(reserveDays(p, '2026-12-25'), { day: 116, totalDays: 122, daysLeft: 7 });
  assert.deepEqual(reserveDays(p, '2026-12-31'), { day: 122, totalDays: 122, daysLeft: 1 });
  // 期間の外なら出さない
  assert.equal(reserveDays(p, '2027-01-01'), null);
  assert.equal(reserveDays(p, '2026-08-31'), null);
});

test('枠より使えば使いすぎが分かる', () => {
  const over = reserveState(RESERVE, [used('2026-09-01', 120000)], '2026-10');
  assert.equal(over.balance, -20000);
  assert.equal(over.over, true);
});

test('予備費の設定がなければ何も出さない', () => {
  assert.equal(reserveState(null, [], '2026-11'), null);
  assert.equal(normalizeReserve({ months: 0, amount: 100 }), null);
  assert.equal(normalizeReserve({ months: 4, amount: -1 }), null);
  assert.deepEqual(validateReserveInput({ months: 4, amount: '100000', startMonth: '2026-12' }).value, {
    months: 4,
    amount: 100000,
    startMonth: '2026-12',
  });
});

test('予備費から出した支出は、支出・貯金額・使えるお金に入らない', () => {
  const rows = [tx('income', 300000), tx('expense', 200000), { ...tx('expense', 30000), reserve: true }];
  const s = summarize(rows, { savingsGoal: 50000 });
  assert.equal(s.expense, 200000);
  assert.equal(s.reserveSpent, 30000);
  // 予備費は家計とは別のお金：貯金額も使えるお金も、予備費に左右されない
  assert.equal(s.savings, 300000 - 200000);
  assert.equal(s.free, 100000 - 50000);
  assert.equal(summarize(rows).free, null);
});

test('グループに入っているカテゴリは、グループでまとめて中に内訳を持つ', () => {
  const groups = [{ id: 'g', name: '食費', colorIndex: 1, sortOrder: 1 }];
  const cats = [
    { id: 'a', name: '必需', type: 'expense', colorIndex: 1, defaultOrder: 1, groupId: 'g' },
    { id: 'b', name: '外食', type: 'expense', colorIndex: 2, defaultOrder: 2, groupId: 'g' },
    { id: 'c', name: '日用品', type: 'expense', colorIndex: 3, defaultOrder: 3 },
    { id: 'd', name: '消えたグループ', type: 'expense', colorIndex: 3, defaultOrder: 4, groupId: 'none' },
  ];
  const T = (categoryId, amount) => ({ type: 'expense', categoryId, amount });
  const r = byCategory([T('a', 300), T('b', 100), T('c', 500), T('b', 100)], cats, [], 'expense', groups);
  assert.deepEqual(r.map((x) => [x.name, x.amount, x.ratio]), [['食費', 500, 0.5], ['日用品', 500, 0.5]]);
  assert.deepEqual(r[0].children.map((x) => [x.name, x.amount, x.ratio]), [['必需', 300, 0.3], ['外食', 200, 0.2]]);
  assert.equal(expenseCategoryName(cats[1], groups), '食費・外食');
  assert.equal(expenseCategoryName(cats[2], groups), '日用品');
  // グループなしは最後。なくなったグループのカテゴリもそこに入る
  assert.deepEqual(groupExpenseCategories(cats, groups).map((s) => [s.group?.name ?? null, s.items.map((c) => c.id)]), [['食費', ['a', 'b']], [null, ['c', 'd']]]);
});

test('カテゴリの色：ない物だけに、画面の並び順で、使っていない色を入れる', () => {
  const groups = [{ id: 'g', name: 'g', sortOrder: 2 }, { id: 'h', name: 'h', sortOrder: 1 }];
  const cats = () => [
    { id: 'a', defaultOrder: 2, groupId: 'g' },
    { id: 'b', defaultOrder: 1, groupId: 'g', colorIndex: 11 },
    { id: 'c', defaultOrder: 3, groupId: 'h' },
  ];
  const x = cats();
  fillCategoryColors(x, groups);
  assert.equal(x[1].colorIndex, 11); // 選んである色は変えない
  assert.equal(new Set(x.map((c) => c.colorIndex)).size, 3);
  const y = cats().reverse(); // 読み込んだ順が違っても同じ結果（2台の端末で別々に整理しても食い違わない）
  fillCategoryColors(y, groups);
  assert.deepEqual(y.reverse(), x);
  // 24色を使い切るまで重ならない
  const many = Array.from({ length: PALETTE_SIZE }, (_, i) => ({ id: `${i}`, defaultOrder: i }));
  fillCategoryColors(many);
  assert.equal(new Set(many.map((c) => c.colorIndex)).size, PALETTE_SIZE);
  assert.ok(Number.isInteger(nextCategoryColor(many)));
});

test('色を選ぶ欄は、パレットの全部の色を1回ずつ並べ、css にも同じ数の色がある', () => {
  assert.deepEqual([...PALETTE_ORDER].sort((a, b) => a - b), Array.from({ length: PALETTE_SIZE }, (_, i) => i));
  const css = readFileSync(new URL('../css/base.css', import.meta.url), 'utf8');
  for (let i = 1; i <= PALETTE_SIZE; i++) assert.equal(css.split(` --swatch-${i}:`).length - 1, 2, `--swatch-${i}（明・暗）`);
});

test('固定費から入った記録・収入は、カテゴリがなくても直せる', () => {
  const base = { amount: '100', date: '2026-12-01' };
  assert.equal(validateTransactionInput({ ...base, type: 'expense' }).ok, false);
  assert.equal(validateTransactionInput({ ...base, type: 'expense', fixedCostId: 'f' }).ok, true);
  assert.equal(validateTransactionInput({ ...base, type: 'income' }).ok, true);
});

test('グループの色：選んだ色を使い、並べ替えても変わらない。ない物だけ上から順番の色', () => {
  const groups = [{ id: 'b', sortOrder: 2 }, { id: 'a', sortOrder: 1 }, { id: 'c', sortOrder: 3, colorIndex: 20 }];
  fillGroupColors(groups);
  assert.deepEqual(groups.map((g) => [g.id, g.colorIndex]), [['b', 1], ['a', 0], ['c', 20]]);
  groups[0].sortOrder = 0; // いちばん上へ
  assert.equal(expenseGroupColors(groups).get('b'), 1);
  assert.equal(nextGroupColor(groups), 2);
});
