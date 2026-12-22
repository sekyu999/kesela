// 保存ボタンのないフォーム：直した時点で保存する
//
// ・入力が止まったら保存、欄を離れた時・シートを閉じた時にも保存（書き残しをなくす）
// ・途中の空欄などでエラーを出さないよう、エラーは欄を離れた時だけ見せる。不正な値は保存しない
// ・Enter（キーボードの「完了」）でシートを閉じる
import { showErrors } from './form.js';
import { toast } from './toast.js';
import { t } from '../lib/i18n.js';
import { ValidationError } from '../data/productRepo.js';

const DELAY = 400;

/**
 * @param {HTMLFormElement} form
 * @param {() => Promise<void>} save 今のフォームの内容を保存する。不正なら ValidationError を投げる
 * @param {{ onEnter?: () => void }} [opts] onEnter … Enter で保存できた後に呼ぶ（シートを閉じる）
 * @returns {{ flush: () => Promise<boolean> }} flush は書き残しを保存する（シートの onClose で呼ぶ）
 */
export function bindAutosave(form, save, { onEnter } = {}) {
  let timer = null;
  let dirty = false;
  let queue = Promise.resolve(true);

  function run(showError) {
    clearTimeout(timer);
    if (!dirty) return queue;
    dirty = false;
    // 前の保存が終わってから次を保存する（古い内容で上書きしないように）
    queue = queue.then(async () => {
      try {
        await save();
        return true;
      } catch (err) {
        dirty = true;
        if (!(err instanceof ValidationError)) {
          console.error(err);
          toast(t('保存できませんでした'));
          return false;
        }
        if (showError) showErrors(form, err.errors, { focus: false });
        return false;
      }
    });
    return queue;
  }

  form.addEventListener('input', () => {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => run(false), DELAY);
  });
  form.addEventListener('change', () => {
    dirty = true;
    run(true);
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('keydown', async (e) => {
    // 日本語の変換を確定する Enter では閉じない
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    if (await run(true)) onEnter?.();
  });

  return { flush: () => run(false) };
}
