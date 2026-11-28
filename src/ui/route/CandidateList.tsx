import { useId } from 'react';
import type { Location } from '../../core';
import type { DraftQuestion } from '../../moves';
import type { CandidateRow } from './candidateRows';
import { questionMessages } from './questionMessages';
import { routeScreenMessages as messages } from './routeScreenMessages';
import type { RouteAction } from './routeWorkspace';

/** 候補の一覧が受け取るもの。isByZone は、候補のカードをゾーンごとに分けて出すか。 */
export interface CandidateListProps {
  question: DraftQuestion;
  rows: readonly CandidateRow[];
  isByZone: boolean;
  selection: readonly string[];
  dispatch: (action: RouteAction) => void;
}

// 発動するカードを探すゾーンの順。デッキとサイドデッキのカードは候補に出さない。
const sourceZones: readonly Location['zone'][] = ['hand', 'monster', 'extraMonster', 'spellTrap',
  'fieldSpell', 'material', 'graveyard', 'banished', 'extra'];
// ほかのカードを選ぶ問いでは、デッキとサイドデッキを最後に出す。
const cardZones: readonly Location['zone'][] = [...sourceZones, 'deck', 'side'];
// 「選ばない」の行の値。下書きには何も選ばない答えとして渡す。
const noneId = '';

interface RowView {
  row: CandidateRow;
  rank: number;
}

function OptionText({ row, rank }: RowView) {
  const note = [row.note, rank ? questionMessages.triggerRank(rank) : ''].filter(Boolean)
    .join('・');
  return (
    <span className="MoveForm-optionText">
      <span className="MoveForm-optionName">{row.text}</span>
      {note && <span className="MoveForm-note">{note}</span>}
      {row.reason && <span className="MoveForm-reason">{row.reason}</span>}
    </span>
  );
}

function describeZone(zone: Location['zone']) {
  return zone === 'material' ? messages.material : messages.zones[zone];
}

/** 1 つだけ選ぶ問いはラジオボタン、複数選べる問いはチェックボックスで候補を並べる。 */
export function CandidateList({
  question, rows, isByZone, selection, dispatch,
}: CandidateListProps) {
  const name = useId();
  const isMultiple = question.maximum > 1;
  // 誘発効果は選んだ順が発動順になるため、チェックした順のまま答える。
  const isOrdered = question.kind === 'triggerOrder';
  const canChooseNone = !isMultiple && question.minimum === 0 && question.maximum > 0;
  function handleChange(id: string) {
    if (!isMultiple) {
      dispatch({ type: 'select', ids: id === noneId ? [] : [id] });
      return;
    }
    const isSelected = selection.includes(id);
    const ordered = isSelected ? selection.filter(item => item !== id) : [...selection, id];
    // ほかの問いは候補の並び順にそろえ、チェックした順に左右されないようにする。
    const ids = isOrdered ? ordered : rows.map(row => row.id)
      .filter(rowId => (rowId === id ? !isSelected : selection.includes(rowId)));
    dispatch({ type: 'select', ids });
  }
  function renderRow(row: CandidateRow) {
    const rank = isOrdered ? selection.indexOf(row.id) + 1 : 0;
    const isChecked = row.id === noneId ? selection.length === 0 : selection.includes(row.id);
    return (
      <label className="MoveForm-option" key={row.id}>
        <input type={isMultiple ? 'checkbox' : 'radio'} name={name} value={row.id}
          checked={isChecked} onChange={() => handleChange(row.id)} />
        <OptionText row={row} rank={rank} />
      </label>
    );
  }
  const matched = rows.filter(row => !row.isMismatch);
  const mismatched = rows.filter(row => row.isMismatch);
  const isMismatchSelected = mismatched.some(row => selection.includes(row.id));
  const zones = question.kind === 'source' ? sourceZones : cardZones;
  return (
    <>
      {isByZone ? zones.map(zone => {
        // 名前で指定する行（デッキの名前・検索結果）は、デッキの個体の前に出す。
        const inZone = zone === 'deck'
          ? [...matched.filter(row => !row.zone), ...matched.filter(row => row.zone === zone)]
          : matched.filter(row => row.zone === zone);
        return inZone.length > 0 && (
          <div className="MoveForm-group" key={zone}>
            <p className="MoveForm-groupHeading">{describeZone(zone)}</p>
            {inZone.map(renderRow)}
          </div>
        );
      }) : matched.map(renderRow)}
      {canChooseNone && renderRow({ id: noneId, text: questionMessages.none, note: '', reason: '',
        isMismatch: false })}
      {mismatched.length > 0 && (
        <details className="MoveForm-more" open={isMismatchSelected || undefined}>
          <summary>{questionMessages.mismatched(mismatched.length)}</summary>
          {mismatched.map(renderRow)}
        </details>
      )}
    </>
  );
}
