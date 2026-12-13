import type { Catalog, ChoiceDefinition, ClauseAction, EffectDefinition, Selector }
  from '../catalog/definitions';
import type { InstanceId } from '../identifiers';
import { checkSelector } from '../judgment/checkSelector';
import type { SelectorIntersection } from '../judgment/intersectSelectors';
import type { ProcessMaterials } from './activationOperationFacts';
import { isAdditionProhibited } from '../operations/handAddition';
import { checkRestrictionsForCopy, getActiveRestrictions,
  matchesMoveRestriction } from '../operations/restrictions';
import { getDeckTopMove } from '../operations/takeDeckTop';
import { checkRelocationDestination } from '../operations/relocationDestination';
import { checkReservedInstance } from '../operations/moveRules';
import { readKnownOrder } from '../state/retainDeckOrder';
import { failUnknownFact, unnamedCardsDiagnostic }
  from '../operations/operationMessages';
import type { GameState } from '../state/gameState';
import { compareRecordedReferences, resolveRecordedReference } from '../state/recordedCards';
import { matchInstances } from '../state/instanceAssignments';
import { countRecordedMatches } from '../state/recordedSelectorCount';
import type { LocatedCard } from '../state/cards';
import { MAIN_MONSTER_ZONE_COUNT } from '../state/locations';
import { checkProcessPermissions, checkProcessProhibition } from './activationProcessRestrictions';
import { checkProcessGroup } from './activationProcessGroup';
import type { ResponseSearch } from './responseSearch';
import type { ActivationChoices, ChainLink } from './chain';
import type { ClauseOutcome } from './history';
import { combine, type Verdict } from './evaluateConditions';

/** 定義の処理が読む盤面と発動時に宣言した情報。 */
export interface ProcessContext {
  effect: EffectDefinition;
  activationClauses?: readonly ClauseOutcome[];
  resolutionBinding?: {
    activation: readonly ActivationChoices[];
    dependencies: ReadonlyMap<string, ClauseOutcome['operations']>;
  };
  readResolutionOption?(
    choice: Extract<ChoiceDefinition, { kind: 'option' }>,
  ): string | undefined;
  search?: ResponseSearch;
  state: GameState;
  catalog: Catalog;
  link: ChainLink;
  evaluator: string;
  triggerSource: LocatedCard | null;
  declaredName?: number;
}

type CardAction = Extract<ClauseAction, { selector: Selector }>;
type DeckTopAction = Extract<ClauseAction, { kind: 'draw' | 'banishTop' }>;

/** 処理の種類と、処理と選択の両方で指定した条件・必要枚数。 */
export interface CardProcess {
  kind: 'cards';
  clauseKey: string;
  choiceId?: string;
  resolutionChoice?: Selector;
  maximum?: number;
  bound?: readonly InstanceId[];
  materials?: ProcessMaterials;
  action: CardAction;
  selection: SelectorIntersection | null;
  minimum: number;
}

/** 参照した節を、その動作と発動時に照合する条件に分ける。 */
export type ResolvedProcess = CardProcess
  | { kind: 'deckTop'; clauseKey: string; action: DeckTopAction };

type MatchOptions = Pick<Parameters<typeof countRecordedMatches>[4], 'qualifies' | 'observeMatch'
  | 'observeCandidate' | 'includedSlots' | 'includedOriginals' | 'excluded'>;

/** 発動の取り決めで使う成否を表す。 */
export function verdictFor(isSatisfied: boolean): Verdict {
  return { kind: isSatisfied ? 'satisfied' : 'disproved' };
}

/** 指定枚数が記録した領域にあるか、未確定の結果を含めて照合する。 */
export function checkProcessCount(context: ProcessContext, selector: Selector, minimum: number,
  options: MatchOptions = {}): Verdict {
  const { state, catalog, link, evaluator, triggerSource, declaredName } = context;
  const result = countRecordedMatches(state, catalog, selector, minimum, {
    actor: link.actor, source: link.source, evaluator, triggerSource, declaredName, ...options,
  });
  if (result.kind === 'unknown') return { kind: 'undecidable', cause: 'fact',
    finding: result.diagnostic };
  return verdictFor(result.kind === 'enough');
}

