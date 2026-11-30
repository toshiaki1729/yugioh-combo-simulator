const controlSelector = 'input, textarea, button, summary';

// 閉じた折りたたみの中身と使えない操作には、フォーカスを移せない。
function isReachable(element: HTMLElement) {
  if (element.matches(':disabled')) return false;
  const closed = element.closest('details:not([open])');
  return !closed || (element.tagName === 'SUMMARY' && element.parentElement === closed);
}

/**
 * 段の中で最初にフォーカスを移す先。選んであるラジオボタンがあればそれ、無ければ最初に操作できる
 * もの（入力欄・折りたたみの見出し・ボタン）。選べる候補が無い段でも、段の外へ落とさない。
 */
export function findFirstControl(area: HTMLElement | null) {
  const checked = area?.querySelector<HTMLElement>('input[type="radio"]:checked');
  const controls = [...(checked ? [checked] : []),
    ...area?.querySelectorAll<HTMLElement>(controlSelector) ?? []];
  return controls.find(isReachable);
}
