import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseReadings, matchMemo, predictMemos, categoryOfMemo } from '../js/domain/memoPredict.js';
import { ROOT } from '../tools/appFiles.mjs';

const readings = parseReadings(JSON.parse(readFileSync(`${ROOT}/data/kanji.json`, 'utf8')).readings);
const today = '2026-12-23';
const row = (memo, amount, categoryId, date = '2026-12-10') => ({ memo, amount, categoryId, date, createdAt: date });
const rows = [
  row('タバコ', 500, 'like'),
  row('タバコ', 500, 'like', '2026-12-01'),
  row('コーヒー', 480, 'like', '2026-12-20'),
  row('駐車場', 550, 'love'),
  row('映画', 2000, 'love', '2026-12-20'),
  row('業務スーパー', 3200, 'food'),
];

test('漢字のメモを読みの途中で見つける（濁点・小さい文字・カタカナは区別しない）', () => {
  for (const q of ['き', 'ぎ', 'ぎょ', 'ぎょうむ', 'ぎょうむす', 'ギョウム', '業', '業務す', 'ぎょうm'])
    assert.equal(matchMemo('業務スーパー', q, readings), 2, q);
  assert.equal(matchMemo('駐車場', 'ちゅうしゃじょう', readings), 2);
  assert.equal(matchMemo('食べ物', 'たべもの', readings), 2);
  assert.equal(matchMemo('学校', 'がっこう', readings), 2);
  assert.equal(matchMemo('業務スーパー', 'すーぱ', readings), 1);
  assert.equal(matchMemo('業務スーパー', 'か', readings), 0);
});

test('金額とカテゴリから候補を出す', () => {
  assert.equal(predictMemos(rows, { amount: 500, categoryId: 'like', today, readings })[0], 'タバコ');
  assert.equal(predictMemos(rows, { amount: 550, categoryId: 'love', today, readings })[0], '駐車場');
  // カテゴリを選んだら、ほかのカテゴリのメモは出さない
  assert.deepEqual(predictMemos(rows, { amount: 3200, categoryId: 'love', today, readings }).sort(), ['映画', '駐車場']);
  // 金額だけの時は、同じ金額の物だけ
  assert.deepEqual(predictMemos(rows, { amount: 550, today, readings }), ['駐車場']);
});

test('文字を入れたら、カテゴリが違っても文字に合う物を出す。入力済みと同じ物は出さない', () => {
  assert.deepEqual(predictMemos(rows, { text: 'き', categoryId: 'like', today, readings }), ['業務スーパー']);
  assert.deepEqual(predictMemos(rows, { text: 'タバコ', today, readings }), []);
});

test('メモから前回のカテゴリを引く。なくなったカテゴリは使わない', () => {
  const list = [row('コンビニ', 300, 'a', '2026-11-01'), row('コンビニ', 300, 'b', '2026-12-01'), row('コンビニ', 300, 'x', '2026-12-05')];
  assert.equal(categoryOfMemo(list, 'コンビニ', new Set(['a', 'b'])), 'b');
  assert.equal(categoryOfMemo(list, 'なし', new Set(['a'])), null);
});
