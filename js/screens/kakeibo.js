// 家計タブ：上のセグメントで「記録」「今月」「カレンダー」「予定」を切り替える
//
// ・記録      … かんたん入力だけ。iPhone で1画面に収まり、開いてすぐ記録できる
// ・今月      … 収入・支出・貯金・使えるお金・何に使ったか（円グラフ）
// ・カレンダー … 日ごとの支出と、日付ごとにまとめた記録
// ・予定      … 今までの「家計」（js/screens/budget.js）。見込み・計画のまま
import { watch } from '../ui/live.js';
import { openSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { listByMonth, listBetween, listReserveRows } from '../data/transactionRepo.js';
import { listExpenseCategories, listExpenseGroups } from '../data/expenseCategoryRepo.js';
import { listFixedCosts, generateFixedRows } from '../data/fixedCostRepo.js';
import { whenSynced } from '../data/sync.js';
import { getMeta, META } from '../data/metaRepo.js';
import { summarize, byCategory, monthOf, resolveSavingsGoal, reserveState, reserveDays, lastMonths, monthlyTotals, expenseCategoryName } from '../domain/kakeibo.js';
import { fixedGroup, donutSegments, segmentPath, segmentLabel, DONUT, FIXED_KEY } from '../domain/donut.js';
import { thisMonth, addMonths } from '../domain/plans.js';
import { weekDays, weekStart } from '../ui/weekStart.js';
import * as budget from './budget.js';
import { openTransactionSheet, quickFormHtml, bindQuickForm } from './kakeiboSheet.js';
import { openSavingsGoalSheet, openCategoryList, openFixedCostList, openReserveSheet } from './kakeiboSettings.js';
import { PEN_ICON } from '../ui/icons.js';
import { swatchColor, swatchInk } from '../ui/swatch.js';
import { todayLocal, esc } from '../lib/util.js';
import { t, money, monthText, dateShort } from '../lib/i18n.js';

export const title = '家計';

const SEGMENTS = [
  { key: 'input', label: '記録' },
  { key: 'month', label: '今月' },
  { key: 'calendar', label: 'カレンダー' },
  { key: 'plans', label: '予定' },
];

/** 画面を離れても覚えておく。開いた時はいちばん左の「記録」から */
let segment = SEGMENTS[0].key;
let viewMonth = null;
/** 最後に確かめた今日の日付（開いたまま日付が変わったことに気づくため） */
let knownToday = todayLocal();
/** 記録タブのかんたん入力（表示中だけ） */
let quick = null;

/** 日付が変わっていたら、見ている月とかんたん入力の日付を今日に合わせる */
function catchUpToday() {
  const today = todayLocal();
  if (today === knownToday) return false;
  if (viewMonth === monthOf(knownToday)) viewMonth = monthOf(today);
  quick?.changeDay(knownToday, today);
  knownToday = today;
  return true;
}

/** 下のタブで「家計」をもう一度押した時は、いちばん左のセグメントに戻す */
export function resetSegment() {
  segment = SEGMENTS[0].key;
  viewMonth = thisMonth();
}

export function mount(el) {
  catchUpToday();
  viewMonth ??= thisMonth();
  el.innerHTML = `
    <div class="tab-seg">
      <div class="segmented kakeibo-seg" role="tablist">
        ${SEGMENTS.map(
          (s) => `<button type="button" role="tab" data-seg="${s.key}" aria-selected="${String(s.key === segment)}">${t(s.label)}</button>`
        ).join('')}
      </div>
    </div>
    <div class="kakeibo-view"></div>`;
  const view = el.querySelector('.kakeibo-view');
  let stop = null;

  function show() {
    stop?.();
    el.querySelectorAll('[data-seg]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.seg === segment)));
    const box = document.createElement('div');
    view.replaceChildren(box);
    stop =
      (segment === 'plans'
        ? budget.mount(box)
        : segment === 'calendar'
          ? mountCalendar(box)
          : segment === 'month'
            ? mountMonth(box)
            : mountInput(box)) ?? null;
  }

  el.addEventListener('click', (e) => {
    const seg = e.target.closest('[data-seg]');
    if (!seg || seg.dataset.seg === segment) return;
    segment = seg.dataset.seg;
    show();
  });

  // 固定費を記録に起こす（足した直後・月が変わった時に入る。何度呼んでも増えない）
  // 同期中は、クラウドの最新を取り込んでから（ほかの端末で直した分を上書きしないように）
  const generate = () => whenSynced().then(() => generateFixedRows()).catch((e) => console.error(e));
  generate();

  show();

  // 開いたまま日付が変わった時（戻ってきた時と、1分ごとに確かめる）
  const onDay = () => {
    if (document.visibilityState !== 'visible' || !catchUpToday()) return;
    generate();
    if (segment !== 'input') show(); // 記録タブは、書きかけの内容を消さない
  };
  document.addEventListener('visibilitychange', onDay);
  const timer = setInterval(onDay, 60 * 1000);
  return () => {
    document.removeEventListener('visibilitychange', onDay);
    clearInterval(timer);
    stop?.();
  };
}

// ===================== 月の切り替え =====================

function monthNavHtml(month) {
  const now = thisMonth();
  return `<div class="month-nav">
    <button type="button" class="icon-btn" data-move="-1" aria-label="${t('前の月')}">‹</button>
    <strong class="month-nav-label">${monthText(month, month === now ? now : null)}</strong>
    <button type="button" class="icon-btn" data-move="1" aria-label="${t('次の月')}">›</button>
    ${month !== now ? `<button type="button" class="btn btn-small" data-move="now">${t('今月')}</button>` : ''}
  </div>`;
}

/**
 * 月を切り替える処理。
 * 月が変わったら読み直す（読み直さないと、前の月の記録を今の月のカレンダーに描いてしまう）
 */
function bindMonthNav(el, onChange) {
  el.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-move]');
    if (!btn) return;
    viewMonth = btn.dataset.move === 'now' ? thisMonth() : addMonths(viewMonth, Number(btn.dataset.move));
    // 先の月を開いた時は、その月の固定費もその場で記録に起こす
    if (viewMonth > thisMonth()) whenSynced().then(() => generateFixedRows(viewMonth)).catch((e) => console.error(e));
    onChange();
  });
}

