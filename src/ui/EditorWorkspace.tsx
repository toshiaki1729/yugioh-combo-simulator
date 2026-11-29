import { useMemo, useState } from 'react';
import { DeckWorkspace, type DeckWorkspaceProps } from './deck/DeckWorkspace';
import { initialWarningWorkspace } from './deck/warningWorkspace';

/** 編集画面の持ち主が受け取るもの。環境の ID の作り方はテストで差し替えられる。 */
export interface EditorWorkspaceProps extends Omit<DeckWorkspaceProps, 'warnings'> {
  createEnvironmentId?: () => string;
}

function createRandomEnvironmentId(): string {
  return crypto.randomUUID();
}

/**
 * 編集画面のページ全体の状態を持つ。警戒する誘発の環境は、デッキをまたいで共有するため、デッキの
 * 画面（DeckWorkspace）の外に置く。
 */
export function EditorWorkspace({
  createEnvironmentId = createRandomEnvironmentId, ...deckProps
}: EditorWorkspaceProps) {
  const [warnings, setWarnings] = useState(initialWarningWorkspace);
  const binding = useMemo(() => ({ workspace: warnings, onChange: setWarnings,
    createEnvironmentId }), [warnings, createEnvironmentId]);
  return <DeckWorkspace {...deckProps} warnings={binding} />;
}
