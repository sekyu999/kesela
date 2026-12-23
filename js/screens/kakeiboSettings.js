// 家計簿の設定：貯金目標・カテゴリ（グループ分け）・固定費
import { watch } from '../ui/live.js';
import { openSheet } from '../ui/sheet.js';
import { showErrors, bindErrorClear, formValues } from '../ui/form.js';
import { toast } from '../ui/toast.js';
import { calcFieldHtml, bindCalcField } from '../ui/calcPad.js';
import {
  listExpenseCategories,
  addExpenseCategory,
  updateExpenseCategory,
  deleteExpenseCategory,
  moveExpenseCategory,
  listExpenseGroups,
  saveExpenseGroup,
  saveExpenseGroupOrder,
  deleteExpenseGroup,
  countTransactionsInCategory,
} from '../data/expenseCategoryRepo.js';
import { listFixedCosts, getFixedCost, saveFixedCost, deleteFixedCost, countGeneratedRows, applyToMonth } from '../data/fixedCostRepo.js';
import { getMeta, setMeta, META } from '../data/metaRepo.js';
import { validateYenOrEmpty, rawSavingsGoal, withSavingsGoal, validateReserveInput, normalizeReserve, monthlyReserve, groupExpenseCategories, expenseGroupColors, nextCategoryColor, nextGroupColor } from '../domain/kakeibo.js';
import { averageAmount, SAMPLE_MONTHS, CYCLES, cycleOf, cycleLabel, spreadOf, spreadLabel, monthlyAmount } from '../domain/fixedCost.js';
import { thisMonth } from '../domain/plans.js';
import { ValidationError } from '../data/productRepo.js';
import { makeSortable, dragHandle } from '../ui/sortable.js';
import { makeMovable } from '../ui/moveDrag.js';
import { swatchColor } from '../ui/swatch.js';
import { colorPickerHtml, bindColorPicker } from '../ui/storeBadge.js';
import { yearOptions, monthOptions } from '../ui/monthPick.js';
import { esc } from '../lib/util.js';
import { t, money, monthText, monthOnlyText } from '../lib/i18n.js';

/** 貯金目標を決めるシート。毎月の額と、その月だけの額を分けて入れられる */
export async function openSavingsGoalSheet(month = thisMonth()) {
  const sheet = openSheet({ title: t('貯金目標'), body: `<div data-body></div>` });
  const body = sheet.el.querySelector('[data-body]');
  /** 'default'（毎月）か 'month'（この月だけ） */
  let target = 'default';

  async function render() {
    const goals = await getMeta(META.savingsGoal);
    const value = rawSavingsGoal(goals, target === 'month' ? month : null);
    const everyMonth = rawSavingsGoal(goals, null); // その月の欄が空なら使われる額
    body.innerHTML = `
      <form novalidate>
        <div class="segmented" role="tablist">
          <button type="button" role="tab" data-target="default" aria-selected="${String(target === 'default')}">${t('毎月')}</button>
          <button type="button" role="tab" data-target="month" aria-selected="${String(target === 'month')}">${t('{month}だけ', { month: monthText(month, null) })}</button>
        </div>
        <div class="field">
          <div class="row">
            <input name="savingsGoal" class="input grow" inputmode="numeric" value="${value ?? ''}"
                   placeholder="${target === 'month' ? (everyMonth ?? '') : esc(t('例：50000'))}" autocomplete="off">
            <span class="unit-suffix">${t('円')}</span>
          </div>
          <p class="field-error" data-error-for="savingsGoal"></p>
        </div>
        <div class="form-actions"><button type="submit" class="btn btn-primary btn-block">${t('保存')}</button></div>
      </form>`;

    const form = body.querySelector('form');
    bindErrorClear(form);
    form.querySelectorAll('[data-target]').forEach((b) =>
      b.addEventListener('click', () => {
        target = b.dataset.target;
        render();
      })
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = validateYenOrEmpty(form.elements.namedItem('savingsGoal').value);
      if (!r.ok) {
        showErrors(form, { savingsGoal: r.error });
        return;
      }
      await setMeta(META.savingsGoal, withSavingsGoal(await getMeta(META.savingsGoal), target === 'month' ? month : null, r.value));
      sheet.close();
      toast(t('保存しました'));
    });
  }

  await render();
  return sheet;
}