// ===================== ① 記録（かんたん入力だけ） =====================

function mountInput(el) {
  let catKey = null;

  el.innerHTML = `<div class="kb-quick" data-quick></div>`;
  const quickEl = el.querySelector('[data-quick]');

  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-cat-edit-all]')) openCategoryList();
  });

  const stop = watch(
    () => Promise.all([listExpenseCategories(), listExpenseGroups()]),
    ([categories, groups]) => {
      // カテゴリの一覧が変わった時だけ作り直す（書いている途中を消さないため）
      const nextKey = JSON.stringify([categories, groups]);
      if (nextKey === catKey) return;
      catKey = nextKey;
      quick?.destroy();
      quickEl.innerHTML = quickFormHtml();
      quick = bindQuickForm(quickEl, categories, groups);
    }
  );
  return () => {
    stop();
    quick?.destroy();
    quick = null;
  };
}

// ===================== ② 今月（まとめ） =====================

function mountMonth(el) {
  let state = null;
  let stop = null;

  el.innerHTML = `<div class="stack"><div data-nav></div><div data-body></div></div>`;
  const navEl = el.querySelector('[data-nav]');
  const bodyEl = el.querySelector('[data-body]');
  bindMonthNav(navEl, () => subscribe());

  el.addEventListener('click', (e) => {
    // 円グラフ・凡例をタップしたら、その分類の記録一覧を出す
    const slice = e.target.closest('[data-slice]');
    if (slice && state) {
      const row = [...(state.allCats ?? []), state.fixed].filter(Boolean).flatMap((c) => [c, ...c.children]).find((c) => c.key === slice.dataset.slice);
      if (row) openSliceSheet(row, state);
      return;
    }
    // 年間グラフの棒をタップしたら、その月に移る
    const bar = e.target.closest('[data-month]');
    if (bar) {
      viewMonth = bar.dataset.month;
      subscribe();
      return;
    }
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'edit') openTransactionSheet(btn.dataset.id);
    if (btn.dataset.action === 'goal') openSavingsGoalSheet(viewMonth);
    if (btn.dataset.action === 'fixed') openFixedCostList(viewMonth);
    if (btn.dataset.action === 'reserve') openReserveSheet(viewMonth);
  });

  function render() {
    if (!state) return;
    const { rows, categories, groups, fixedCosts, savingsGoal, reserve, reserveRows } = state;
    navEl.innerHTML = monthNavHtml(viewMonth);
    const rs = reserveState(reserve, reserveRows, viewMonth);
    const s = summarize(rows, { savingsGoal: resolveSavingsGoal(savingsGoal, viewMonth) });
    // 円グラフ・内訳は、予備費から出した分を外した「ふだんの支出」で見る
    const normalRows = rows.filter((r) => !r.reserve);
    const allCats = byCategory(normalRows, categories, fixedCosts, 'expense', groups);
    state.allCats = allCats;
    state.fixed = fixedGroup(allCats, t('固定費'));

    bodyEl.innerHTML = `
      <div class="stack">
        <section class="card">
          <ul class="kb-stats is-four">
            <li><span>${t('収入')}</span><strong>${money(s.income)}</strong></li>
            <li><span>${t('支出')}</span><strong>${money(s.expense)}</strong></li>
            <li class="${s.savings < 0 ? 'is-minus' : ''}"><span>${t('貯金額')}</span><strong>${money(s.savings)}</strong></li>
            <li>
              <span>${t('貯金目標')}<button type="button" class="stat-edit" data-action="goal" aria-label="${esc(t('貯金目標を編集'))}">${PEN_ICON}</button></span>
              <strong>${s.savingsGoal ? money(s.savingsGoal) : t('未設定')}</strong>
            </li>
          </ul>
          ${freeHtml(s)}
        </section>
        ${donutHtml(allCats, state.fixed, s)}
        ${reserveHtml(rs, sourceFinder(state))}
        ${yearHtml(state.yearRows)}
      </div>`;
  }

  function subscribe() {
    stop?.();
    stop = watch(
      async () => {
        const months = lastMonths(viewMonth, 12);
        return {
          rows: await listByMonth(viewMonth),
          categories: await listExpenseCategories(),
          groups: await listExpenseGroups(),
          fixedCosts: await listFixedCosts(),
          savingsGoal: await getMeta(META.savingsGoal),
          reserve: await getMeta(META.reserve),
          reserveRows: await listReserveRows(),
          yearRows: monthlyTotals(await listBetween(months[0], viewMonth), months),
        };
      },
      (s) => {
        state = s;
        render();
      }
    );
  }
  subscribe();
  return () => stop?.();
}

