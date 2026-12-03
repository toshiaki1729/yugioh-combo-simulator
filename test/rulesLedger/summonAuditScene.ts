import { createCardDb, type CardData } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import {
  applyNode, startOpening, type ClauseOutcome, type DeckVersion,
  type EffectDefinition, type ExecutableNode, type FieldPlacement, type GameState, type InstanceId, type Location, type Player,
  type Selector, type FieldSlot,
} from '../../src/core';
import { commitMoveDraft, startRouteSession, type DraftAnswer, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { clause, step } from '../core/helpers/historyNodes';
import { confirm, inspectAction } from '../moves/chainScene';
import { at, clause as effectClause, definition, select, withEffects } from '../moves/draftScene';

type Card = GameState['cards'][number];
type Operation = ClauseOutcome['operations'][number];
export type Summon = Extract<Operation, { kind: 'summon' }>;
type SummonSlot = Extract<FieldSlot, { zone: 'monster' | 'extraMonster' }>;
type PreparedCard = { name: string; location: Location; types: NonNullable<CardData['monsterTypes']>;
  owner?: Player; level?: number; rank?: number; linkArrows?: CardData['linkArrows'] };

export const main = (slot: number, player: Player = 'self') =>
  ({ zone: 'monster', slot, player }) as const;
export const extra = (slot: number) => ({ zone: 'extraMonster', slot }) as const;
export const hand = { zone: 'hand', player: 'self' } as const;
export const grave = { zone: 'graveyard', player: 'self' } as const;
export const extraDown = { zone: 'extra', player: 'self', face: 'down' } as const;
export const extraUp = { ...extraDown, face: 'up' } as const;
export const field = (name: string, slot: SummonSlot, controller: Player = 'self',
  face: 'up' | 'down' = 'up'): FieldPlacement =>
  ({ ...slot, controller, face, position: face === 'up' ? 'attack' : 'defense',
    occurrenceId: `occurrence:${name}` });
export const id = (name: string): InstanceId => `instance:${name}`;

export function prepare(...cards: PreparedCard[]) {
  const filler: CardData = { konamiId: 91000, name: '予備', kinds: ['monster'],
    monsterTypes: ['normal'], level: 4 };
  const data = [filler, ...cards.map(({ name, types, level, rank, linkArrows }, index): CardData =>
    ({ konamiId: filler.konamiId + index + 1, name, kinds: ['monster'], monsterTypes: types,
      level, rank, linkArrows }))];
  const db = createCardDb({ version: 1, generatedAt: 'audit', cards: data,
    specialSummonList: { checkedAt: '2026-12-01', count: 0 } });
  const catalog = assembleCatalog(data.map(row => row.konamiId), db, { cards: [], evidence: [] }).catalog;
  const deck: DeckVersion = { deckId: 'summon-audit', revision: '1', context: { format: 'OCG' },
    registration: 'full', mainTotal: 5,
    entries: { main: [{ konamiId: filler.konamiId, copies: 5 }], extra: [], side: [] } };
  const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'audit',
    hand: Array.from({ length: 5 }, () =>
      ({ card: { kind: 'card', konamiId: filler.konamiId }, use: 'available' })) }));
  const session = valueOf(startRouteSession(deck, opening, catalog, db.getCard));
  return withBoard(session, cards.map(({ name, location, owner = 'self' }, index): Card =>
    ({ instanceId: id(name), location, owner, identity: { kind: 'known', konamiId: data[index + 1].konamiId },
      knownTo: ('face' in location && location.face === 'down') || location.zone === 'hand'
        || location.zone === 'deck' ? [owner] : ['self', 'opponent'] })));
}

function withBoard(session: RouteSession, cards: Card[]): RouteSession {
  const inDeck = cards.filter(card => card.location.zone === 'deck').map(card => card.instanceId);
  const deck = { knownTop: [], knownBottom: [], unordered: inDeck };
  const self = { ...session.state.players.self, remainingDeckCount: inDeck.length,
    deckKnowledgeByViewer: { self: deck, opponent: deck } };
  return { ...session, state: { ...session.state, cards, players: { ...session.state.players, self } } };
}

export function locate(session: RouteSession, name: string) {
  const card = session.state.cards.find(row => row.instanceId === id(name));
  if (!card) throw new Error(`Missing prepared card ${name}`);
  return at(card);
}

export function summon(session: RouteSession, method: Summon['method'], slot: SummonSlot,
  names: string[] = [], name = 'target'): Summon {
  const to = field(`summoned-${name}`, slot);
  const card = locate(session, name);
  return { kind: 'summon', method, card, to, materials: names.map(material => ({
    card: locate(session, material),
    to: method === 'xyz' ? { zone: 'material', host: { instanceId: card.instanceId,
      occurrenceId: to.occurrenceId } } : grave,
  })) };
}

function applyPass(session: RouteSession, window: NonNullable<GameState['window']>, actor: Player) {
  const { state, catalog } = session;
  const pass = step(state, `node:pass-${window.id}`, { kind: 'pass', window }, { actor });
  return valueOf(applyNode(state, { ...pass, versions: { ...pass.versions, definitions: [] } }, catalog));
}