/** 予備費の設定シート（xか月でy円。出費が多い月はここから回す） */
export async function openReserveSheet(month = thisMonth()) {
  const current = normalizeReserve(await getMeta(META.reserve));
  const v = current ?? { months: 4, amount: '', startMonth: month };
  const sheet = openSheet({
    title: t('予備費'),
    body: `
      <form novalidate>
        <div class="field">
          <label for="f-rmonths">${t('期間')}</label>
          <div class="row">
            <input id="f-rmonths" name="months" class="input grow" inputmode="numeric" value="${esc(String(v.months))}" autocomplete="off">
            <span class="unit-suffix">${t('か月')}</span>
          </div>
          <p class="field-error" data-error-for="months"></p>
        </div>
        <div class="field">
          <label for="f-ramount">${t('使ってよい金額')}</label>
          <div class="row">
            <input id="f-ramount" name="amount" class="input grow" inputmode="numeric" value="${esc(String(v.amount ?? ''))}"
                   placeholder="${esc(t('例：100000'))}" autocomplete="off">
            <span class="unit-suffix">${t('円')}</span>
          </div>
          <p class="field-error" data-error-for="amount"></p>
        </div>
        <div class="field">
          <label for="f-rstart-year">${t('いつから')}</label>
          <div class="row month-pick">
            <select id="f-rstart-year" name="startYear" class="select" aria-label="${t('年')}">${yearOptions(v.startMonth ?? month)}</select>
            <select name="startMon" class="select" aria-label="${t('月')}">${monthOptions(v.startMonth ?? month)}</select>
          </div>
          <p class="field-error" data-error-for="startMonth"></p>
        </div>
        <p class="note" data-each></p>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary btn-block">${t('保存')}</button>
          ${current ? `<button type="button" class="btn-danger-text" data-del>${t('予備費をやめる')}</button>` : ''}
        </div>
      </form>`,
  });

  const form = sheet.el.querySelector('form');
  bindErrorClear(form);
  const each = form.querySelector('[data-each]');
  const paint = () => {
    const amount = Number(String(form.elements.namedItem('amount').value).replace(/[,\s]/g, '')); // i18n-ignore
    const months = Number(form.elements.namedItem('months').value);
    each.textContent =
      amount > 0 && months > 0
        ? t('{months}か月ごとに {total}（1か月あたり {amount}）', {
            months,
            total: money(amount),
            amount: money(monthlyReserve({ months, amount })),
          })
        : '';
  };
  form.addEventListener('input', paint);
  paint();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const g = (n) => form.elements.namedItem(n).value;
    const r = validateReserveInput({ months: g('months'), amount: g('amount'), startMonth: `${g('startYear')}-${g('startMon')}` });
    if (!r.ok) {
      showErrors(form, r.errors);
      return;
    }
    await setMeta(META.reserve, r.value);
    sheet.close();
    toast(t('保存しました'));
  });

  form.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!window.confirm(t('予備費の設定をやめますか？'))) return;
    await setMeta(META.reserve, null);
    sheet.close();
    toast(t('予備費をやめました'));
  });

  return sheet;
}

/**
 * カテゴリの一覧シート（記録タブのチップの鉛筆から開く）。
 * グループごとに中のカテゴリを並べる。≡ でカテゴリを別のグループへ移したり、グループごと並べ替えたりできる
 */