/** 「予算」（収入 − 支出 − 貯金目標の残り）。収入・貯金目標が未設定の時は、設定するボタンを出す */
function freeHtml(s) {
  if (!s.hasIncome) {
    return `<button type="button" class="btn btn-block btn-small kb-setup" data-action="fixed">${t('固定収入を登録')}</button>`;
  }
  if (s.free === null) {
    return `<button type="button" class="btn btn-block btn-small kb-setup" data-action="goal">${t('貯金目標を決める')}</button>`;
  }
  // 帯は「固定費を除いた支出（変動費）÷ 使える枠」。固定費は月初にまとめて記録されるため、
  // 入れてしまうと月初から帯がほぼ埋まってしまう
  const total = Math.max(s.variable + Math.max(s.free, 0), 1);
  const pct = (n) => `${Math.max(0, Math.min(100, (n / total) * 100))}%`;
  // 今日の位置の線：帯がこれより右なら、使うペースが速い
  const [y, m, d] = todayLocal().split('-').map(Number);
  const mark = viewMonth === thisMonth() ? `<i class="kb-bar-today" style="left:${((d / new Date(y, m, 0).getDate()) * 100).toFixed(1)}%"></i>` : '';
  return `<div class="kb-free ${s.free < 0 ? 'is-over' : ''}">
    <div class="kb-free-head"><span>${t('予算')}</span><strong>${money(s.free)}</strong></div>
    <div class="kb-bar" role="img" aria-label="${esc(t('固定費を除いた支出{used}、残り{left}', { used: money(s.variable), left: money(Math.max(s.free, 0)) }))}">
      <span class="kb-bar-used ${s.free < 0 ? 'is-over' : ''}" style="width:${s.free < 0 ? '100%' : pct(s.variable)}"></span>${mark}
    </div>
  </div>`;
}

