// 家計簿のカテゴリ（食材の categories とは別物）の読み書き
import { db } from './db.js';
import { newId } from '../lib/util.js';
import { nameKey } from '../domain/product.js';
import { ValidationError } from './productRepo.js';
import { PALETTE_SIZE } from '../domain/kakeibo.js';
import { t } from '../lib/i18n.js';

/** 並び順どおりの全カテゴリ（支出・収入の両方） */
export async function listExpenseCategories() {
  const all = await db.expenseCategories.toArray();
  return all.sort((a, b) => a.defaultOrder - b.defaultOrder);
}

/** 支出用または収入用だけ */
export async function listByType(type) {
  const all = await listExpenseCategories();
  return all.filter((c) => c.type === type);
}

function checkName(raw) {
  const name = String(raw ?? '').trim();
  if (!name) throw new ValidationError({ name: 'カテゴリ名を入力してください' });
  if (name.length > 20) throw new ValidationError({ name: '20文字以内にしてください' });
  return name;
}

/** 同じグループの中では、同じ名前を付けられない（別のグループなら「その他」などが重なってもよい） */
function assertUnique(all, { name, type, groupId }, exceptId) {
  const key = nameKey(name);
  const dup = all.some((c) => c.id !== exceptId && c.type === type && (c.groupId ?? null) === groupId && nameKey(c.name) === key);
  if (dup) throw new ValidationError({ name: '同じ名前のカテゴリがすでにあります' });
}

export async function addExpenseCategory({ name: rawName, colorIndex = null, groupId = null, type = 'expense' }) {
  const name = checkName(rawName);
  return db.transaction('rw', db.expenseCategories, async () => {
    const all = await db.expenseCategories.toArray();
    assertUnique(all, { name, type, groupId: groupId || null });
    const cat = {
      id: newId(),
      name,
      type,
      colorIndex: colorIndex == null ? all.length % PALETTE_SIZE : Number(colorIndex) || 0, // フォームからは文字で来る
      groupId: groupId || null,
      defaultOrder: Math.max(0, ...all.map((c) => c.defaultOrder)) + 1,
    };
    await db.expenseCategories.add(cat);
    return cat;
  });
}

export async function updateExpenseCategory(id, { name: rawName, colorIndex, groupId }) {
  const name = checkName(rawName);
  await db.transaction('rw', db.expenseCategories, async () => {
    const all = await db.expenseCategories.toArray();
    const me = all.find((c) => c.id === id);
    if (!me) return;
    const next = groupId || null;
    assertUnique(all, { name, type: me.type, groupId: next }, id);
    const changes = { name, colorIndex: Number(colorIndex) || 0, groupId: next };
    // 別のグループに移したら、そのグループの最後に置く
    if (next !== (me.groupId ?? null)) changes.defaultOrder = Math.max(0, ...all.map((c) => c.defaultOrder)) + 1;
    await db.expenseCategories.update(id, changes);
  });
}

/**
 * ドラッグで動かした時：グループと、その中の並びを変える
 * @param {string|null} groupId 移した先（グループなしは空）
 * @param {{beforeId?:string|null, afterId?:string|null}} at 置いた場所のすぐ下・すぐ上のカテゴリ
 */
export async function moveExpenseCategory(id, groupId, { beforeId = null, afterId = null } = {}) {
  await db.transaction('rw', db.expenseCategories, async () => {
    const all = await listExpenseCategories();
    const me = all.find((c) => c.id === id);
    if (!me) return;
    const next = groupId || null;
    if (next !== (me.groupId ?? null)) assertUnique(all, { name: me.name, type: me.type, groupId: next }, id);
    const ids = all.filter((c) => c.type === me.type && (c.groupId ?? null) === next && c.id !== id).map((c) => c.id);
    const at = beforeId ? ids.indexOf(beforeId) : afterId ? ids.indexOf(afterId) + 1 : ids.length;
    ids.splice(at < 0 ? ids.length : at, 0, id);
    await db.expenseCategories.update(id, { groupId: next });
    for (let i = 0; i < ids.length; i++) await db.expenseCategories.update(ids[i], { defaultOrder: i + 1 });
  });
}

// ===================== グループ =====================

/** 並び順どおりの全グループ */
export async function listExpenseGroups() {
  const all = await db.expenseGroups.toArray();
  return all.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

/** グループを保存する（id がなければ新規） */
export async function saveExpenseGroup(id, { name: rawName, colorIndex }) {
  const name = String(rawName ?? '').trim();
  if (!name) throw new ValidationError({ name: 'グループ名を入力してください' });
  if (name.length > 20) throw new ValidationError({ name: '20文字以内にしてください' });
  return db.transaction('rw', db.expenseGroups, async () => {
    const all = await db.expenseGroups.toArray();
    if (all.some((g) => g.id !== id && nameKey(g.name) === nameKey(name))) {
      throw new ValidationError({ name: '同じ名前のグループがすでにあります' });
    }
    const old = all.find((g) => g.id === id);
    const group = {
      id: old?.id ?? newId(),
      name,
      colorIndex: Number(colorIndex) || 0,
      sortOrder: old?.sortOrder ?? Math.max(0, ...all.map((g) => g.sortOrder ?? 0)) + 1,
    };
    await db.expenseGroups.put(group);
    return group;
  });
}

export async function saveExpenseGroupOrder(ids) {
  await db.transaction('rw', db.expenseGroups, async () => {
    for (let i = 0; i < ids.length; i++) await db.expenseGroups.update(ids[i], { sortOrder: i + 1 });
  });
}

/** グループを消す。中のカテゴリと記録は残り、カテゴリは「グループなし」になる */
export async function deleteExpenseGroup(id) {
  await db.transaction('rw', db.expenseGroups, db.expenseCategories, async () => {
    await db.expenseCategories.filter((c) => c.groupId === id).modify({ groupId: null });
    await db.expenseGroups.delete(id);
  });
}

export function countTransactionsInCategory(id) {
  return db.transactions.where('categoryId').equals(id).count();
}

/** 削除する。使っている記録・固定費があれば削除できない */
export async function deleteExpenseCategory(id) {
  await db.transaction('rw', db.expenseCategories, db.transactions, db.fixedCosts, async () => {
    const n = await db.transactions.where('categoryId').equals(id).count();
    if (n) throw new ValidationError({ name: t('このカテゴリの記録が{n}件あるため削除できません', { n }) });
    const f = await db.fixedCosts.where('categoryId').equals(id).count();
    if (f) throw new ValidationError({ name: t('このカテゴリの固定費が{n}件あるため削除できません', { n: f }) });
    await db.expenseCategories.delete(id);
  });
}