export function openCategoryList() {
  let stop = null;
  const sheet = openSheet({
    title: t('カテゴリ'),
    body: `<div data-groups></div>
      <div class="btn-row after-list">
        <button type="button" class="btn" data-add-cat="">${t('＋ カテゴリ')}</button>
        <button type="button" class="btn" data-add-group>${t('＋ グループ')}</button>
      </div>`,
    onClose: () => stop?.(),
  });
  const root = sheet.el.querySelector('[data-groups]');
  let state = { categories: [], groups: [] };

  sheet.el.addEventListener('click', (e) => {
    const pick = (attr) => e.target.closest(`[data-${attr}]`)?.getAttribute(`data-${attr}`);
    const cat = pick('edit-cat');
    const group = pick('edit-group');
    const addTo = pick('add-cat');
    if (cat) openCategorySheet(state.categories.find((c) => c.id === cat), state);
    else if (group) openGroupSheet(state.groups.find((g) => g.id === group), state.groups);
    else if (addTo != null) openCategorySheet(null, state, addTo || null);
    else if (pick('add-group') != null) openGroupSheet(null, state.groups);
  });

  makeSortable(root, { onSort: saveExpenseGroupOrder, handle: '.group-handle' });
  makeMovable(root, {
    handle: 'li .drag-handle',
    label: (id) => state.groups.find((g) => g.id === id)?.name ?? t('グループなし'),
    onDrop: async (id, groupId, at) => {
      try {
        await moveExpenseCategory(id, groupId, at);
      } catch (err) {
        if (!(err instanceof ValidationError)) throw err;
        toast(t(err.errors.name));
      }
    },
  });

  const rowHtml = (c) => `<li data-id="${c.id}">
    ${dragHandle(esc(c.name))}
    <button type="button" class="row-button" data-edit-cat="${c.id}">
      <span class="kb-dot" style="background:${swatchColor(c.colorIndex)}"></span>
      <span class="grow">${esc(c.name)}</span><span class="note">›</span>
    </button>
  </li>`;

  stop = watch(
    () => Promise.all([listExpenseCategories(), listExpenseGroups()]),
    ([categories, groups]) => {
      const groupColors = expenseGroupColors(groups);
      state = { categories, groups };
      root.innerHTML = groupExpenseCategories(categories, groups)
        // 「グループなし」は、グループがない時は見出しを出さず、中が空の時も移動先として残す
        .map(({ group, items }) => {
          const list = `<ul class="list compact-list cat-list">${items.map(rowHtml).join('')}</ul>`;
          if (!group) {
            return `<section class="cat-group" data-drop="">
              ${groups.length ? `<h3 class="cat-group-head"><span class="grow note">${t('グループなし')}</span></h3>` : ''}${list}</section>`;
          }
          return `<section class="cat-group" data-id="${group.id}" data-drop="${group.id}">
            <h3 class="cat-group-head">
              ${dragHandle(esc(group.name)).replace('drag-handle', 'drag-handle group-handle')}
              <button type="button" class="row-button grow" data-edit-group="${group.id}">
                <span class="kb-dot is-group" style="background:${swatchColor(groupColors.get(group.id))}"></span>
                <span class="grow">${esc(group.name)}</span>
              </button>
              <button type="button" class="icon-btn" data-add-cat="${group.id}" aria-label="${esc(t('{name}にカテゴリを追加', { name: group.name }))}">${t('＋')}</button>
            </h3>${list}</section>`;
        })
        .join('');
    }
  );
  return sheet;
}

