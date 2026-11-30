import type { EditBranchNames } from './actionEditWorkspace';
import { editScreenMessages as words } from './editScreenMessages';

function NameList({ heading, names, hint }: {
  heading: string; names: readonly string[]; hint?: string;
}) {
  if (names.length === 0) return null;
  return (
    <div className="EditBranchLists-group">
      <h4 className="ZoneList-heading">{heading}</h4>
      {hint && <p className="MoveForm-note">{hint}</p>}
      <ul className="EditBranchLists-names">
        {names.map((name, index) => <li key={index}>{name}</li>)}
      </ul>
    </div>
  );
}

/** 記録する前に、訂正・挿入で直す枝と、直さずに残す枝を名前で並べる。 */
export function EditPreviewLists({ names }: { names: EditBranchNames }) {
  return (
    <div className="EditBranchLists">
      <NameList heading={words.revisedHeading(names.revised.length)} names={names.revised} />
      <NameList heading={words.retainedHeading(names.retained.length)} names={names.retained}
        hint={words.retainedHint} />
      {names.openRetained && <p className="EditBranchLists-notice">{names.openRetained}</p>}
    </div>
  );
}

/** 確定した訂正・挿入で、直した枝と、直さずに残した枝。フォーカスはこの欄へ移す。 */
export function EditResultView({ names, focusKey }: { names: EditBranchNames; focusKey: string }) {
  return (
    <div className="EditBranchLists EditBranchLists-result" tabIndex={-1}
      data-focus-key={focusKey}>
      <p className="MoveForm-context">{words.result(names.revised.length)}</p>
      <NameList heading={words.resultRevised} names={names.revised} />
      <NameList heading={words.resultRetained} names={names.retained} />
      {names.openRetained && <p className="EditBranchLists-notice">{names.openRetained}</p>}
    </div>
  );
}
