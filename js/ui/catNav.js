// カテゴリの一覧（ページ内リンク）
// 画面にあるカテゴリをアイコンで並べ、押すとそのカテゴリまで移動する。スクロールしても上に残り、今見ているカテゴリに色が付く。
// 高さは最大2段。2段で画面の幅に収まらないほど多い時だけ、横にスクロールする
//
// 使い方：
//   <nav class="cat-nav" data-cat-nav hidden></nav>  … 一覧と同じ親の中に置く（スクロール中も残すため）
//   <section data-cat="カテゴリID">…</section>       … 移動先
//   const nav = bindCatNav(el); nav.update(groupByCategory() の結果); 画面を離れる時に nav.destroy()
import { categoryMark, showSelected } from './iconPicker.js';
import { esc } from '../lib/util.js';
import { t } from '../lib/i18n.js';

/** これより多いと2段にする */
const ONE_ROW_MAX = 8;

export function bindCatNav(root) {
  const nav = root.querySelector('[data-cat-nav]');
  nav.setAttribute('aria-label', t('カテゴリ'));
  let key = '';
  let shown = null; // 今色が付いているカテゴリ
  let picked = null; // 押したカテゴリ（いちばん下の方は上まで動かせないので、押した物に色を付けておく）
  let frame = 0;

  const sections = () => [...root.querySelectorAll('[data-cat]')];
  /** 一覧が上に固定された時の下端 */
  const stuckBottom = () => (parseFloat(getComputedStyle(nav).top) || 0) + nav.offsetHeight;

  function mark() {
    frame = 0;
    const list = sections();
    if (!list.length || nav.hidden) return;
    const line = stuckBottom() + 12;
    const passed = list.filter((s) => s.getBoundingClientRect().top <= line);
    const current = picked ?? (passed[passed.length - 1] ?? list[0]).dataset.cat;
    nav.querySelectorAll('[data-jump]').forEach((b) => {
      if (b.dataset.jump === current) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
    if (current !== shown) {
      shown = current;
      showSelected(nav, '[aria-current]', 'smooth');
    }
  }
  const later = () => (frame ||= requestAnimationFrame(mark));
  const release = () => (picked = null);

  nav.addEventListener('click', (e) => {
    const b = e.target.closest('[data-jump]');
    if (!b) return;
    const to = sections().find((s) => s.dataset.cat === b.dataset.jump);
    if (!to) return;
    picked = b.dataset.jump;
    window.scrollTo({ top: to.getBoundingClientRect().top + window.scrollY - stuckBottom() - 8, behavior: 'smooth' });
    mark();
  });
  window.addEventListener('scroll', later, { passive: true });
  window.addEventListener('touchmove', release, { passive: true });
  window.addEventListener('wheel', release, { passive: true });

  return {
    /** @param {Array<{categoryId:string|null, name:string, icon?:string, colorIndex?:number}>} cats 画面に出ているカテゴリ（1つだけなら一覧は出さない） */
    update(cats) {
      const next = JSON.stringify(cats.map((c) => [c.categoryId, c.name, c.icon, c.colorIndex]));
      if (next !== key) {
        key = next;
        shown = null;
        // 並びは左から右へ読めるようにする（2段なら、1段目の続きが2段目）
        nav.style.setProperty('--cols', cats.length > ONE_ROW_MAX ? Math.ceil(cats.length / 2) : Math.max(cats.length, 6));
        nav.innerHTML = cats
          .map((c) => `<button type="button" data-jump="${esc(c.categoryId ?? '')}">${categoryMark(c)}<span>${esc(t(c.name))}</span></button>`)
          .join('');
        nav.hidden = cats.length < 2;
      }
      later();
    },
    destroy() {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', later);
      window.removeEventListener('touchmove', release);
      window.removeEventListener('wheel', release);
    },
  };
}
