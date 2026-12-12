import data from '../../../data/catalog/artmage.json';
import { applyNode, applyOperations, decodeCatalog, type ClauseOutcome, type EffectReference,
  type ExecutableNode, type GameState, type LocatedCard, type NodeId, type Player } from '../../../src/core';
import { valueOf } from './branchRoute';
import { activation, clause, step } from './historyNodes';
import { fullDeck, start } from './openingDecks';
import { context, graveyard, monster, move, specify, summon } from './reducerBoards';

export const catalog = valueOf(decodeCatalog(data));

export function getEffect(konamiId: number, key: string, revision?: string) {
  const card = catalog.cards.find(card => card.konamiId === konamiId);
  const definitions = [...card?.effects ?? [], ...(revision ? card?.previousEffects ?? [] : [])];
  const effect = definitions.find(entry => entry.effectKey === key && (!revision || entry.revision === revision));
  if (!effect) throw new Error(`Missing effect ${konamiId}/${key}`);
  return effect;
}

export function reference(konamiId: number, key: string, pinned?: string): EffectReference {
  const { revision, domain, effectKey, printedLabel } = getEffect(konamiId, key, pinned);
  return { konamiId, effectKey, printedLabel, revision, domain };
}

export function startBoard(hand: number[], remaining: number[] = [], extra: number[] = []) {
  const main = [...hand, ...remaining];
  const deck = { ...fullDeck, mainTotal: main.length, entries: {
    main: [...new Set(main)].map(konamiId => ({ konamiId, copies: main.filter(id => id === konamiId).length })),
    extra: [...new Set(extra)].map(konamiId => ({ konamiId, copies: extra.filter(id => id === konamiId).length })), side: [],
  } };
  return start(deck, specify(hand.map(konamiId => ({ kind: 'card', konamiId })))).state;
}

export function activateEffect(state: GameState, source: LocatedCard, ref: EffectReference, name: string,
  clauses: ClauseOutcome[] = [], actor: Player = 'self'): ExecutableNode {
  const node = activation(state, name, source, actor, state.chain?.id ?? `chain:${name}`);
  const link = { ...node.lifecycle.link, effect: ref };
  const policy = getEffect(ref.konamiId, ref.effectKey, ref.revision).usage[0];
  const transitions = ['reserve', 'consume'] as const;
  return { ...node, versions: { ...node.versions, definitions: [ref] }, lifecycle: { ...node.lifecycle, link }, clauses,
    usageTransitions: policy ? transitions.map(transition => ({ kind: 'usage', transition, effect: ref,
      commitment: { linkId: link.id }, subject: { scope: 'cardName', konamiId: ref.konamiId, player: actor, policyKey: policy.key } })) : [] };
}

export function resolveEffect(state: GameState, clauses: ClauseOutcome[], manual = false) {
  const link = state.chain!.links.filter(entry => entry.status === 'pending').at(-1)!.link;
  const node = step(state, `node:resolve-${link.id}`, { kind: 'resolve', chainId: link.chainId, linkId: link.id },
    { actor: link.actor, clauses });
  const pinned = { ...node, versions: { ...node.versions, definitions: [link.effect] } };
  return applyNode(state, manual ? manualRecord(pinned, [`supplement-${link.effect.konamiId}`]) : pinned, catalog);
}

export function manualRecord(node: ExecutableNode, evidenceIds: string[]): ExecutableNode {
  return { ...node, processing: { mode: 'manual', committedAt: node.id, playerChoice: '記録した処理を適用します。',
    evidenceNote: '公式補足を確認しました。', evidenceIds, remainingUnknowns: [] } };
}

export function pass(state: GameState) {
  const actor = state.chain?.links.at(-1)?.link.actor ?? (state.turnPlayer === 'self' ? 'opponent' : 'self');
  const window = state.window!;
  const node = step(state, `node:pass-${window.id}`, { kind: 'pass', window }, { actor });
  return valueOf(applyNode(state, { ...node, versions: { ...node.versions, definitions: [] } }, catalog));
}

export function finishChain(state: GameState) {
  const chainId = state.chain!.id;
  const node = step(state, `node:close-${chainId}`, { kind: 'closeChain', chainId,
    opens: { kind: 'afterChain', chainId, id: `window:after-${chainId}` } });
  return pass(valueOf(applyNode(state, { ...node, versions: { ...node.versions, definitions: [] } }, catalog)));
}

export function skip(key: string, phase: ClauseOutcome['phase'] = 'resolution'): ClauseOutcome {
  return { ...clause(key, phase), status: 'skipped', code: 'not-applicable', reason: '適用条件を満たしません。' };
}

export function failClause(key: string): ClauseOutcome {
  return { ...clause(key, 'resolution'), status: 'failed', code: 'unavailable', reason: '必要なカードがありません。' };
}