function applyProcedure(session: RouteSession, key: string, operations: Operation[],
  manualSource?: ReturnType<typeof at>) {
  const { state, catalog } = session;
  const open = state.window ? applyPass(session, state.window, 'opponent') : state;
  const suffix = `audit-${open.history?.length ?? 0}`;
  const id = `node:${suffix}` as const;
  const node = step(open, id, { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: `window:${suffix}` },
    ...(manualSource && { description: { kind: 'playerDescribed', domain: 'procedure', source: manualSource } }) },
  { clauses: [clause(key, 'procedure', ...operations)] });
  if (manualSource) {
    const processing: ExecutableNode['processing'] = { mode: 'manual', committedAt: id,
      ...manualNotes, evidenceIds: [], remainingUnknowns: [] };
    node.processing = processing;
  }
  return applyNode(open, { ...node, versions: { ...node.versions, definitions: [] } }, catalog);
}

export function directBareSummon(session: RouteSession, operation: Summon) {
  return applyProcedure(session, `${operation.method}-summon`, [operation]);
}

export function directManualProcedure(session: RouteSession, ...operations: Operation[]) {
  return applyProcedure(session, 'manual', operations, getManualSource(session));
}

export function bareDraft(session: RouteSession, operation: Summon) {
  if (operation.method !== 'synchro' && operation.method !== 'xyz' && operation.method !== 'link') {
    throw new Error('Expected a bare Extra Deck procedure');
  }
  const answers: DraftAnswer[] = [select(operation.card.instanceId),
    select(...operation.materials.map(row => row.card.instanceId)),
    select(slotId(operation.to)), ...(operation.method === 'link' ? [] : [select(operation.to.position)])];
  return commitMoveDraft(session, { request: { kind: 'procedure', procedure: operation.method }, answers });
}

function slotId(slot: FieldSlot) {
  return [slot.zone, 'player' in slot && slot.player, 'slot' in slot && slot.slot].join('/');
}

const manualNotes = { playerChoice: '操作を記録します。', evidenceNote: '監査用の準備盤面です。' };

function getManualSource(session: RouteSession) {
  const source = session.state.cards.find(card => card.owner === 'self'
    && !['side', 'deck', 'material'].includes(card.location.zone));
  if (!source) throw new Error('Missing prepared card for the manual procedure');
  return at(source);
}

export function manualDraft(session: RouteSession, ...answers: DraftAnswer[]) {
  const source = getManualSource(session);
  return commitMoveDraft(session, { request: { kind: 'manualProcedure', source: source.instanceId }, answers: [
    ...answers, select('finish'), { kind: 'notes', notes: manualNotes },
  ] });
}

export function runDefinedSummon(session: RouteSession, operation: Summon) {
  return inspectAction(session, { kind: 'resolution' }, question => {
    if (question.kind === 'slot') return select(slotId(operation.to));
    if (question.kind === 'position') return select(operation.to.position);
    if (question.kind === 'operand') return select(operation.card.instanceId);
    if (question.kind === 'cards') return select(...operation.materials.map(row => row.card.instanceId));
    if (question.kind === 'face') return select('up');
    if (question.kind === 'destination') return select('graveyard');
  });
}

export function openSummonEffect(session: RouteSession, method: Summon['method'], selector: Selector,
  materials?: { selector: Selector; count: number; to: Location['zone']; face?: 'up' | 'down' }) {
  const source = session.state.cards.find(card => card.instanceId === id('source'));
  if (source?.identity.kind !== 'known') throw new Error('Missing prepared effect source');
  const choices = materials ? [{ kind: 'cards' as const, key: 'materials',
    selector: materials.selector, minimum: materials.count, maximum: materials.count }] : [];
  const effect: EffectDefinition = definition([
    effectClause('bring', { kind: 'summon', method, selector,
      ...(materials && { materials: { choiceKey: 'materials', to: materials.to, face: materials.face } }) },
    { phase: 'resolution', choices }),
  ], { konamiId: source.identity.konamiId });
  const route = withEffects(session, effect);
  const action = inspectAction(route, { kind: 'activation', source: source.instanceId });
  return confirm(route, action.draft);
}

export function directResolution(session: RouteSession, operation: Summon) {
  const { state, catalog } = session;
  const link = state.chain?.links.at(-1)?.link;
  if (!link || !state.window) throw new Error('Expected a pending link');
  const passed = applyPass(session, state.window, link.actor);
  const outcome = clause('bring', 'resolution', operation);
  const choices = operation.materials.length ? [{ kind: 'cards' as const, choiceKey: 'materials',
    cards: operation.materials.map(row => row.card.instanceId) }] : [];
  const node = step(passed, 'node:audit-resolution',
    { kind: 'resolve', chainId: link.chainId, linkId: link.id },
    { clauses: [{ ...outcome, choices }] });
  return applyNode(passed, { ...node, versions: { ...node.versions, definitions: [link.effect] } }, catalog);
}