/** 固定費・固定収入の一覧シート（今月タブの円グラフの「固定費」の鉛筆から開く） */
export async function openFixedCostList(month = thisMonth()) {
  const sheet = openSheet({ title: t('固定'), body: `<div data-body></div>` });
  const body = sheet.el.querySelector('[data-body]');

  async function render() {
    const fixedCosts = await listFixedCosts();
    body.innerHTML = `
      ${
        fixedCosts.length
          ? `<ul class="list compact-list">${fixedCosts
              .map(
                (f) => `<li class="kb-row">
                  <button type="button" class="row-button" data-fixed="${f.id}">
                    <span class="kb-dot" style="background:${swatchColor(f.colorIndex)}"></span>
                    <span class="grow kb-name">${esc(f.name)}${f.endMonth ? `<span class="badge badge-muted">${t('終了')}</span>` : ''}
                      <span class="kb-memo">${[
                        cycleLabel(f) && t(cycleLabel(f)),
                        spreadLabel(f) && t(spreadLabel(f)),
                        f.dayOfMonth ? t('{d}日', { d: f.dayOfMonth }) : t('月初'),
                      ]
                        .filter(Boolean)
                        .join(t('・'))}</span></span>
                    <span class="kb-amount">${f.type === 'income' ? '+' : ''}${money(monthlyAmount(f))}${
                      monthlyAmount(f) !== f.amount ? `<small class="kb-per">${t('/月')}</small>` : ''
                    }</span>
                  </button>
                </li>`
              )
              .join('')}</ul>`
          : `<div class="placeholder">${t('まだ登録がありません')}</div>`
      }
      <button type="button" class="btn btn-block after-list" data-add-fixed>${t('＋ 追加')}</button>`;

    body.querySelector('[data-add-fixed]').addEventListener('click', () => openFixedCostSheet(null, month, render));
    body.querySelectorAll('[data-fixed]').forEach((b) =>
      b.addEventListener('click', () => openFixedCostSheet(b.dataset.fixed, month, render))
    );
  }

  await render();
  return sheet;
}

const KINDS = [
  { key: 'expense', label: '固定費（支出）' },
  { key: 'income', label: '固定収入' },
];