export function selectCard(key: string, phase: ClauseOutcome['phase'], choiceKey: string, card: LocatedCard): ClauseOutcome {
  return { ...clause(key, phase), choices: [{ kind: 'cards', choiceKey, cards: [card.instanceId] }] };
}

export function buildMaidenClauses(discard: LocatedCard, tribute: LocatedCard, target: LocatedCard,
  destination: LocatedCard['location'], slot = 0): ClauseOutcome[] {
  const material = { card: { instanceId: tribute.instanceId, location: tribute.location }, to: destination };
  return [clause('discard', 'procedure', move(discard, graveyard, 'discard', 'rule')),
    { ...selectCard('special-summon', 'procedure', 'tribute', tribute),
      operations: [summon(target, monster(target, slot), 'special', [material])] }];
}

export function openMedius(board: GameState) {
  const source = board.cards[0];
  const procedure = step(board, 'node:normal', { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:normal' } },
    { clauses: [clause('normal', 'procedure', summon(source, monster(source), 'normal'))] });
  const field = valueOf(applyNode(board, { ...procedure, versions: { ...procedure.versions, definitions: [] } }, catalog));
  return valueOf(applyNode(field, activateEffect(field, field.cards[0], reference(21419, 'on-summon', '3'), 'medius'), catalog));
}

export function activateSpellTrap(state: GameState, source: LocatedCard, effect: EffectReference,
  name: string, to: Extract<LocatedCard['location'], { zone: 'spellTrap' | 'fieldSpell' }>,
  actor: Player = 'self', target?: LocatedCard) {
  const isSet = source.location.zone === 'spellTrap';
  const hasOrigins = effect.konamiId === 21469 || effect.konamiId === 13631;
  const place = move(source, to, 'place', 'rule');
  const outcomes: ClauseOutcome[] = hasOrigins ? [
    { ...clause('activation-origin', 'activation'), choices: [{ kind: 'option', choiceKey: 'origin',
      optionKey: isSet ? 'set' : 'hand' }] },
    isSet ? skip('activate-from-hand', 'activation') : clause('activate-from-hand', 'activation', place),
    isSet ? clause('activate-from-set', 'activation', place) : skip('activate-from-set', 'activation'),
  ] : [clause('activate-card', 'activation', place)];
  if (getEffect(effect.konamiId, effect.effectKey, effect.revision).clauses.some(c => c.key === 'check-set-slot')) {
    outcomes.push(isSet ? clause('check-set-slot', 'activation') : skip('check-set-slot', 'activation'));
  }
  if (getEffect(effect.konamiId, effect.effectKey, effect.revision).clauses.some(c => c.key === 'check-set-turn')) {
    outcomes.push(isSet ? clause('check-set-turn', 'activation') : skip('check-set-turn', 'activation'));
  }
  outcomes.push(selectCard('check-face-up-activation', 'activation', 'check-face-up-activation-card', source));
  if (target) outcomes.push({ ...clause('target', 'activation'),
    choices: [{ kind: 'targets', choiceKey: 'monster', cards: [target.instanceId] }] });
  return activateEffect(state, source, effect, name, outcomes, actor);
}

function installRestriction(effect: EffectReference, id: string, player: Player, card: LocatedCard,
  slot: number, startsAt: NodeId, phase: 'resolution' | 'procedure') {
  const limit = getEffect(effect.konamiId, effect.effectKey).clauses.find(entry => entry.phase === phase)!;
  if (limit.capability !== 'supported' || limit.action.kind !== 'restrict') throw new Error('Expected field restriction');
  const source = { instanceId: card.instanceId, location: monster(card, slot) };
  return { ...clause(limit.key, phase, { kind: 'applyRestriction', restriction: {
    id, player, startsAt, source, definition: limit.action.restriction } }), effect };
}

export function installBeast(card: LocatedCard, slot: number, startsAt: NodeId, phase: 'resolution' | 'procedure') {
  return installRestriction(reference(21423, 'fusion-only-from-extra'), 'beast-limit', 'self',
    card, slot, startsAt, phase);
}

export function installFineMelt(card: LocatedCard, slot: number, startsAt: NodeId) {
  return installRestriction(reference(21420, 'target-protection'), 'fine-melt-protection', 'opponent',
    card, slot, startsAt, 'resolution');
}

export function placeBeast(board: GameState, beast: LocatedCard, slot: number) {
  const record = installBeast(beast, slot, context.nodeId, 'procedure');
  return valueOf(applyOperations(board, [summon(beast, monster(beast, slot), 'special'), ...record.operations],
    { ...context, catalog, phase: 'procedure', actor: 'self' }));
}
