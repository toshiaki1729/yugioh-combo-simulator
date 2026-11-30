import { confirmDeckSelection, failAbsentDeckCard, listDeckIdentityCandidates, queryDeckPresence,
  type ChoiceDeckOrigin, type InstanceId, type LocatedCard, type Player } from '../core';
import { draftProblem, findDraftCardName, pick, stopDraft } from './draftQuestions';
import type { DraftDiagnostic, DraftFrame, Walk } from './draftTypes';
import type { listSelectorCandidates, SelectorFrame } from './effectCandidates';
import { moveMessages } from './moveMessages';

/** すでに選んだ分を除いて、指定した名前がデッキに残っているか確かめる。 */
export function getDeckPresenceProblem(frame: DraftFrame & { actor: Player }, konamiId: number,
  player: Player, catalog = frame.session.catalog, excluded: readonly InstanceId[] = []):
  DraftDiagnostic | undefined {
  const name = findDraftCardName(frame.session, konamiId);
  if (!name) return draftProblem(frame, 'draft-answer-invalid');
  const result = queryDeckPresence(frame.state, konamiId, catalog, player, frame.actor, name,
    excluded);
  if (result.presence === 'present') return;
  if (result.presence === 'undetermined') {
    const registered = frame.state.players[player].registeredDeck?.entries.main
      .some(entry => 'konamiId' in entry && entry.konamiId === konamiId);
    return { ...result.diagnostic, status: result.status,
      reason: result.diagnostic.reason + (registered ? '' : moveMessages.deckRegistrationHint) };
  }
  const absent = failAbsentDeckCard(player, konamiId, name);
  return { ...absent.diagnostic, status: absent.status };
}

type OriginKind = 'cards' | 'operand' | 'targets';
type Row = ReturnType<typeof listSelectorCandidates>[number];
type DeckSelection = {
  cards: InstanceId[];
  fromDeck?: ChoiceDeckOrigin;
  selected?: readonly LocatedCard[];
};

/** 所在の定まらない同名個体は、必要な枚数が確認できた範囲で選ぶ。 */
export function* pickRegisteredCopies(frame: SelectorFrame, kind: OriginKind, rows: readonly Row[],
  player: Player, konamiId: number, minimum: number, maximum: number): Walk<DeckSelection> {
  const initial = frame.state;
  const { catalog } = frame.session;
  const cards: InstanceId[] = [];
  let remaining = rows;
  while (remaining.length && cards.length < maximum) {
    let allCertain = true;
    const candidates = remaining.map(row => {
      const result = confirmDeckSelection(frame.state, player, [row.id], catalog, frame.actor);
      if (!result.ok || result.value !== frame.state) allCertain = false;
      return result.ok ? row : { ...row, diagnostic: { ...result.diagnostic,
        status: result.status } };
    });
    const pickTogether = allCertain || player !== 'self'
      || !listDeckIdentityCandidates(frame.state, konamiId, frame.session.catalog).length;
    const limit = pickTogether ? Math.min(maximum - cards.length, candidates.length) : 1;
    const needed = Math.max(0, Math.min(minimum - cards.length, limit));
    const selected = candidates.length === 1 && needed === 1 && !candidates[0].diagnostic
      ? candidates : yield* pick(frame, kind, candidates, needed, limit);
    if (!selected.length) break;
    const ids = selected.map(row => row.id);
    for (const id of ids) {
      const problem = getDeckPresenceProblem(frame, konamiId, player, frame.session.catalog, cards);
      if (problem) return yield* stopDraft(problem);
      cards.push(id);
      const result = confirmDeckSelection(initial, player, cards, catalog, frame.actor);
      if (!result.ok) return yield* stopDraft({ ...result.diagnostic, status: result.status });
      frame.state = result.value;
    }
    if (pickTogether || getDeckPresenceProblem(frame, konamiId, player,
      frame.session.catalog, cards)) break;
    remaining = remaining.filter(row => !ids.includes(row.id));
  }
  if (!cards.length && minimum > 0) {
    return yield* stopDraft(draftProblem(frame, 'draft-no-candidate'));
  }
  return { cards, fromDeck: player };
}

/** デッキの元個体を選んだ入力と、記録に残す所在。 */
export type { DeckSelection, OriginKind, Row };
