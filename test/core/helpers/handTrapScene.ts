import { applyNode, decodeCatalog, getExpectedUsageTransitions, queryResponseEligibility,
  type CardAttributes, type Catalog, type ClauseAction, type ClauseOutcome, type EffectClause,
  type EffectDefinition, type EffectReference, type ExecutableNode, type GameState, type LocatedCard } from '../../../src/core';
import { catalog as authored } from './artmageScene';
import { valueOf } from './branchRoute';
import { activation, clause, effect, summonStarter } from './historyNodes';
import { context, move, graveyard } from './reducerBoards';

const traps = [12950, 13631, 11708].map((id, i) => {
  const original = authored.cards.find(card => card.konamiId === id)!;
  const konamiId = 99001 + i;
  return { ...original, konamiId, effects: original.effects.map(row => ({ ...row, konamiId })), previousEffects: [] };
});
const copy = { ...traps[0].effects[0], konamiId: 99004, effectKey: 'another-response',
  clauses: traps[0].effects[0].clauses.map(row => ({ ...row, key: 'other-' + row.key,
    ...(row.requiresApplied && { requiresApplied: 'other-' + row.requiresApplied }) })) };
traps.push({ ...traps[0], konamiId: copy.konamiId, effects: [copy] });
export const [ash, impermanence, ogre, fourth] = traps.map(row => row.effects[0]);
export const fromDeck = { side: 'actor', zones: ['deck'] } as const;
export const send = { kind: 'move', selector: fromDeck, to: 'graveyard', reason: 'send', cause: 'effect' } as const;
export const pick = { kind: 'option', key: 'mode', optionKeys: ['left', 'right'] } as const;

export function section(key: string, action: ClauseAction,
  fields: Partial<Pick<EffectClause, 'choices' | 'phase' | 'whenOption' | 'requiresApplied' | 'subjectChoice'>> = {}): EffectClause {
  return { key, action, phase: 'resolution', capability: 'supported', choices: [], isMandatory: true,
    evidenceId: 'example', ...fields };
}

export function scene(clauses: EffectClause[] = [], domain: EffectReference['domain'] = 'monster',
  attributes: CardAttributes = { kinds: ['monster'], monsterTypes: ['effect'] }) {
  const board = summonStarter().state;
  const definition: EffectDefinition = { ...effect, domain, clauses, conditions: [], usage: [], evidenceIds: [],
    timing: { phases: ['main1'], opportunity: 'response' },
    activationContract: { obligation: 'optional', requirement: { kind: 'none' },
      evidenceIds: ['example'] } };
  const owner = { ...context.catalog.cards.find(row => row.konamiId === effect.konamiId)!, attributes,
    effects: [definition] };
  const catalog = valueOf(decodeCatalog({ cards: [owner, ...traps], evidence: authored.evidence }));
  function activate(entries: ClauseOutcome[] = [], state = board, source: LocatedCard = state.cards[0]) {
    const node = activation(state, 'original', source);
    const pin = { ...effect, domain };
    return valueOf(applyNode(state, { ...node, clauses: entries, versions: { ...node.versions, definitions: [pin] },
      lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: pin } } }, catalog));
  }
  return { board, catalog, definition, activate };
}

export function query(state: GameState, definition: EffectDefinition, catalog: Catalog, source?: LocatedCard) {
  return queryResponseEligibility(state, state.window!, definition, catalog, { player: 'opponent', source });
}

export function respond(state: GameState, definition: EffectDefinition, catalog: Catalog,
  target?: LocatedCard) {
  const source = { instanceId: 'instance:reply', owner: 'opponent', location: { zone: 'hand', player: 'opponent' },
    identity: { kind: 'known', konamiId: definition.konamiId } } as const;
  const { konamiId, domain, revision, effectKey, printedLabel } = definition;
  const pin = { konamiId, domain, revision, effectKey, printedLabel };
  const node = activation(state, 'response', source, 'opponent', state.chain?.id ?? 'chain:response');
  const link = { ...node.lifecycle.link, effect: pin };
  const versioned: ExecutableNode = { ...node, lifecycle: { ...node.lifecycle, link },
    versions: { ...node.versions, definitions: [pin] },
    premises: [{ kind: 'introduce', cards: [source], evidenceIds: [], assumptions: [] }] };
  versioned.usageTransitions = definition.usage.flatMap(policy =>
    getExpectedUsageTransitions(state, versioned, definition, policy, true, source, link)!);
  if (target && domain === 'spellTrap') {
    const to = { zone: 'spellTrap', player: 'opponent', controller: 'opponent', slot: 0,
      face: 'up', position: 'spellTrap', occurrenceId: 'occurrence:response' } as const;
    versioned.clauses = [{ ...clause('activation-origin', 'activation'),
      choices: [{ kind: 'option', choiceKey: 'origin', optionKey: 'hand' }] },
      clause('activate-from-hand', 'activation', move(source, to, 'place', 'rule')),
      { ...clause('activate-from-set', 'activation'), status: 'skipped', code: 'other-option', reason: '手札から発動します。' },
      { ...clause('check-face-up-activation', 'activation'), choices: [{ kind: 'cards',
        choiceKey: 'check-face-up-activation-card', cards: [source.instanceId] }] },
      { ...clause('target', 'activation'), choices: [{ kind: 'targets', choiceKey: 'monster', cards: [target.instanceId] }] }];
  } else {
    const [cost, selection] = definition.clauses;
    if (cost.capability !== 'supported' || cost.action.kind !== 'move') throw Error('expected a move cost');
    const clauses = [clause(cost.key, 'activation', move(source, { ...graveyard, player: 'opponent' }, cost.action.reason, 'cost'))];
    if (target) {
      clauses.push({ ...clause(selection.key, 'activation'),
        choices: [{ kind: 'targets', choiceKey: selection.choices[0].key, cards: [target.instanceId] }] });
    }
    versioned.clauses = clauses;
  }
  return applyNode(state, versioned, catalog);
}