/**
 * 予備費：ふだんの家計とは別に使ってよいお金。
 * 「4か月に10万円」なら、その4か月の間は月が変わっても同じ枠・同じ記録を出す。
 * 帯は「予算」と同じ見方：使った分だけ伸び、今日の位置に線を引く（線より右なら使うペースが速い）。
 * 未設定なら設定のボタンだけ出す
 */
function reserveHtml(rs, sourceOf) {
  if (!rs) {
    return `<button type="button" class="btn btn-block" data-action="reserve">${t('予備費を設定')}</button>`;
  }
  const days = reserveDays(rs, todayLocal());
  const mark = days ? `<i class="kb-bar-today" style="left:${((days.day / days.totalDays) * 100).toFixed(1)}%"></i>` : '';
  return `<section class="card kb-reserve ${rs.over ? 'is-over' : ''}">
    <div class="kb-free-head">
      <span>${t('予備費')}<button type="button" class="stat-edit" data-action="reserve" aria-label="${esc(t('予備費を編集'))}">${PEN_ICON}</button></span>
      <strong>${money(rs.balance)}<small class="kb-per">${t('/{target}', { target: money(rs.target) })}</small></strong>
    </div>
    <div class="kb-bar" role="img" aria-label="${esc(t('予備費から使った{used}、残り{left}', { used: money(rs.spent), left: money(Math.max(rs.balance, 0)) }))}">
      <span class="kb-bar-used ${rs.over ? 'is-over' : ''}" style="width:${Math.min(100, (rs.spent / Math.max(rs.target, 1)) * 100)}%"></span>${mark}
    </div>
    <p class="note kb-reserve-foot"><span>${t('{from}〜{to}', { from: monthText(rs.from, null), to: monthText(rs.to, null) })}</span>${
      days ? `<strong>${t('あと{n}日', { n: days.daysLeft })}</strong>` : ''
    }</p>
    ${
      rs.rows.length
        ? `<ul class="list compact-list">${rs.rows
            .map((r) => {
              const { name, color } = sourceOf(r);
              return `<li class="kb-row">
                <button type="button" class="row-button" data-action="edit" data-id="${r.id}">
                  <span class="kb-dot" style="background:${color}" aria-hidden="true"></span>
                  <span class="grow kb-name">${r.memo ? esc(r.memo) : ''}<span class="kb-memo">${esc(name)}</span></span>
                  <span class="kb-amount">${money(r.amount)}</span>
                </button>
              </li>`;
            })
            .join('')}</ul>`
        : ''
    }
  </section>`;
}

/**
 * 記録1件の名前と色を引く関数を作る（固定費なら固定費の、そうでなければカテゴリの名前と色）
 * @returns {(r:object) => {name:string, color:string}}
 */
function sourceFinder({ categories, groups, fixedCosts }) {
  const catById = new Map(categories.map((c) => [c.id, c]));
  const fxById = new Map(fixedCosts.map((f) => [f.id, f]));
  return (r) => {
    const fx = fxById.get(r.fixedCostId);
    if (fx) return { name: fx.name, color: swatchColor(fx.colorIndex) };
    const cat = catById.get(r.categoryId);
    if (!cat) return { name: t('未分類'), color: 'var(--text-sub)' };
    return { name: expenseCategoryName(cat, groups), color: swatchColor(cat.colorIndex) };
  };
}

const rowColor = (row) => (row.key === FIXED_KEY ? 'var(--kb-fixed)' : swatchColor(row.colorIndex));
const isFixed = (row) => row.key === FIXED_KEY || !!row.fixedCostId;

/** 凡例の丸。固定費は同じ色のまま斜線を重ねて見分ける */
function dotStyle(row) {
  const c = rowColor(row);
  return isFixed(row)
    ? `background:${c};background-image:repeating-linear-gradient(45deg,rgba(255,255,255,.62) 0 1.6px,transparent 1.6px 4px)`
    : `background:${c}`;
}