/** この手順で使えるメインモンスターゾーンの数を数える。 */
export function countFreeMonsterZones({ state, link }: ProcessContext, side: 'actor' | 'other') {
  return MAIN_MONSTER_ZONE_COUNT - state.cards.filter(({ location }) =>
    location.zone === 'monster' && (location.player === link.actor) === (side === 'actor')).length;
}

type Card = GameState['cards'][number];

function checkProcessSelection(context: ProcessContext, selector: Selector, card: Card) {
  const { state, catalog, link, evaluator, triggerSource, declaredName } = context;
  return checkSelector(state, selector, card, catalog, link.actor, link.source,
    declaredName, triggerSource, undefined, evaluator);
}

function qualifyCard(context: ProcessContext, process: CardProcess, card: Card,
  original: InstanceId) {
  if (process.action.kind === 'move' && process.action.cause === 'summonMaterial') {
    const reserved = checkReservedInstance(context.state, original, [], 'reserved-summon-material',
      { actor: context.link.actor, card });
    if (reserved) return reserved;
  }
  const { selector, additionalRelation } = process.selection!;
  const relation = additionalRelation && checkProcessSelection(context,
    { zones: selector.zones, side: selector.side, relation: additionalRelation }, card);
  if (relation && relation.status !== '情報不足') return relation;
  const restriction = checkProcessPermissions(context, process.action, card, original);
  if (restriction?.status === '条件を満たさない') return restriction;
  return relation || restriction;
}

function checkBoundProcess(context: ProcessContext, selector: Selector,
  bound: readonly InstanceId[], minimum: number, options: MatchOptions): Verdict {
  if (new Set(bound).size < minimum) return verdictFor(false);
  const references = bound.map(id => ({
    id, reference: resolveRecordedReference(context.state, id),
  }));
  if (references.every(({ reference }) => reference.slots.length)
    && !matchInstances(references.map(({ reference }) =>
      reference.slots.map(slot => context.state.cards[slot].instanceId)))) return verdictFor(false);
  const results = references.map(({ id, reference }) => {
    const isOriginal = reference.kind === 'original';
    const useOriginals = isOriginal || (!reference.slots.length && reference.originals?.length);
    const verdict = checkProcessCount(context, selector, 1, {
      ...options,
      includedOriginals: useOriginals ? new Set(reference.originals) : undefined,
      includedSlots: useOriginals ? undefined : new Set(reference.slots),
    });
    if (verdict.kind === 'disproved' && (reference.kind !== 'unknown'
      || reference.slots.length || useOriginals)) return verdict;
    if (reference.kind === 'unknown') return { kind: 'undecidable', cause: 'fact',
      finding: unnamedCardsDiagnostic(context.state, [id]) } as const;
    return verdict;
  });
  return combine('all', results);
}

type Candidate = Pick<Card, 'instanceId' | 'location'>;

/** 記録した所在で選べる枠と元個体、割り当ての上限を同じ照合から得る。 */
export function readProcessDomain(context: ProcessContext, process: CardProcess,
  bound = process.bound) {
  const slots = new Set<InstanceId>(), originals = new Set<InstanceId>();
  const candidates = new Map<string, Candidate>();
  const { selection, minimum } = process;
  const count = bound?.length ?? minimum;
  let availability = verdictFor(count === 0);
  if (count && selection) {
    const options: MatchOptions = {
      qualifies: (card, original) => qualifyCard(context, process, card, original),
      observeCandidate(card, original, certain) {
        if (certain) addCandidate(original, card.location);
      },
      observeMatch(slot, ids) {
        slots.add(slot);
        ids.forEach(id => originals.add(id));
        addCandidate(slot, context.state.cards.find(row => row.instanceId === slot)!.location);
      },
    };
    availability = bound ? checkBoundProcess(context, selection.selector, bound, minimum, options)
      : checkProcessCount(context, selection.selector, minimum, options);
  }
  if (count && selection) {
    availability = combine('all', [checkProcessProhibition(context, process), availability]);
  }
  return { availability, slots: [...slots], originals: [...originals],
    candidates: [...candidates.values()] };

  function addCandidate(instanceId: InstanceId, location: Card['location']) {
    const key = JSON.stringify([instanceId, location]);
    candidates.set(key, { instanceId, location });
  }
}

