import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRefresh } from '../js/domain/shoppingList.js';
import { groupByCategory } from '../js/domain/shelf.js';

const P = (id, cur, tgt, extra = {}) => ({
  id,
  name: id,
  categoryId: 'c1',
  currentStock: cur,
  targetStock: tgt,
  autoAddSuppressed: false,
  ...extra,
});

test('不足している商品だけが追加され、必要数 = 目標 − 現在庫', () => {
  const { toAdd } = planRefresh([P('卵', 0, 2), P('牛乳', 1, 3), P('納豆', 2, 2)], []);
  assert.deepEqual(
    toAdd.map((a) => [a.name, a.quantity]),
    [
      ['卵', 2],
      ['牛乳', 2],
    ]
  );
});

test('すでにリストにある商品は重複追加しない（何度更新しても同じ）', () => {
  const products = [P('卵', 0, 2)];
  const items = [{ id: 'i1', productId: '卵', name: '卵', categoryId: 'c1', quantity: 2 }];
  const r = planRefresh(products, items);
  assert.equal(r.toAdd.length, 0);
  assert.equal(r.toUpdate.length, 0);
});

test('リストにある商品の数量は最新の不足数にそろえる', () => {
  const items = [{ id: 'i1', productId: '卵', name: '卵', categoryId: 'c1', quantity: 2 }];
  const r = planRefresh([P('卵', 1, 4)], items);
  assert.deepEqual(r.toUpdate, [{ id: 'i1', changes: { quantity: 3 } }]);
});

test('在庫が足りても未購入の項目は消さない（持ち越し）', () => {
  const items = [{ id: 'i1', productId: '卵', name: '卵', categoryId: 'c1', quantity: 2 }];
  const r = planRefresh([P('卵', 5, 2)], items);
  assert.equal(r.toAdd.length, 0);
  assert.equal(r.toUpdate.length, 0);
});

test('購入済みにした商品も、不足があれば次の更新で追加する（v1.10 で抑制をやめた）', () => {
  const r = planRefresh([P('卵', 0, 2, { autoAddSuppressed: true })], []);
  assert.equal(r.toAdd.length, 1);
});

test('手動追加の一時項目には触れない', () => {
  const items = [{ id: 't1', productId: null, name: 'アイス', quantity: 1 }];
  const r = planRefresh([P('卵', 0, 1)], items);
  assert.equal(r.toAdd.length, 1);
  assert.equal(r.toUpdate.length, 0);
});

test('カテゴリごとにまとめ、カテゴリなしは最後', () => {
  const cats = [
    { id: 'a', name: '野菜' },
    { id: 'b', name: '肉' },
  ];
  const groups = groupByCategory(
    [
      { n: 1, categoryId: 'b' },
      { n: 2, categoryId: null },
      { n: 3, categoryId: 'a' },
    ],
    cats
  );
  assert.deepEqual(groups.map((g) => g.name), ['野菜', '肉', '未分類']);
});