/** 円グラフ。内側の輪がグループ（固定費も1つ）、外側がその中の項目。固定費は斜線を重ねる。文字は、中に収まる所だけに出す */
function donutSvg(segments, label) {
  const { size, hole, outer } = DONUT;
  const half = size / 2;
  const paths = segments
    .map((s) => {
      const d = segmentPath(s);
      return `<path d="${d}" style="fill:${rowColor(s)}" data-slice="${esc(s.key)}"></path>${
        isFixed(s) ? `<path class="kb-stripe" d="${d}" fill="url(#kb-fx-stripe)"></path>` : ''
      }`;
    })
    .join('');
  const labels = segments
    .map((s) => {
      const l = segmentLabel(s);
      if (!l) return '';
      const line = l.size * 1.2;
      const top = l.y - ((l.lines.length - 1) * line) / 2;
      // 斜線の上の文字は、その区切りの色で縁取って読めるようにする
      const ink = s.key === FIXED_KEY ? '#fff' : swatchInk(s.colorIndex);
      return `<text class="${isFixed(s) ? 'is-fixed' : ''}" style="fill:${ink};stroke:${rowColor(s)}" font-size="${l.size}">${l.lines
        .map((text, i) => `<tspan x="${l.x}" y="${(top + i * line).toFixed(2)}">${esc(text)}</tspan>`)
        .join('')}</text>`;
    })
    .join('');
  const empty = `<circle r="${(hole + outer) / 2}" fill="none" stroke="var(--border)" stroke-width="${outer - hole}"></circle>`;
  return `<svg class="kb-donut" viewBox="${-half} ${-half} ${size} ${size}" role="img" aria-label="${esc(label)}"><defs>
      <pattern id="kb-fx-stripe" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="2.6" height="7" fill="#fff" fill-opacity="0.5"></rect>
      </pattern>
    </defs>${
    segments.length ? paths + labels : empty
  }</svg>`;
}

/** 何に使ったか。固定費は、見出しの鉛筆から登録・編集する */
function donutHtml(allCats, fixed, s) {
  // 凡例の左＝固定費以外の支出、右＝固定費
  const variable = allCats.filter((c) => !c.fixedCostId);
  const fixedRows = fixed?.children ?? [];
  const fixedTotal = s.expense - s.variable;

  // グループは、その下に中のカテゴリを字下げして並べる
  const item = (c) => `<li>
    <button type="button" class="kb-legend-row" data-slice="${esc(c.key)}">
      <span class="kb-dot ${c.children.length ? 'is-group' : ''}" style="${dotStyle(c)}"></span>
      <span class="grow">
        <span class="kb-legend-name">${esc(c.name)}</span>
        <span class="kb-legend-sub">${Math.round(c.ratio * 100)}% ${money(c.amount)}</span>
      </span>
    </button>
    ${c.children.length ? `<ul class="kb-legend kb-legend-children">${c.children.map(item).join('')}</ul>` : ''}
  </li>`;

  const col = (label, list, total, edit = '') => `<div class="kb-legend-col">
    <h3 class="kb-legend-head"><span>${label}${edit}</span><strong>${money(total)}</strong></h3>
    ${list.length ? `<ul class="kb-legend">${list.map(item).join('')}</ul>` : `<p class="note">${t('なし')}</p>`}
  </div>`;

  return `<section class="card">
    ${donutSvg(donutSegments(allCats, fixed), t('支出'))}
    <div class="kb-legend-cols">
      ${col(t('支出'), variable, s.variable)}
      ${col(
        t('固定費'),
        fixedRows,
        fixedTotal,
        `<button type="button" class="stat-edit" data-action="fixed" aria-label="${esc(t('固定費を編集'))}">${PEN_ICON}</button>`
      )}
    </div>
  </section>`;
}

