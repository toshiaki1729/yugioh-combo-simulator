import type { ChainId } from '../identifiers';
import type { GameState } from '../state/gameState';

/** 盤面の応答の機会をチェーンと照合し、履歴があれば直前の手順が開いた機会とも照合する。 */
export function hasValidLinkWindow({ chain, window, history }: GameState) {
  if (window?.kind === 'link') {
    const top = chain?.links.at(-1);
    if (!chain || !top || window.chainId !== chain.id || top.link.chainId !== chain.id
      || top.link.id !== window.linkId || top.status !== 'pending'
      || chain.links.some(entry => entry.status === 'resolved')) return false;
  } else if (window && chain) {
    return false;
  }
  if (!history) return true;
  const last = history.at(-1);
  if (!last) return !window && !chain;
  if (last.windowId !== window?.id) return false;
  if (!window) return !last.linkId && !last.chainId;

  // 旧記録にはチェーンの最初のリンクにだけチェーン ID がある。
  let chainId: ChainId | undefined = last.chainId;
  for (let i = history.length - 2; i >= 0 && !chainId; i--) {
    const previous = history[i];
    if (!previous.windowId) continue;
    if (!previous.linkId) break;
    chainId = previous.chainId;
  }
  if (last.linkId) {
    return window.kind === 'link' && window.linkId === last.linkId
      && (!chainId || window.chainId === chainId);
  }
  if (chainId) return window.kind === 'afterChain' && window.chainId === chainId;
  return window.kind === 'afterProcedure';
}
