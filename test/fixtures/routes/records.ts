import type {
  Branch, CardAttributes, CardInstance, ClauseOutcome, DeckVersion, EffectReference,
  Evidence, ExecutableNode, FieldPlacement, HistoryNode, InstanceId, Landing, LifecyclePoint,
  LocatedCard, Location, NodeId, OccurrenceId, Opening, Player,
  RouteArchive, UsageSubject, UsageTransition, LinkId,
} from '../../../src/core';
import { context, unconfirmed } from './evidence';
import { routeMessages } from '../../../src/core';

export function createNamedCard(instanceId: InstanceId, konamiId: number, owner: Player = 'self'): CardInstance {
  return { instanceId, owner, identity: { kind: 'known', konamiId } };
}

function createAnonymousCard(instanceId: InstanceId, attributes: CardAttributes = {}): CardInstance {
  return { instanceId, owner: 'self', identity: { kind: 'anonymous', attributes } };
}

export function createSetup(
  deckId: string, starter: CardInstance, main: CardInstance[], extra: CardInstance[],
  entries: Extract<DeckVersion, { registration: 'partial' }>['entries'],
): { deck: DeckVersion; opening: Opening } {
  const deck = {
    deckId, revision: '1', context, registration: 'partial', mainTotal: 40, entries,
  } as const;
  const remaining = Array.from({ length: deck.mainTotal - 5 - main.length }, (_, index) =>
    createAnonymousCard(`instance:${deckId}-deck-${index + 1}`));
  const opening: Opening = {
    id: `${deckId}-opening`, deck: { deckId, revision: deck.revision }, method: 'specified',
    registeredDeck: { registration: deck.registration, entries: deck.entries },
    hand: [
      { card: starter, use: 'available' },
      { card: createAnonymousCard(`instance:${deckId}-cost`, { kinds: ['spell', 'trap'] }), use: 'available' },
      ...[1, 2, 3].map(index => ({
        card: createAnonymousCard(`instance:${deckId}-reserved-${index}`), use: 'reserved' as const,
      })),
    ],
    remaining: { main: [...main, ...remaining], extra, side: [] },
  };
  return { deck, opening };
}

export function createMonsterPlacement(occurrenceId: OccurrenceId, slot: number): FieldPlacement {
  return {
    zone: 'monster', slot, occurrenceId, controller: 'self', player: 'self',
    face: 'up', position: 'attack',
  };
}

export function locateCard(instanceId: InstanceId, location: Location): LocatedCard {
  return { instanceId, location };
}

export function recordAppliedClause(
  clauseKey: string, phase: ClauseOutcome['phase'], operations: ClauseOutcome['operations'],
  choices: ClauseOutcome['choices'] = [],
): ClauseOutcome {
  return { clauseKey, phase, status: 'applied', operations, choices };
}

export function recordUse(
  subject: UsageSubject, effect: EffectReference, linkId: LinkId,
): UsageTransition[] {
  return (['reserve', 'consume'] as const).map(transition => ({
    kind: 'usage', transition, subject, effect, commitment: { linkId },
  }));
}

interface Step {
  id: NodeId;
  parentId: NodeId | null;
  lifecycle: LifecyclePoint;
  summary: string;
  evidenceIds: readonly string[];
  definitions?: readonly EffectReference[];
  actor?: Player;
  clauses?: readonly ClauseOutcome[];
  usageTransitions?: readonly UsageTransition[];
  premises?: ExecutableNode['premises'];
  memo?: ExecutableNode['memo'];
  processing?: ExecutableNode['processing'];
  landing?: Landing;
}

export function recordNode(step: Step): HistoryNode {
  const processing = step.processing ?? { mode: 'automatic' };
  const versions = { evaluator: 'excerpt-1', rules: 'excerpt-1', definitions: step.definitions ?? [] };
  const isManual = processing.mode === 'manual';
  const labels: string[] = [];
  if (isManual) labels.push('手動処理');
  if (step.landing?.manualNodeIds.length) labels.push('手動処理を含む');
  return {
    executable: {
      id: step.id, parentId: step.parentId, actor: step.actor ?? 'self', phase: 'main1',
      lifecycle: step.lifecycle, processing, premises: step.premises ?? [], memo: step.memo ?? [],
      versions,
      clauses: step.clauses ?? [], usageTransitions: step.usageTransitions ?? [],
    },
    historical: {
      nodeId: step.id, versions, summary: step.summary, labels,
      judgment: {
        scope: 'move', origin: isManual ? 'manual' : 'recorded', status: '自動判定未対応',
        finding: {
          code: 'move-not-evaluated', reason: routeMessages['move-not-evaluated'](step.id),
          path: ['nodes', step.id], nodeId: step.id,
        },
        evidenceIds: [...step.evidenceIds],
      },
      ...(step.landing && { landing: step.landing }),
    },
  };
}

export function projectCard(
  card: CardInstance, location: Exclude<Location, { zone: 'hand' }>, displayName: string,
) {
  return { ...card, location, displayName };
}

export function createLanding(
  opening: Opening, cards: Landing['cards'], usages: Landing['usages'], manualNodeIds: NodeId[] = [],
): Landing {
  const otherHand = opening.hand.filter(entry => entry.card.identity.kind === 'anonymous');
  return {
    cards: [
      ...otherHand.map(({ card, use }) => ({
        ...card, location: { zone: 'hand', player: card.owner } as const, use, displayName: 'カード名不明',
      })),
      ...cards,
    ],
    usages, manualNodeIds, declarations: [], restrictions: [],
    unresolved: [unconfirmed], interruptionDetails: [],
  };
}

export function assembleArchive(
  deck: DeckVersion, opening: Opening, nodes: readonly HistoryNode[],
  branches: readonly [Branch, ...Branch[]], evidence: readonly Evidence[],
): RouteArchive {
  const baseline = branches[0];
  return {
    index: {
      saveFormatVersion: '1', context, decks: [opening.deck], openingIds: [opening.id],
      nodeIds: nodes.map(node => node.executable.id),
      branches: branches.map(({ id, revision }) => ({ id, revision })),
      baseline: { id: baseline.id, revision: baseline.revision, tip: baseline.tip },
    },
    decks: [deck], openings: [opening], nodes, branches, evidence,
  };
}