/** その分類（グループ・カテゴリ・固定費）の、この月の記録一覧 */
function openSliceSheet(row, { rows, categories, groups, fixedCosts }) {
  const catById = new Map(categories.map((c) => [c.id, c]));
  const fxById = new Map(fixedCosts.map((f) => [f.id, f]));
  // 円グラフのまとめ方（byCategory）と同じ見分け方。固定費そのものが消えた記録は「未分類」に入る
  const keyOf = (r) => (fxById.has(r.fixedCostId) ? `fx:${r.fixedCostId}` : `c:${r.categoryId ?? ''}`);
  const inside = new Set((row.children.length ? row.children : [row]).map((c) => c.key));
  const list = rows.filter(
    (r) =>
      r.type === 'expense' &&
      !r.reserve && // 円グラフと同じく、予備費から出した分は入れない
      inside.has(keyOf(r))
  );
  const total = list.reduce((n, r) => n + (Number(r.amount) || 0), 0);
  const days = new Map();
  for (const r of list) {
    if (!days.has(r.date)) days.set(r.date, []);
    days.get(r.date).push(r);
  }
  const body = `
    <ul class="kb-stats">
      <li><span>${t('件数')}</span><strong>${t('{n}件', { n: list.length })}</strong></li>
      <li><span>${t('合計')}</span><strong>${money(total)}</strong></li>
    </ul>
    ${
      list.length
        ? [...days.entries()]
            .sort(([a], [b]) => b.localeCompare(a))
            .map(
              ([date, items]) => `<section class="kb-day">
                <h3 class="section-title kb-day-head"><span>${dateShort(date)}</span><span>${money(
                  items.reduce((n, r) => n + (Number(r.amount) || 0), 0)
                )}</span></h3>
                <ul class="list compact-list">${items
                  .map(
                    (r) => `<li class="kb-row">
                      <button type="button" class="row-button" data-action="edit" data-id="${r.id}">
                        <span class="grow kb-name">${r.memo ? esc(r.memo) : ''}${
                          // グループの時は、メモがあっても中のどのカテゴリかを出す
                          !r.memo || row.children.length
                            ? `<span class="kb-memo">${esc(row.children.length ? ((fxById.get(r.fixedCostId) ?? catById.get(r.categoryId))?.name ?? row.name) : row.name)}</span>`
                            : ''
                        }</span>
                        <span class="kb-amount">${money(r.amount)}</span>
                      </button>
                    </li>`
                  )
                  .join('')}</ul>
              </section>`
            )
            .join('')
        : `<div class="placeholder">${t('この分類の記録はまだありません。')}</div>`
    }`;
  const cat = row.categoryId ? catById.get(row.categoryId) : null;
  const sheet = openSheet({ title: cat ? expenseCategoryName(cat, groups) : row.name, body });
  sheet.el.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="edit"]');
    if (!btn) return;
    sheet.close();
    openTransactionSheet(btn.dataset.id);
  });
}

/** 直近12か月の支出の棒グラフ。棒をタップするとその月に移る */
function yearHtml(months) {
  if (!months?.length) return '';
  const max = Math.max(1, ...months.map((m) => m.expense));
  const used = months.filter((m) => m.expense > 0);
  const avg = used.length ? Math.round(used.reduce((n, m) => n + m.expense, 0) / used.length) : 0;
  return `<section class="card">
    <h3 class="section-title">${t('この1年の支出')}</h3>
    <ul class="kb-year">
      ${months
        .map(
          (m) => `<li>
            <button type="button" data-month="${m.month}" class="${m.month === viewMonth ? 'is-current' : ''}"
                    aria-label="${esc(t('{month}の支出 {amount}', { month: m.month, amount: money(m.expense) }))}">
              <span class="kb-year-bar" style="height:${((m.expense / max) * 100).toFixed(1)}%"></span>
              <span class="kb-year-m">${Number(m.month.slice(5))}</span>
            </button>
          </li>`
        )
        .join('')}
    </ul>
    <p class="note">${t('記録のある月の平均 {amount}', { amount: money(avg) })}</p>
  </section>`;
}

// ===================== ② カレンダー =====================

const DOW = ['日', '月', '火', '水', '木', '金', '土'];

