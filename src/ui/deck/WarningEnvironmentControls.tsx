import { useId, useRef, useState, type ChangeEvent, type RefObject } from 'react';
import type { WarningEnvironment } from '../../warnings';
import { EnvironmentDeleteConfirm, EnvironmentNameForm } from './WarningEnvironmentForms';
import { warningScreenMessages as messages } from './warningScreenMessages';
import type { WarningAction } from './warningWorkspace';

/** 操作を適用し、結果の文を読み上げる。受け付けなかった理由を返す（受け付けたら空）。 */
export type RunWarningAction = (action: WarningAction, notice: string) => Promise<string>;

/** 環境の選択と、環境の作成・名前の変更・削除が受け取るもの。 */
export interface WarningEnvironmentControlsProps {
  environments: readonly WarningEnvironment[];
  deckId: string;
  /** このデッキで選んでいる環境。「環境なし」では undefined。 */
  selected: WarningEnvironment | undefined;
  run: RunWarningAction;
  createEnvironmentId: () => string;
}

type Mode = 'idle' | 'create' | 'rename' | 'delete';

// 入力欄と確認を閉じたら、開いたボタンか、環境の選択へフォーカスを戻す。
function useControlFocus() {
  const [mode, setMode] = useState<Mode>('idle');
  const selectRef = useRef<HTMLSelectElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const renameRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  function close(target: RefObject<HTMLElement>) {
    setMode('idle');
    target.current?.focus();
  }
  return { mode, setMode, close, selectRef, createRef, renameRef, deleteRef };
}

/** 「環境」の選択と、環境を作る・名前を変える・削除する操作。 */
export function WarningEnvironmentControls({
  environments, deckId, selected, run, createEnvironmentId,
}: WarningEnvironmentControlsProps) {
  const selectId = useId();
  const focus = useControlFocus();
  const { mode, setMode, close } = focus;
  function handleSelect(event: ChangeEvent<HTMLSelectElement>) {
    setMode('idle');
    run({ type: 'selectEnvironment', deckId, id: event.target.value || null }, '');
  }
  async function handleCreate(name: string) {
    const action = { type: 'createEnvironment', deckId, id: createEnvironmentId(), name } as const;
    const problem = await run(action, messages.created(name.trim()));
    if (!problem) close(focus.selectRef);
    return problem;
  }
  async function handleRename(name: string) {
    if (!selected) return '';
    const problem = await run({ type: 'renameEnvironment', id: selected.id, name },
      messages.renamed(name.trim()));
    if (!problem) close(focus.renameRef);
    return problem;
  }
  async function handleDelete() {
    if (selected) {
      const problem = await run({ type: 'deleteEnvironment', id: selected.id },
        messages.deleted(selected.name));
      if (problem) return;
    }
    close(focus.selectRef);
  }
  return (
    <div className="DeckWarnings-environment">
      <label className="DeckSettings-label" htmlFor={selectId}>{messages.environment}</label>
      <select id={selectId} ref={focus.selectRef} value={selected?.id ?? ''}
        onChange={handleSelect}>
        <option value="">{messages.noEnvironment}</option>
        {environments.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
      <div className="DeckWarnings-buttons">
        <button type="button" ref={focus.createRef} onClick={() => setMode('create')}>
          {messages.createEnvironment}
        </button>
        {selected && (
          <>
            <button type="button" ref={focus.renameRef} onClick={() => setMode('rename')}
              aria-label={messages.withTarget(messages.renameEnvironment, selected.name)}>
              {messages.renameEnvironment}
            </button>
            <button type="button" ref={focus.deleteRef} onClick={() => setMode('delete')}
              aria-label={messages.withTarget(messages.deleteEnvironment, selected.name)}>
              {messages.deleteEnvironment}
            </button>
          </>
        )}
      </div>
      {mode === 'create' && <EnvironmentNameForm name="" submitLabel={messages.create}
        onApply={handleCreate} onCancel={() => close(focus.createRef)} />}
      {mode === 'rename' && selected && <EnvironmentNameForm name={selected.name}
        submitLabel={messages.applyName} onApply={handleRename}
        onCancel={() => close(focus.renameRef)} />}
      {mode === 'delete' && selected && <EnvironmentDeleteConfirm name={selected.name}
        onConfirm={handleDelete} onCancel={() => close(focus.deleteRef)} />}
    </div>
  );
}
