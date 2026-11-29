import type { HistoricalView, HistoryNode, JudgmentStatus } from '../../core';
import { routeScreenMessages as messages } from './routeScreenMessages';

const dangerStatuses: readonly JudgmentStatus[] = ['条件を満たさない', 'ルール上不可能'];

// アプリが足したパスとチェーンの終わりは、判定を出さずに操作の下へ小さく添える。
function isAddedNode({ executable }: HistoryNode) {
  const { kind } = executable.lifecycle;
  return kind === 'pass' || kind === 'closeChain';
}

/** 手の判定と理由。判定の語を先に、危険な判定は --danger で出す。 */
export function JudgmentLines({ judgment }: Pick<HistoricalView, 'judgment'>) {
  const isDanger = dangerStatuses.includes(judgment.status);
  return (
    <>
      <p className={isDanger ? 'MoveNodes-status MoveNodes-danger' : 'MoveNodes-status'}>
        {messages.judgment(judgment.status)}
      </p>
      {judgment.finding.reason && <p className="MoveNodes-reason">{judgment.finding.reason}</p>}
    </>
  );
}

function MoveNode({ view, isJudgmentShown = true }: {
  view: HistoricalView; isJudgmentShown?: boolean;
}) {
  const { summary, judgment, labels } = view;
  return (
    <div className="MoveNodes-node">
      <p className="MoveNodes-summary">{summary}</p>
      {isJudgmentShown && <JudgmentLines judgment={judgment} />}
      {labels.length > 0 && <p className="MoveNodes-labels">{labels.join('・')}</p>}
    </div>
  );
}

/** 1 つのプレイヤー操作で記録した手順。判定を持つ手を先に、足した手を小さく出す。 */
export function MoveNodes({ nodes }: { nodes: readonly HistoryNode[] }) {
  const main = nodes.filter(node => !isAddedNode(node));
  const added = nodes.filter(isAddedNode);
  const shown = main.length > 0 ? main : added;
  const compact = main.length > 0 ? added : [];
  return (
    <div className="MoveNodes">
      {shown.map(node => <MoveNode key={node.executable.id} view={node.historical} />)}
      {compact.length > 0 && (
        <ul className="MoveNodes-added">
          {compact.map(node => <li key={node.executable.id}>{node.historical.summary}</li>)}
        </ul>
      )}
    </div>
  );
}

/**
 * 再生できない枝の 1 つの操作。実行用の記録を読まず、記録した表示文と判定だけを順に出す。
 * hidesJudgment が真を返す手は、判定と理由を省く（まとめて別に出すとき）。
 */
export function HistoricalMoves({ views, hidesJudgment }: {
  views: readonly HistoricalView[];
  hidesJudgment?: (view: HistoricalView) => boolean;
}) {
  return (
    <div className="MoveNodes">
      {views.map(view => (
        <MoveNode key={view.nodeId} view={view} isJudgmentShown={!hidesJudgment?.(view)} />
      ))}
    </div>
  );
}
