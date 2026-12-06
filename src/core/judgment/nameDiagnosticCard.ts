import type { Catalog } from '../catalog/definitions';
import { historyCardMessages } from '../history/historyMessages';
import { describeUnknownFact, operationCardMessages } from '../operations/operationMessages';
import type { CardIdentity } from '../state/cards';
import type { GameState } from '../state/gameState';
import { getKnownCardName } from '../state/cardProperties';
import type { Diagnostic } from './judgment';

const cardMessages: Partial<Record<string, (card: string) => string>> = {
  ...operationCardMessages, ...historyCardMessages,
};

/** 診断の照合に使う詳細は保持し、その盤面で特定できたカードの名前だけを表示に使う。 */
export function nameDiagnosticCard<T extends Diagnostic>(diagnostic: T, state: GameState,
  catalog: Catalog, getName?: (identity: CardIdentity) => string): T {
  const { code, detail, factKey } = diagnostic;
  const format = code === 'selector-fact-unknown' && factKey
    ? (subject: string) => describeUnknownFact(subject, factKey) : cardMessages[code];
  if (diagnostic.unnamedCardIds?.length || !detail || !format) return diagnostic;
  let identity = state.cards.find(card => card.instanceId === detail)?.identity
    ?? state.identitySources?.find(card => card.instanceId === detail)?.identity;
  const canReferToName = code === 'declaration-repeated' || code === 'selector-mismatch'
    || code === 'selector-fact-unknown';
  if (!identity && canReferToName && /^\d+$/u.test(detail)) {
    identity = { kind: 'known', konamiId: Number(detail) };
  }
  if (!identity) return diagnostic;
  const name = getName?.(identity) ?? (identity.kind === 'known'
    ? getKnownCardName(catalog, identity.konamiId) : undefined);
  if (!name) return diagnostic;
  return { ...diagnostic, reason: format(`「${name}」`) };
}