/** 固定費の追加・編集シート（カテゴリは持たず、名前と色で表す） */
export async function openFixedCostSheet(id, month, onSaved) {
  const fc = id ? await getFixedCost(id) : null;
  const made = id ? await countGeneratedRows(id) : 0;
  const v = fc ?? {
    type: 'expense',
    name: '',
    amount: '',
    colorIndex: 0,
    samples: {},
    everyMonths: 1,
    spread: true,
    dayOfMonth: '',
    startMonth: thisMonth(),
    endMonth: null,
    memo: '',
  };
  let color = v.colorIndex ?? 0;
  let samples = { ...(v.samples ?? {}) };

  const sheet = openSheet({
    title: t(fc ? '固定を編集' : '固定を追加'),
    body: `
      <form novalidate>
        <div class="segmented tx-kind" role="tablist">
          ${KINDS.map(
            (k) => `<button type="button" role="tab" data-kind="${k.key}" aria-selected="${String(v.type === k.key)}">${t(k.label)}</button>`
          ).join('')}
        </div>
        <input type="hidden" name="type" value="${esc(v.type)}">
        <div class="field">
          <label for="f-name">${t('名前')}</label>
          <input id="f-name" name="name" class="input" value="${esc(v.name)}" placeholder="${t('例：家賃、携帯代、給与')}" autocomplete="off">
          <p class="field-error" data-error-for="name"></p>
        </div>
        <div class="field">
          <label>${t('色')}</label>
          ${colorPickerHtml(color)}
        </div>
        ${calcFieldHtml({ name: 'amount', label: t('金額（変わる物は平均額）'), value: v.amount === '' ? '' : String(v.amount) })}
        <div class="field">
          <button type="button" class="btn btn-block" data-average>${t('年平均を出す')}</button>
        </div>
        <div class="field">
          <label for="f-every">${t('支払いの間隔')}</label>
          <select id="f-every" name="everyMonths" class="select">
            ${CYCLES.map(
              (c) => `<option value="${c.months}" ${cycleOf(v) === c.months ? 'selected' : ''}>${t(c.label)}</option>`
            ).join('')}
          </select>
        </div>
        <div class="field" data-spread ${cycleOf(v) === 1 ? 'hidden' : ''}>
          <label id="spread-label">${t('入れ方')}</label>
          <div class="segmented" role="radiogroup" aria-labelledby="spread-label">
            <button type="button" role="radio" data-spread-btn="1" aria-checked="${String(spreadOf(v))}">${t('毎月ならす')}</button>
            <button type="button" role="radio" data-spread-btn="0" aria-checked="${String(!spreadOf(v))}">${t('請求の月にまとめて')}</button>
          </div>
          <p class="note" data-spread-note style="margin-top:6px"></p>
        </div>
        <div class="field">
          <label for="f-day">${t('引き落とし日')} <span class="optional">${t('任意')}</span></label>
          <select id="f-day" name="dayOfMonth" class="select">
            <option value="">${t('月初')}</option>
            ${Array.from({ length: 31 }, (_, i) => i + 1)
              .map((d) => `<option value="${d}" ${String(v.dayOfMonth) === String(d) ? 'selected' : ''}>${t('{d}日', { d })}</option>`)
              .join('')}
          </select>
          <p class="field-error" data-error-for="dayOfMonth"></p>
        </div>
        <div class="field">
          <label for="f-start-year">${t('いつから')}</label>
          <div class="row month-pick">
            <select id="f-start-year" name="startYear" class="select" aria-label="${t('年')}">${yearOptions(v.startMonth)}</select>
            <select name="startMon" class="select" aria-label="${t('月')}">${monthOptions(v.startMonth)}</select>
          </div>
          <p class="field-error" data-error-for="startMonth"></p>
        </div>
        <div class="field">
          <label class="check-row"><input type="checkbox" name="ended" value="1" ${v.endMonth ? 'checked' : ''}>${t('やめた（この月まで）')}</label>
          <div class="row month-pick check-after" data-end ${v.endMonth ? '' : 'hidden'}>
            <select name="endYear" class="select" aria-label="${t('年')}">${yearOptions(v.endMonth ?? thisMonth())}</select>
            <select name="endMon" class="select" aria-label="${t('月')}">${monthOptions(v.endMonth ?? thisMonth())}</select>
          </div>
          <p class="field-error" data-error-for="endMonth"></p>
        </div>
        <div class="field">
          <label for="f-memo">${t('メモ')} <span class="optional">${t('任意')}</span></label>
          <textarea id="f-memo" name="memo" class="input memo-input" rows="2" maxlength="200">${esc(v.memo ?? '')}</textarea>
          <p class="field-error" data-error-for="memo"></p>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary btn-block">${t('保存')}</button>
          ${
            fc && made
              ? `<button type="button" class="btn btn-block" data-apply>${t('{month}の記録にも今の金額を反映する', { month: monthText(month, null) })}</button>`
              : ''
          }
          ${fc ? `<button type="button" class="btn-danger-text" data-delete>${t('削除')}</button>` : ''}
        </div>
      </form>`,
  });

  const form = sheet.el.querySelector('form');
  bindErrorClear(form);
  const pad = bindCalcField(sheet.el, 'amount');
  const typeInput = form.elements.namedItem('type');
  const endBox = form.querySelector('[data-end]');
  const spreadBox = form.querySelector('[data-spread]');
  const spreadNote = form.querySelector('[data-spread-note]');
  let spread = spreadOf(v);

  /** 間隔と入れ方に合わせて、毎月の額と出し入れを直す */
  function paintSpread() {
    const every = cycleOf({ everyMonths: form.elements.namedItem('everyMonths').value });
    spreadBox.hidden = every === 1;
    form.querySelectorAll('[data-spread-btn]').forEach((b) => b.setAttribute('aria-checked', String((b.dataset.spreadBtn === '1') === spread)));
    const amount = Number(pad.value) || 0;
    spreadNote.textContent = spread && amount ? t('毎月 {each}', { each: money(Math.round(amount / Math.max(1, every))) }) : '';
  }
  form.elements.namedItem('everyMonths').addEventListener('change', paintSpread);
  form.querySelectorAll('[data-spread-btn]').forEach((b) =>
    b.addEventListener('click', () => {
      spread = b.dataset.spreadBtn === '1';
      paintSpread();
    })
  );

  form.querySelectorAll('[data-kind]').forEach((b) =>
    b.addEventListener('click', () => {
      typeInput.value = b.dataset.kind;
      form.querySelectorAll('[data-kind]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    })
  );
  sheet.el.querySelector('.color-pick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-color]');
    if (!b) return;
    color = Number(b.dataset.color);
    sheet.el.querySelectorAll('[data-color]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
  });
  form.elements.namedItem('ended').addEventListener('change', (e) => (endBox.hidden = !e.target.checked));

  form.querySelector('[data-average]').addEventListener('click', () => {
    openAverageSheet(samples, (next, average) => {
      samples = next;
      pad.reset(String(average));
      paintSpread();
    });
  });
  paintSpread();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const g = (n) => form.elements.namedItem(n).value;
    try {
      await saveFixedCost(fc?.id ?? null, {
        type: typeInput.value,
        name: g('name'),
        amount: pad.value,
        colorIndex: color,
        samples,
        everyMonths: g('everyMonths'),
        spread,
        dayOfMonth: g('dayOfMonth'),
        startMonth: `${g('startYear')}-${g('startMon')}`,
        ended: form.elements.namedItem('ended').checked,
        endMonth: `${g('endYear')}-${g('endMon')}`,
        memo: g('memo'),
      });
      sheet.close();
      toast(t('保存しました'));
      onSaved?.();
    } catch (err) {
      if (err instanceof ValidationError) showErrors(form, err.errors);
      else throw err;
    }
  });

  form.querySelector('[data-apply]')?.addEventListener('click', async () => {
    await applyToMonth(fc.id, month);
    toast(t('{month}の記録に反映しました', { month: monthText(month, null) }));
    onSaved?.();
  });

  form.querySelector('[data-delete]')?.addEventListener('click', async () => {
    const alsoRows =
      made > 0 &&
      window.confirm(t('「{name}」から記録された{n}件も一緒に消しますか？（キャンセルすると記録は残します）', { name: fc.name, n: made }));
    if (!window.confirm(t('「{name}」を削除しますか？', { name: fc.name }))) return;
    await deleteFixedCost(fc.id, alsoRows);
    sheet.close();
    toast(t('削除しました'));
    onSaved?.();
  });

  return sheet;
}

