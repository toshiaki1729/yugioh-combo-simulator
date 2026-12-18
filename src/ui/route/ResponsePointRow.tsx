import { getBoardCardName, type CardResponseAnswer, type RouteSession, type WarnedResponsePoint }
  from '../../moves';
import { getPointKey } from './bookWorkspace';
import { branchScreenMessages as words } from './branchScreenMessages';
import { goalScreenMessages as goalWords } from '../goals/goalScreenMessages';
import type { RouteAction } from './routeWorkspace';

/**
 * 応答できる時点の行が受け取るもの。problem は分岐を始められなかった理由、marks はこの時点から
 * 分かれて「マスカン候補」の印を付けた枝の名前。
 */
export interface ResponsePointRowProps {
  point: WarnedResponsePoint;
  session: Pick<RouteSession, 'catalog' | 'getCard'>;
  problem: string;
  marks?: readonly string[];
  /** 「相手の手札誘発を受ける枝を作る」を出すか。止めた枝では、そこから分岐しない。 */
  canFork?: boolean;
  dispatch?: (action: RouteAction) => void;
}

// 確かめられない理由は効果ごとに出る。同じ文と、ほかの理由の文に含まれる文は 1 回だけにする。
function listReasons(card: CardResponseAnswer) {
  const reasons = [...new Set(card.effects.filter(effect => effect.kind === 'undecidable')
    .flatMap(effect => [effect.reason, ...effect.missingFacts.map(fact => fact.reason)]))];
  return reasons.filter(reason => !reasons.some(other => other !== reason
    && other.includes(reason)));
}

/**
 * 相手が応答できる時点。警戒する誘発のうち、コアが撃てると判定したものだけを名前で示す。撃てない
 * と判定した誘発は出さない（撃てないとは書かない）。分岐はどの時点からでも始められる。
 */
export function ResponsePointRow({ point, session, problem, marks = [], canFork = true,
  dispatch }: ResponsePointRowProps) {
  const nameOf = (konamiId: number) => getBoardCardName(session, { kind: 'known', konamiId });
  const able = point.cards.filter(card => card.kind === 'can').map(card => nameOf(card.konamiId));
  const undecidable = point.cards.filter(card => card.kind === 'undecidable');
  function handleFork() {
    dispatch?.({ type: 'fork', nodeId: point.nodeId, windowId: point.windowId });
  }
  return (
    <div className="ResponsePoint">
      <p className="ResponsePoint-timing">{point.description}</p>
      {able.length > 0 && <p className="ResponsePoint-able">{words.able(able)}</p>}
      {marks.length > 0 && <p className="ResponsePoint-mark">{goalWords.markedPoint(marks)}</p>}
      {undecidable.length > 0 && (
        <details className="ResponsePoint-undecidable">
          <summary>{words.undecidable}</summary>
          <ul className="ResponsePoint-reasons">
            {undecidable.map(card => (
              <li key={card.konamiId}>
                {words.undecidableCard(nameOf(card.konamiId), listReasons(card).join(''))}
              </li>
            ))}
          </ul>
        </details>
      )}
      {canFork && dispatch && (
        <button type="button" data-focus-key={getPointKey(point)}
          aria-label={words.forkLabel(point.description)} onClick={handleFork}>
          {words.fork}
        </button>
      )}
      <p className="MoveForm-problem" aria-live="polite">{problem}</p>
    </div>
  );
}
