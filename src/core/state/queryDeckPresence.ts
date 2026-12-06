import type { Catalog } from '../catalog/definitions';
import type { InstanceId, Player } from '../identifiers';
import type { Diagnostic } from '../judgment/judgment';
import type { CardIdentity, CardInstance } from './cards';
import type { GameState } from './gameState';
import { getLayouts } from './identityLayouts';
import { matchInstances } from './instanceAssignments';
import { getKnownCardName, matchCardAttributes } from './cardProperties';
import { hasReachedCopyLimit } from './assumeDeckIdentity';
import { countRecordedMatches } from './recordedSelectorCount';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast } from '../history/history';

const messages = {
  'deck-card-absent': (name?: string) => name ? `デッキに「${name}」は残っていません。`
    : '指定したカードはデッキに残っていません。',
  'deck-presence-unknown': (name?: string) => name ? `「${name}」がデッキに何枚残っているか分かりません。`
    : '指定したカードがデッキに何枚残っているか分かりません。',
};

/** 入力と再生で、名前の判明したカードの不在を同じ理由で伝える。 */
export function failAbsentDeckCard(player: Player, konamiId: number, name?: string) {
  const code = 'deck-card-absent';
  return { ok: false, status: '条件を満たさない', diagnostic: { code, detail: String(konamiId),
    path: ['players', player], reason: messages[code](name) } } as const;
}

/** 指定したプレイヤーから見て、メインデッキにその名前が残っているか。 */
export type DeckPresence = { presence: 'present' | 'absent' }
  | { presence: 'undetermined'; status: '情報不足'; diagnostic: Diagnostic };

/** 各割り当てについて、全コピーが同時にデッキの外にあり得るかを調べる。 */
export function queryDeckPresence(
  state: GameState, konamiId: number, catalog: Catalog, player: Player = 'self',
  viewer: Player = player, cardName?: string, excluded: readonly InstanceId[] = [],
  evaluator = CURRENT_EVALUATOR_VERSION,
): DeckPresence {
  if (isEvaluatorAtLeast(evaluator, '7')) {
    const result = countRecordedMatches(state, catalog,
      { side: 'actor', zones: ['deck'], konamiIds: [konamiId] }, 1,
      { actor: player, evaluator, excluded });
    if (result.kind === 'unknown') {
      const code = 'deck-presence-unknown';
      const name = getKnownCardName(catalog, konamiId, cardName);
      return { presence: 'undetermined', status: '情報不足',
        diagnostic: { ...result.diagnostic, code, detail: String(konamiId),
          reason: messages[code](name) + result.diagnostic.reason } };
    }
    return { presence: result.kind === 'enough' ? 'present' : 'absent' };
  }
  const owner = state.players[player];
  const registration = owner.registeredDeck;
  const isExact = registration?.registration === 'full' || registration?.entries.main.some(entry =>
    'konamiId' in entry && entry.konamiId === konamiId && 'certainty' in entry
    && entry.certainty === 'exact');
  const sources = new Map<string, Pick<CardInstance, 'identity'> & { owner: Player | null }>(
    state.cards.map(card => [card.instanceId, card]),
  );
  for (const source of state.identitySources ?? []) sources.set(source.instanceId, source);
  const allNamed = isExact
    || (player === 'self' && hasReachedCopyLimit(state, konamiId, catalog, evaluator));
  const named: CardIdentity = { kind: 'known', konamiId };
  const isNamed = (identity?: CardIdentity) => identity?.kind === 'known'
    && identity.konamiId === konamiId;
  let canBePresent = owner.remainingDeckCount === null;
  let canBeAbsent = false;
  const possibilities = state.limitedViews?.includes(viewer)
    ? [state.cards.map(card => card.possibleInstances![viewer])]
    : getLayouts(state, viewer).map(layout => layout.domains);
  for (const domains of possibilities) {
    const withoutName = domains.map((candidates, i) => {
      const location = state.cards[i].location;
      if (location.zone !== 'deck' || location.player !== player) return candidates;
      canBePresent ||= candidates.some(id => {
        if (excluded.includes(id)) return false;
        const source = sources.get(id);
        const identity = source?.identity;
        if (!identity || identity.kind === 'unresolved' || isNamed(identity)) return true;
        return identity.kind === 'anonymous' && (!allNamed || source.owner !== player)
          && matchCardAttributes(named, identity.attributes, catalog) !== false;
      });
      return candidates.filter(id => excluded.includes(id) || !isNamed(sources.get(id)?.identity));
    });
    canBeAbsent ||= !!matchInstances(withoutName);
  }
  if (!canBePresent) return { presence: 'absent' };
  if (!canBeAbsent) return { presence: 'present' };
  const code = 'deck-presence-unknown';
  return { presence: 'undetermined', status: '情報不足', diagnostic: { code,
    detail: String(konamiId), reason: messages[code](getKnownCardName(catalog, konamiId, cardName)),
    path: ['players', player, 'deckKnowledgeByViewer', viewer] } };
}
