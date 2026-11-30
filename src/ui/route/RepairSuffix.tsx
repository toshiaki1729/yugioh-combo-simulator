import { branchKey, type HistoricalView } from '../../core';
import type { BookWorkspace } from './bookWorkspace';
import { hasInheritedForkReview } from './branchRows';
import { editScreenMessages as words } from './editScreenMessages';
import { HistoricalMoves, JudgmentLines } from './MoveNodes';

// 訂正で止まった手の理由は、その版の訂正の記録にある。復元した版には無いので出さない。
function readFailedReasons(book: BookWorkspace) {
  const { editor } = book;
  const steps = editor.book.revisions[branchKey(editor.ref)]?.edit?.steps ?? [];
  return new Map(steps.flatMap(step => (step.status === 'failed'
    ? [[step.nodeId, step.diagnostic.reason] as const] : [])));
}

// 先の手の結果を待って再確認を保留した手の判定の符号。
const HELD_CODE = 'awaiting-recheck';

// 保留した手の判定と理由はどの手も同じなので、まとめて 1 回だけ出す。
function isHeld(view: HistoricalView) {
  return view.judgment.finding.code === HELD_CODE;
}

// heldFirst があれば、その手の直前（止まった手の判定の後）に、保留の判定と理由を 1 回だけ挟む。
function SuffixAction({ group, reasons, label, heldFirst }: {
  group: readonly HistoricalView[]; reasons: readonly string[]; label: string;
  heldFirst?: HistoricalView;
}) {
  const split = heldFirst ? group.indexOf(heldFirst) : group.length;
  return (
    <li className="MoveList-action">
      <p className="MoveList-review">{label}</p>
      {split > 0 && <HistoricalMoves views={group.slice(0, split)} hidesJudgment={isHeld} />}
      {heldFirst && <JudgmentLines judgment={heldFirst.judgment} />}
      {split < group.length && (
        <HistoricalMoves views={group.slice(split)} hidesJudgment={isHeld} />
      )}
      {reasons.map((reason, index) => <p className="MoveNodes-reason" key={index}>{reason}</p>)}
    </li>
  );
}

/**
 * 確かめ直しが必要な枝を、最後に成り立つ手の後から開いたとき、その後に記録していた手順を読むだけで
 * 並べる。各操作に「確かめ直しが必要」を付け、止まった理由と読めなかった記録の理由を添える。保留した
 * 手の判定と理由は、最初の保留した手の直前に 1 回だけ出す。
 */
export function RepairSuffix({ book }: { book: BookWorkspace }) {
  const repair = book.editor.repair;
  if (!repair) return null;
  const failed = readFailedReasons(book);
  const firstHeld = repair.suffix.findIndex(group => group.some(isHeld));
  return (
    <div className="RepairSuffix">
      <h4 className="ZoneList-heading">{words.suffixHeading}</h4>
      <ol className="MoveList-actions">
        {repair.suffix.map((group, offset) => {
          const actionIndex = repair.firstActionIndex + offset;
          const reasons = [
            // 判定の理由と同じ文は、手の下に一度だけ出す。
            ...group.flatMap(view => {
              const reason = failed.get(view.nodeId);
              return reason && reason !== view.judgment.finding.reason ? [reason] : [];
            }),
            ...repair.suffixProblems.filter(row => row.actionIndex === actionIndex)
              .map(row => row.diagnostic.reason),
          ];
          return (
            <SuffixAction key={actionIndex} group={group} reasons={reasons} label={repair.label}
              heldFirst={offset === firstHeld ? group.find(isHeld) : undefined} />
          );
        })}
      </ol>
    </div>
  );
}

/**
 * 開いている枝の上に出す、確かめ直しが必要な理由。訂正で止まった手があれば、どこから入力を続けるか
 * を、分岐点までの手が止まっていれば抜け方を、分岐元を直して分かれた時点を失った枝ならそのことを示す。
 */
export function BranchReviewNotice({ book }: { book: BookWorkspace }) {
  const { editor } = book;
  const repair = editor.repair;
  const isForkReview = hasInheritedForkReview(editor.book, editor.ref.id);
  if (!repair && !isForkReview) return null;
  return (
    <div className="BranchReviewNotice">
      <p className="MoveList-review">{words.review}</p>
      {repair && (
        <p>
          {words.repair(repair.firstActionIndex + 1)}
          {!repair.forkProblem && words.repairContinue}
        </p>
      )}
      {repair?.forkProblem ? (
        <>
          <p className="MoveForm-problem">{repair.forkProblem.reason}</p>
          <p>{words.repairForkWays}</p>
        </>
      ) : repair && <p className="MoveForm-note">{words.repairHint}</p>}
      {isForkReview && <p>{words.forkReview}</p>}
    </div>
  );
}
