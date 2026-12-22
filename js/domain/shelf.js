// カテゴリごとのまとめ。画面や DB には依存しない純粋な関数。

/**
 * 項目をカテゴリごとのグループに分け、カテゴリの並び順で返す。
 * カテゴリのない項目・存在しないカテゴリの項目は最後の「その他（未分類）」にまとめる。
 * @template T
 * @param {T[]} items categoryId を持つ項目
 * @param {Array<{id:string,name:string}>} categories 並び順どおりのカテゴリ
 * @param {(a:T,b:T)=>number} [compare] グループ内の並び
 * @returns {Array<{ categoryId: string|null, name: string, icon?: string, colorIndex?: number, items: T[] }>}
 */
export function groupByCategory(items, categories, compare) {
  const groups = categories.map((c) => ({ categoryId: c.id, name: c.name, icon: c.icon, colorIndex: c.colorIndex, items: [] }));
  const byId = new Map(groups.map((g) => [g.categoryId, g]));
  const rest = { categoryId: null, name: '未分類', items: [] };
  for (const it of items) (byId.get(it.categoryId) ?? rest).items.push(it);
  const result = [...groups, rest].filter((g) => g.items.length);
  if (compare) result.forEach((g) => g.items.sort(compare));
  return result;
}
