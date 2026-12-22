import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryLook } from '../js/domain/categoryLook.js';
import { CATEGORY_ICONS } from '../js/ui/categoryIcons.js';
import { DEFAULT_CATEGORIES } from '../js/domain/categories.js';

test('カテゴリの見た目：選んだ物が優先、なければ名前から決める', () => {
  assert.deepEqual(categoryLook({ name: '野菜' }), { icon: 'carrot', colorIndex: 2 });
  assert.deepEqual(categoryLook({ name: '野菜', icon: 'leafy', colorIndex: 0 }), { icon: 'leafy', colorIndex: 0 });
  assert.equal(categoryLook({ name: '自分で作った' }).icon, 'tag');
  assert.equal(categoryLook(null).icon, 'tag');
});

test('初期カテゴリには、すべて違うアイコンが付く', () => {
  const icons = DEFAULT_CATEGORIES.map((name) => categoryLook({ name }).icon);
  assert.equal(new Set(icons).size, icons.length);
  for (const i of icons) assert.ok(CATEGORY_ICONS[i], i);
});