/** 名前を入れるフォーム（カテゴリ・グループ共通）。extra は間に入れる欄 */
function nameForm({ name, canDelete, extra = '', note = '' }) {
  return `
    <form novalidate>
      <div class="field">
        <label for="f-cname">${t('名前')}</label>
        <input id="f-cname" name="name" class="input" value="${esc(name)}" autocomplete="off" enterkeyhint="done">
        <p class="field-error" data-error-for="name"></p>
      </div>
      ${extra}
      ${note}
      <div class="form-actions">
        <button type="submit" class="btn btn-primary btn-block">${t('保存')}</button>
        ${canDelete ? `<button type="button" class="btn-danger-text" data-del>${t('削除')}</button>` : ''}
      </div>
    </form>`;
}

/** 色を選ぶ欄（カテゴリ・グループ共通） */
const colorFieldHtml = (color) => `<div class="field"><span class="label">${t('色')}</span>
  <input type="hidden" name="colorIndex" value="${color}">${colorPickerHtml(color)}</div>`;

/** 保存・削除のボタンを動くようにする（終わったらシートを閉じる） */
function bindNameForm(sheet, { name, onSave, onDelete, confirmText }) {
  const form = sheet.el.querySelector('form');
  bindErrorClear(form);
  if (!name) form.elements.namedItem('name').focus();
  const run = async (work, message) => {
    try {
      await work();
      sheet.close();
      toast(message);
    } catch (err) {
      if (err instanceof ValidationError) showErrors(form, err.errors);
      else throw err;
    }
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    run(() => onSave(formValues(form)), t('保存しました'));
  });
  form.querySelector('[data-del]')?.addEventListener('click', () => {
    if (window.confirm(confirmText)) run(onDelete, t('削除しました'));
  });
  return form;
}

