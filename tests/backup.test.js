import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBackup, parseBackup, backupFileName, CURRENT_SCHEMA_VERSION } from '../js/domain/backupFormat.js';

const sample = () =>
  buildBackup(
    {
      categories: [{ id: 'c1', name: '卵', defaultOrder: 1 }],
      products: [{ id: 'p1', name: '卵', categoryId: 'c1', inventoryUnit: 'パック', currentStock: 0, targetStock: 2 }],
      stores: [{ id: 's1', name: 'A', createdAt: 'x' }],
      storeShelfOrders: [{ id: 'o1', storeId: 's1', categoryId: 'c1', sortOrder: 1 }],
      shoppingListItems: [{ id: 'i1', productId: null, name: 'アイス', quantity: 1 }],
      priceRecords: [{ id: 'r1', productId: 'p1', storeId: 's1', price: 228, quantity: 1, purchasedAt: '2026-10-30' }],
    },
    '2026-10-30T00:00:00Z'
  );

test('書き出したものはそのまま読み込める', () => {
  const r = parseBackup(JSON.stringify(sample()));
  assert.equal(r.ok, true);
  assert.equal(r.backup.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(r.counts.products, 1);
  assert.equal(r.counts.priceRecords, 1);
});

test('壊れた JSON・別アプリのファイルは拒否', () => {
  assert.equal(parseBackup('{oops').ok, false);
  assert.equal(parseBackup('{"app":"other"}').ok, false);
  assert.equal(parseBackup('null').ok, false);
});

test('新しい版のバックアップは拒否', () => {
  const b = sample();
  b.schemaVersion = CURRENT_SCHEMA_VERSION + 1;
  assert.match(parseBackup(JSON.stringify(b)).error, /新しい版/);
});

test('項目の型が違うと拒否', () => {
  const b = sample();
  b.data.products[0].currentStock = -1;
  assert.equal(parseBackup(JSON.stringify(b)).ok, false);
  const c = sample();
  c.data.priceRecords[0].price = '228';
  assert.equal(parseBackup(JSON.stringify(c)).ok, false);
});

test('ID の重複・欠落は拒否', () => {
  const b = sample();
  b.data.stores.push({ id: 's1', name: 'B' });
  assert.match(parseBackup(JSON.stringify(b)).error, /重複/);
  const c = sample();
  delete c.data.categories[0].id;
  assert.equal(parseBackup(JSON.stringify(c)).ok, false);
});

test('ファイル名', () => {
  assert.equal(backupFileName(new Date(2026, 9, 30, 19, 5)), 'kesela-backup-20261030-1905.json');
});

test('版1のバックアップは最新の版に変換して読み込める', () => {
  const b = sample();
  b.schemaVersion = 1;
  delete b.settings;
  const r = parseBackup(JSON.stringify(b));
  assert.equal(r.ok, true);
  assert.equal(r.backup.schemaVersion, 12);
  assert.deepEqual(r.backup.data.plans, []);
  assert.equal(r.backup.data.budgets, undefined); // 版8 で予算はやめた
  assert.deepEqual(r.backup.data.foodGroups, []);
  assert.deepEqual(r.backup.data.products[0].consumption, { breakfast: 0, lunch: 0, dinner: 0 });
  assert.equal('stockUpdatedOn' in r.backup.data.products[0], false); // 版10 でやめた
  assert.deepEqual(r.backup.settings, {});
});

test('在庫数の小数は受け付ける', () => {
  const b = sample();
  b.data.products[0].currentStock = 1.4;
  assert.equal(parseBackup(JSON.stringify(b)).ok, true);
});

test('旧名（yuteli）のバックアップも読める', () => {
  const b = sample();
  b.app = 'yuteli';
  assert.equal(parseBackup(JSON.stringify(b)).ok, true);
});

test('バックアップ：目標メモ（settings.note）は文字列だけ受け付ける', () => {
  const data = { categories: [{ id: 'c1', name: '野菜', defaultOrder: 1 }] };
  const ok = parseBackup(JSON.stringify(buildBackup(data, '2026-11-13T00:00:00Z', { note: '# 目標' })));
  assert.equal(ok.ok, true);
  assert.equal(ok.backup.settings.note, '# 目標');
  const ng = parseBackup(JSON.stringify(buildBackup(data, '2026-11-13T00:00:00Z', { note: 1 })));
  assert.equal(ng.ok, false);
});

test('版9 → 版10：使わない項目・行を取り除き、足りない項目を埋める', () => {
  const b = {
    app: 'kesela',
    schemaVersion: 9,
    exportedAt: 'x',
    settings: {},
    data: {
      categories: [{ id: 'c1', name: 'きのこ', defaultOrder: 1 }],
      products: [{ id: 'p1', name: '卵', categoryId: 'c1', inventoryUnit: 'パック', stockUpdatedOn: 'x', autoAddSuppressed: false, currentStock: 1, targetStock: 2 }],
      stores: [{ id: 's1', name: 'A' }],
      storeShelfOrders: [{ id: 'o1', storeId: 's1', categoryId: 'c1', sortOrder: 1 }],
      shoppingListItems: [{ id: 'i1', productId: null, name: 'アイス', quantity: 1, unit: null, status: 'pending', type: 'temporary', source: 'manual' }],
      priceRecords: [
        { id: 'r1', productId: 'p1', storeId: 's1', price: 228, quantity: 1, rawName: null, purchasedAt: '2026-10-30' },
        { id: 'r2', productId: 'p1', storeId: 's1', price: 500, quantity: 2, rawName: null, purchasedAt: '2026-10-30' },
      ],
      plans: [
        { id: 'a', kind: 'buy', title: '安い', price: 1, month: '2027-01', done: false },
        { id: 'b', kind: 'buy', title: '高い', price: 9, month: '2027-01', done: false },
      ],
      expenseCategories: [
        { id: 'e1', name: '外食', type: 'expense', colorIndex: 1, defaultOrder: 1 },
        { id: 'e2', name: '給与', type: 'income', colorIndex: 0, defaultOrder: 2 },
      ],
      transactions: [{ id: 't1', type: 'expense', amount: 1, date: '2026-12-01', categoryId: 'e1', storeId: null, fixedCostId: null, source: 'manual' }],
      fixedCosts: [{ id: 'f1', name: '給与', type: 'income', amount: 1, categoryId: 'e2', startMonth: '2026-11', endMonth: null }],
    },
  };
  const r = parseBackup(JSON.stringify(b));
  assert.equal(r.ok, true, r.error);
  const d = r.backup.data;
  assert.equal('storeShelfOrders' in d, false);
  assert.deepEqual(d.categories[0], { id: 'c1', name: 'きのこ', defaultOrder: 1, icon: 'mushroom', colorIndex: 8 });
  assert.deepEqual(d.products[0], { id: 'p1', name: '卵', categoryId: 'c1', currentStock: 1, targetStock: 2, trackStock: true });
  assert.deepEqual(d.shoppingListItems[0], { id: 'i1', productId: null, name: 'アイス', quantity: 1, source: 'manual' });
  assert.deepEqual(d.priceRecords.map((x) => [x.price, 'quantity' in x, 'rawName' in x]), [[228, false, false], [250, false, false]]);
  assert.deepEqual(d.plans.map((p) => [p.id, p.sortOrder, 'done' in p]), [['a', 2, false], ['b', 1, false]]); // 今の見た目（金額の大きい順）のまま
  assert.deepEqual(d.expenseCategories, [{ id: 'e1', name: '外食', colorIndex: 1, defaultOrder: 1, groupId: null }]);
  assert.equal('storeId' in d.transactions[0], false);
  assert.deepEqual([d.fixedCosts[0].colorIndex, d.fixedCosts[0].everyMonths, 'categoryId' in d.fixedCosts[0]], [0, 1, false]);
  // もう一度通しても変わらない
  const again = parseBackup(JSON.stringify(buildBackup(d, 'x')));
  assert.deepEqual(again.backup.data, d);
});
