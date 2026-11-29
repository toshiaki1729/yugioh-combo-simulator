import { createBaseDefinition } from '../catalog/assembleCatalog';
import { assumeDeckIdentity, getKnownCardName, listDeckIdentityCandidates, type BranchPremise,
  type Catalog, type InstanceId, type Selector } from '../core';
import { getBoardCardName } from './board';
import { draftProblem, readSelection, stopDraft } from './draftQuestions';
import type { DraftDiagnostic, Walk } from './draftTypes';
import { checkDraftSelector, type SelectorFrame } from './effectCandidates';
import { groupDeckCandidates } from './groupDeckCandidates';
import { moveMessages } from './moveMessages';
import type { RouteSession } from './routeSession';

/** 部分登録のデッキ外の名前も、登録時と同じカード情報で照合する。 */
export function getDeckSearchCatalog(session: RouteSession, konamiId: number): Catalog {
  const { catalog, getCard } = session;
  if (session.deck.registration !== 'partial'
    || catalog.cards.some(card => card.konamiId === konamiId)) return catalog;
  const data = getCard(konamiId);
  const definition = session.getBaseDefinition?.(konamiId) ?? (data && createBaseDefinition(data, {
    generatedAt: getCard.generatedAt ?? 'unversioned',
    specialSummonList: getCard.specialSummonList ?? null,
  }));
  return definition?.konamiId === konamiId ? { ...catalog, cards: [...catalog.cards, definition] }
    : catalog;
}

/** 名前で選んだカードが不明なときだけ、選択条件に合う元個体で入力を続けられる。 */
export function* offerDeckIdentity(frame: SelectorFrame, konamiId: number, selector: Selector,
  diagnostic: DraftDiagnostic, catalog: Catalog, isOptional: boolean, subjectSelector?: Selector):
  Walk<InstanceId | undefined> {
  const { state, session } = frame;
  const cardName = getKnownCardName(catalog, konamiId, session.getCard(konamiId)?.name);
  if (!cardName) return;
  const sources = state.identitySources ?? state.cards;
  const location = { zone: 'deck', player: 'self' } as const;
  const identity = { kind: 'known', konamiId } as const;
  const selecting = { ...frame, session: { ...session, catalog } };
  const atChoice = frame.legend.clauseKey !== undefined && frame.legend.choiceKey !== undefined;
  const atStart = !atChoice && state !== frame.step.state
    && listDeckIdentityCandidates(frame.step.state, konamiId, catalog);
  const candidates = listDeckIdentityCandidates(state, konamiId, catalog).flatMap(id => {
    if (atStart && !atStart.includes(id)) return [];
    const card = { instanceId: id, location, identity, owner: 'self', knownTo: [] } as const;
    if (checkDraftSelector(selecting, selector, card)
      || (subjectSelector && checkDraftSelector(selecting, subjectSelector, card))) return [];
    const source = sources.find(row => row.instanceId === id)!;
    return [{ id, label: getBoardCardName(session, source.identity) }];
  });
  if (!candidates.length) return;
  const options: { id: string; label: string }[] = [
    { id: 'assumeDeckIdentity', label: moveMessages.assumeDeckIdentity }];
  if (isOptional) options.unshift({ id: 'finish', label: moveMessages.finishDeckSelection });
  const answer = yield { ...frame.legend, kind: 'option', minimum: 1, maximum: 1,
    candidates: options, ...(isOptional ? {} : { continuationFor: diagnostic }) };
  const [option] = yield* readSelection(frame, answer, options, 1, 1);
  if (option.id === 'finish') return;
  const groupedCandidates = groupDeckCandidates(frame, candidates, true);
  const groups = groupedCandidates ?? candidates;
  let instanceId = candidates[0].id;
  if (groups.length > 1) {
    const which = yield { ...frame.legend, kind: 'operand', minimum: 1, maximum: 1, candidates,
      groupedCandidates };
    const [selected] = yield* readSelection(frame, which, candidates, 1, 1);
    instanceId = selected.id;
  }
  const premise: Extract<BranchPremise, { kind: 'assumeDeckIdentity' }> = {
    kind: 'assumeDeckIdentity', instanceId, konamiId, cardName,
    ...(frame.legend.clauseKey && { selection: { clauseKey: frame.legend.clauseKey,
      ...(frame.legend.choiceKey && { choiceKey: frame.legend.choiceKey }) } }),
    assumptions: [], evidenceIds: [],
  };
  const next = assumeDeckIdentity(state, premise, catalog);
  if (!next) return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  session.catalog.cards = catalog.cards;
  frame.identityPremises.push(premise);
  frame.selectedInstances.add(instanceId);
  frame.state = next;
  return instanceId;
}
