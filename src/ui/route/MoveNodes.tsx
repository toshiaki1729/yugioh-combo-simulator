import type { HistoricalView, HistoryNode, JudgmentStatus } from '../../core';
import { routeScreenMessages as messages } from './routeScreenMessages';

const dangerStatuses: readonly JudgmentStatus[] = ['条件を満たさない', 'ルール上不可能'];

// アプリが足したパスとチェーンの終わりは、判定を出さずに操作の下へ小さく添える。
function isAddedNode({ executable }: HistoryNode) {
  const { kind } = executable.lifecycle;
  return kind === 'pass' || kind === 'closeChain';
}

function MoveNode({ view }: { view: HistoricalView }) {
  const { summary, judgment, labels } = view;
  const isDanger = dangerStatuses.includes(judgment.status);
  return (
    <div className="MoveNodes-node">
      <p className="MoveNodes-summary">{summary}</p>
      <p className={isDanger ? 'MoveNodes-status MoveNodes-danger' : 'MoveNodes-status'}>
        {messages.judgment(judgment.status)}
      </p>
      {judgment.finding.reason && <p className="MoveNodes-reason">{judgment.finding.reason}</p>}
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

/** 再生できない枝の 1 つの操作。実行用の記録を読まず、記録した表示文と判定だけを順に出す。 */
export function HistoricalMoves({ views }: { views: readonly HistoricalView[] }) {
  return (
    <div className="MoveNodes">
      {views.map(view => <MoveNode key={view.nodeId} view={view} />)}
    </div>
  );
}
