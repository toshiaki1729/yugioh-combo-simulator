import { useMemo } from 'react';
import { convertDeckDraft, type CardLookup } from '../../deck';
import type { CardSearchProps } from '../cards/CardSearch';
import { useCardDb } from '../cards/useCardDb';
import { DeckRegistration } from './DeckRegistration';
import { useDeckWorkspace } from './useDeckWorkspace';

/** 読み込み処理とデッキの識別子の作り方。テストでは差し替えられる。 */
export interface DeckWorkspaceProps extends CardSearchProps {
  createDeckId?: () => string;
}

function createRandomDeckId(): string {
  return crypto.randomUUID();
}

const findNoCard: CardLookup = () => undefined;

/** カードデータと定義を一度だけ読み込み、デッキの下書きを持って登録の画面に渡す。 */
export function DeckWorkspace({
  loadCards, loadAuthored, createDeckId = createRandomDeckId,
}: DeckWorkspaceProps) {
  const load = useCardDb(loadCards);
  const authored = useMemo(() => loadAuthored(), [loadAuthored]);
  const { state, actions } = useDeckWorkspace(createDeckId);
  const cardDb = load.status === 'ready' ? load.cardDb : undefined;
  // 問題が無ければ初手に使う版、あれば validateDeckDraft の問題をそのまま得る。
  const conversion = useMemo(
    () => convertDeckDraft(state.draft, cardDb?.getCard ?? findNoCard), [state.draft, cardDb],
  );
  return (
    <DeckRegistration
      load={load}
      authored={authored}
      state={state}
      actions={actions}
      problems={conversion.ok ? [] : conversion.problems}
    />
  );
}