/** 条件に合う個体がいない場合も、禁止されていなければ許可は残る。 */
export function checkUnrestrictedProcess(context: ProcessContext, process: CardProcess): Verdict {
  return checkProcessProhibition(context, process);
}

/** 順序の決まらないデッキの先頭について、どの候補でも移動できるか調べる。 */
export function checkDeckTopProcess(context: ProcessContext, action: DeckTopAction): Verdict {
  const { state, link, catalog, evaluator } = context;
  const other = link.actor === 'self' ? 'opponent' : 'self';
  const player = action.kind === 'draw' && action.recipient === 'other' ? other : link.actor;
  if (isAdditionProhibited(state, link.actor, action)) return verdictFor(false);
  const remaining = state.players[player].remainingDeckCount;
  if (remaining === null) return { kind: 'undecidable', cause: 'fact', finding: failUnknownFact(
    link.source.instanceId, 'remainingDeckCount', ['remainingDeckCount']).diagnostic };
  if (remaining < action.count) return verdictFor(false);
  const order = readKnownOrder(state, player, 'actual');
  const top = order.knownTop.slice(0, action.count);
  const middleCount = Math.min(action.count - top.length, order.unordered.length);
  const bottom = order.knownBottom.slice(0, action.count - top.length - middleCount);
  const rules = getActiveRestrictions(state, evaluator).filter(rule =>
    matchesMoveRestriction(rule, link.actor, action.kind === 'draw' ? player : undefined));
  const selector: Selector = { side: player === link.actor ? 'actor' : 'other', zones: ['deck'] };
  const fixed = evaluate([...top, ...bottom], top.length + bottom.length);
  const possible = evaluate(order.unordered, middleCount);
  if (fixed.kind === 'disproved' || possible.kind === 'disproved') return verdictFor(false);
  if (!middleCount) return fixed;
  const safe = evaluate(order.unordered, order.unordered.length);
  if (safe.kind !== 'disproved') return combine('all', [fixed, safe]);
  return { kind: 'undecidable', cause: 'fact',
    finding: unnamedCardsDiagnostic(state, order.unordered) };

  function evaluate(ids: readonly InstanceId[], minimum: number) {
    const slots = new Set(state.cards.flatMap((card, index) =>
      ids.includes(card.instanceId) ? [index] : []));
    return checkProcessCount(context, selector, minimum, { includedSlots: slots,
      qualifies(card, original) {
        const blocked = checkRestrictionsForCopy(state, catalog, card, rules, undefined, undefined,
          undefined, evaluator, original);
        const { to, reason } = getDeckTopMove({ kind: action.kind, player }, card);
        const moved = checkRelocationDestination(state, card, to, reason, catalog,
          { cause: 'effect', evaluator, isDeckTop: true });
        return blocked ?? (moved.ok ? undefined : moved);
      },
    });
  }
}

/** 参照した節の選択を照合し、発動時に必要な処理を盤面のコピーで確認する。 */
export function checkProcess(context: ProcessContext, process: ResolvedProcess,
  bound?: readonly InstanceId[]): Verdict {
  if (process.kind === 'cards') {
    if (!bound || !process.bound) return checkProcessGroup(context,
      [{ ...process, bound: bound ?? process.bound }], 'simultaneous');
    const { state } = context;
    const selected = process.bound;
    const checks = bound.map(id => {
      const matches = selected.map(other => compareRecordedReferences(state, id, other));
      if (matches.includes('same')) return verdictFor(true);
      if (!matches.includes('possible')) return verdictFor(false);
      return { kind: 'undecidable', cause: 'fact',
        finding: unnamedCardsDiagnostic(state, [id]) } as const;
    });
    return combine('all', [...checks, checkProcessGroup(context, [process], 'simultaneous')]);
  }
  return checkProcessGroup(context, [process], 'simultaneous');
}
