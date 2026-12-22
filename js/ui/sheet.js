// 画面の下から出てくるパネル（シート）
// 使い方：
//   const sheet = openSheet({ title: '商品を登録', body: '<form>…</form>' });
//   sheet.el … シートの中身の要素（ここからフォームなどを探す）
//   sheet.close() … 閉じる
// 背景のタップ、「閉じる」ボタンでも閉じる。閉じた時は、開く前に見ていた場所に戻る。
import { esc } from '../lib/util.js';
import { t } from '../lib/i18n.js';
import { rememberPosition } from './scrollKeep.js';

/**
 * @param {{ title: string, body: string, onClose?: () => void }} opts
 */
export function openSheet({ title, body, onClose }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'sheet';
  dialog.innerHTML = `
    <div class="sheet-inner">
      <header class="sheet-header">
        <h2>${esc(title)}</h2>
        <button type="button" class="sheet-close" data-sheet-close aria-label="${esc(t('閉じる'))}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </header>
      <div class="sheet-body">${body}</div>
    </div>
  `;
  document.body.append(dialog);
  const backToPosition = rememberPosition();

  // 背景のスクロールを止める
  document.documentElement.classList.add('sheet-open');

  const close = () => {
    if (!dialog.open) return;
    dialog.close();
    backToPosition();
  };

  dialog.addEventListener('close', () => {
    dialog.remove();
    if (!document.querySelector('dialog.sheet[open]')) {
      document.documentElement.classList.remove('sheet-open');
    }
    backToPosition();
    onClose?.();
  });

  dialog.addEventListener('click', (e) => {
    // dialog 自体（＝背景部分）をタップしたら閉じる
    if (e.target === dialog || e.target.closest('[data-sheet-close]')) close();
  });

  dialog.showModal();
  return { el: dialog, close };
}
