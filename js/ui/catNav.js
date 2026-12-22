// カテゴリの一覧（ページ内リンク）
// 画面にあるカテゴリを全部並べ、押すとそのカテゴリまで移動する。スクロールしても上に残り、今見ているカテゴリに色が付く。
//
// 使い方：
//   <nav class="cat-nav" data-cat-nav hidden></nav>  … 一覧と同じ親の中に置く（スクロール中も残すため）
//   <section data-cat="カテゴリID">…</section>       … 移動先
//   const nav = bindCatNav(el); nav.update([{ id, name }]); 画面を離れる時に nav.destroy()
import { esc } from '../lib/util.js';
import { t } from '../lib/i18n.js';

export function bindCatNav(root) {
  const nav = root.querySelector('[data-cat-nav]');
  nav.setAttribute('aria-label', t('カテゴリ'));
  let key = '';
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
    /** @param {Array<{id:string, name:string}>} cats 画面に出ているカテゴリ（1つだけなら一覧は出さない） */
    update(cats) {
      const next = JSON.stringify(cats.map((c) => [c.id, c.name]));
      if (next !== key) {
        key = next;
        nav.innerHTML = cats.map((c) => `<button type="button" data-jump="${esc(c.id)}">${esc(t(c.name))}</button>`).join('');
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
