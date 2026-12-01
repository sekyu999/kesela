// 家計簿の計算（月の集計・予算・カテゴリ別・貯金ペース・達成見込み）
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  monthlyReserve,
  reserveState,
  withReserveUse,
  validateReserveInput,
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

test('予備費は毎月ならして積み、目標を超えて積まない', () => {
  assert.equal(monthlyReserve(RESERVE), 25000);
  assert.equal(reserveState(RESERVE, {}, '2026-09').balance, 25000);
  assert.equal(reserveState(RESERVE, {}, '2026-11').balance, 75000);
  const full = reserveState(RESERVE, {}, '2026-12');
  assert.equal(full.balance, 100000);
  assert.equal(full.full, true);
  // たまりきった後は積まない
  assert.equal(reserveState(RESERVE, {}, '2027-03').balance, 100000);
  assert.equal(reserveState(RESERVE, {}, '2027-03').add, 0);
});

test('予備費から回した分は残高から引かれ、翌月からまた積む', () => {
  const uses = { '2026-11': 50000 };
  assert.equal(reserveState(RESERVE, uses, '2026-11').balance, 25000);
  assert.equal(reserveState(RESERVE, uses, '2026-11').use, 50000);
  assert.equal(reserveState(RESERVE, uses, '2026-12').balance, 50000);
  // ためた額より多くは回せない（残高までに収める）
  assert.equal(reserveState(RESERVE, { '2026-09': 999999 }, '2026-09').balance, 0);
});

test('予備費の設定がなければ何も出さない', () => {
  assert.equal(reserveState(null, {}, '2026-11'), null);
  assert.equal(normalizeReserve({ months: 0, amount: 100 }), null);
  assert.equal(normalizeReserve({ months: 4, amount: -1 }), null);
  assert.deepEqual(validateReserveInput({ months: 4, amount: '100000', startMonth: '2026-12' }).value, {
    months: 4,
    amount: 100000,
    startMonth: '2026-12',
  });
});

test('自由に使えるお金は、積立を引いて回した分を足す', () => {
  const rows = [tx('income', 300000), tx('expense', 200000)];
  const s = summarize(rows, { savingsGoal: 50000, reserveAdd: 25000, reserveUse: 10000 });
  assert.equal(s.free, 300000 - 200000 - 50000 - 25000 + 10000);
  // 貯金目標がなくても、予備費があれば出す
  assert.equal(summarize(rows, { reserveAdd: 25000 }).free, 75000);
  assert.equal(summarize(rows).free, null);
});

test('回した額は月ごとに保存し、0 なら消す', () => {
  assert.deepEqual(withReserveUse({}, '2026-11', 30000), { '2026-11': 30000 });
  assert.deepEqual(withReserveUse({ '2026-11': 30000 }, '2026-11', 0), {});
});