function mountCalendar(el) {
  let state = null;
  let stop = null;

  el.innerHTML = `<div class="stack"><div data-nav></div><div data-body></div></div>`;
  const navEl = el.querySelector('[data-nav]');
  const bodyEl = el.querySelector('[data-body]');

  bindMonthNav(navEl, () => subscribe());

  el.addEventListener('click', (e) => {
    const day = e.target.closest('[data-day]');
    if (day) {
      openTransactionSheet(null, { date: day.dataset.day });
      return;
    }
    const btn = e.target.closest('[data-action="edit"]');
    if (btn) openTransactionSheet(btn.dataset.id);
  });

  function render() {
    if (!state) return;
    const { rows } = state;
    navEl.innerHTML = monthNavHtml(viewMonth);

    const [y, m] = viewMonth.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    const start = weekStart();
    const firstDow = (new Date(y, m - 1, 1).getDay() - start + 7) % 7;
    const perDay = new Map();
    for (const r of rows) {
      const d = Number(r.date.slice(8, 10));
      const cur = perDay.get(d) ?? { expense: 0, income: 0 };
      if (!r.reserve) cur[r.type] += Number(r.amount) || 0; // 予備費は「今月」の支出と同じく入れない
      perDay.set(d, cur);
    }
    const max = Math.max(1, ...[...perDay.values()].map((v) => v.expense));
    const today = todayLocal();

    const cells = [];
    for (let i = 0; i < firstDow; i++) cells.push('<li class="kb-cal-pad" aria-hidden="true"></li>');
    for (let d = 1; d <= last; d++) {
      const date = `${viewMonth}-${String(d).padStart(2, '0')}`;
      const v = perDay.get(d);
      cells.push(`<li class="kb-cal-cell ${date === today ? 'is-today' : ''}">
        <button type="button" data-day="${date}" aria-label="${esc(t('{date}に記録する', { date }))}">
          <span class="kb-cal-d">${d}</span>
          ${v?.expense ? `<span class="kb-cal-sum" style="--heat:${Math.round((v.expense / max) * 100)}%">${money(v.expense)}</span>` : ''}
          ${v?.income ? '<span class="kb-cal-in" aria-hidden="true"></span>' : ''}
        </button>
      </li>`);
    }

    // 最後の週も7日分のマスをそろえる
    while (cells.length % 7) cells.push('<li class="kb-cal-pad" aria-hidden="true"></li>');

    bodyEl.innerHTML = `
      <ul class="kb-cal-dow" aria-hidden="true">${weekDays(DOW).map((d) => `<li>${t(d)}</li>`).join('')}</ul>
      <ul class="kb-cal">${cells.join('')}</ul>
      ${dayListHtml(rows, sourceFinder(state))}`;
  }

  function subscribe() {
    stop?.();
    stop = watch(
      async () => ({
        rows: await listByMonth(viewMonth),
        categories: await listExpenseCategories(),
        groups: await listExpenseGroups(),
        fixedCosts: await listFixedCosts(),
      }),
      (s) => {
        state = s;
        render();
      }
    );
  }
  subscribe();

  return () => stop?.();
}

/** 記録を日付ごとにまとめた一覧（色の丸とメモだけ。カテゴリ名は丸の色で表す） */
function dayListHtml(rows, sourceOf) {
  if (!rows.length) return `<div class="placeholder">${t('この月の記録はまだありません。')}</div>`;
  const days = new Map();
  for (const r of rows) {
    if (!days.has(r.date)) days.set(r.date, []);
    days.get(r.date).push(r);
  }
  return [...days.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, list]) => {
      const total = list.reduce((s, r) => s + (r.type === 'expense' && !r.reserve ? Number(r.amount) || 0 : 0), 0);
      return `<section class="kb-day">
        <h3 class="section-title kb-day-head"><span>${dateShort(date)}</span><span>${money(total)}</span></h3>
        <ul class="list compact-list">${list.map((r) => dayRowHtml(r, sourceOf)).join('')}</ul>
      </section>`;
    })
    .join('');
}

function dayRowHtml(r, sourceOf) {
  const { name, color } = sourceOf(r);
  return `<li class="kb-row ${r.type === 'income' ? 'is-income' : ''}">
    <button type="button" class="row-button" data-action="edit" data-id="${r.id}">
      <span class="kb-dot" style="background:${color}" aria-hidden="true"></span>
      <span class="grow kb-name">${r.memo ? esc(r.memo) : `<span class="kb-memo">${esc(name)}</span>`}${
        r.reserve ? `<span class="badge badge-muted">${t('予備費')}</span>` : ''
      }<span class="visually-hidden">${esc(name)}</span></span>
      <span class="kb-amount">${r.type === 'income' ? '+' : ''}${money(r.amount)}</span>
    </button>
  </li>`;
}

/** ほかの画面から「この月を見る」用 */
export function openMonth(month) {
  viewMonth = monthOf(`${month}-01`);
  segment = 'month';
}