/** カテゴリの追加・編集（名前・グループ・色） */
async function openCategorySheet(cat, { categories, groups }, groupId = null) {
  const used = cat ? await countTransactionsInCategory(cat.id) : 0;
  const selected = cat ? (groups.some((g) => g.id === cat.groupId) ? cat.groupId : '') : (groupId ?? '');
  // 新しいカテゴリは、まだ使っていない色から始める
  const color = cat ? (cat.colorIndex ?? 0) : nextCategoryColor(categories);
  const choice = (id, label) =>
    `<label class="chip-radio"><input type="radio" name="groupId" value="${id}" ${id === selected ? 'checked' : ''}><span>${esc(label)}</span></label>`;
  const sheet = openSheet({
    title: t(cat ? 'カテゴリを編集' : 'カテゴリを追加'),
    body: nameForm({
      name: cat?.name ?? '',
      canDelete: !!cat,
      extra: `${
        groups.length
        ? `<div class="field"><span class="label">${t('グループ')}</span>
            <div class="chip-grid">${choice('', t('なし'))}${groups.map((g) => choice(g.id, g.name)).join('')}</div></div>`
          : ''
      }${colorFieldHtml(color)}`,
      note: used ? `<p class="note" style="margin-top:14px">${t('記録 {n}件', { n: used })}</p>` : '',
    }),
  });
  bindColorPicker(sheet.el.querySelector('form'));
  bindNameForm(sheet, {
    name: cat?.name,
    onSave: (v) => (cat ? updateExpenseCategory(cat.id, v) : addExpenseCategory(v)),
    onDelete: () => deleteExpenseCategory(cat.id),
    confirmText: t('「{name}」を削除しますか？', { name: cat?.name }),
  });
}

/** グループの追加・編集（名前・色） */
function openGroupSheet(group, groups) {
  const color = group ? expenseGroupColors(groups).get(group.id) : nextGroupColor(groups);
  const sheet = openSheet({
    title: t(group ? 'グループを編集' : 'グループを追加'),
    body: nameForm({ name: group?.name ?? '', canDelete: !!group, extra: colorFieldHtml(color) }),
  });
  bindColorPicker(sheet.el.querySelector('form'));
  bindNameForm(sheet, {
    name: group?.name,
    onSave: (v) => saveExpenseGroup(group?.id ?? null, v),
    onDelete: () => deleteExpenseGroup(group.id),
    confirmText: t('グループ「{name}」を削除しますか？（中のカテゴリと記録は残ります）', { name: group?.name }),
  });
}

/**
 * 年平均を出すシート。1月〜12月の金額を入れると平均を出す。
 * 入れた金額は固定費に残るので、あとから見直して計算し直せる。
 */
function openAverageSheet(samples, onPick) {
  const sheet = openSheet({
    title: t('年平均を出す'),
    body: `
      <div class="avg-grid">
        ${SAMPLE_MONTHS.map(
          (m) => `<div class="avg-cell">
            <label for="f-avg-${m}">${monthOnlyText(m)}</label>
            <input id="f-avg-${m}" class="input" data-avg="${m}" inputmode="numeric" autocomplete="off"
                   value="${samples?.[m] ?? samples?.[String(m)] ?? ''}">
          </div>`
        ).join('')}
      </div>
      <p class="avg-result" data-result></p>
      <div class="form-actions">
        <button type="button" class="btn btn-primary btn-block" data-use>${t('この金額にする')}</button>
      </div>`,
  });

  const inputs = [...sheet.el.querySelectorAll('[data-avg]')];
  const result = sheet.el.querySelector('[data-result]');
  const values = () => Object.fromEntries(inputs.map((x) => [x.dataset.avg, x.value.trim()]).filter(([, v]) => v !== ''));
  const paint = () => {
    const { average, count } = averageAmount(values());
    result.textContent = count ? t('{n}か月の平均：{amount}', { n: count, amount: money(average) }) : '';
  };
  sheet.el.addEventListener('input', paint);
  paint();

  sheet.el.querySelector('[data-use]').addEventListener('click', () => {
    const next = values();
    const { average, count } = averageAmount(next);
    if (!count) return;
    onPick(next, average);
    sheet.close();
    toast(t('年平均 {amount} にしました', { amount: money(average) }));
  });
}
