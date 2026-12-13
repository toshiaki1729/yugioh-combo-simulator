import type { Selector } from '../catalog/definitions';
import { checkRestrictionSelectors } from '../operations/restrictions';
import { failOperation, failUnknownFact } from '../operations/operationMessages';
import { matchesRecord } from '../decoding/recordEquality';
import { checkSelectorIdentity } from '../judgment/checkSelector';
import { intersectSelectors } from '../judgment/intersectSelectors';
import type { ProcessContext } from './activationProcessFacts';
import { combine, type Verdict } from './evaluateConditions';

const satisfied = { kind: 'satisfied' } as const;
const disproved = { kind: 'disproved' } as const;
const cardKinds = ['monster', 'spell', 'trap'] as const;

/** 選択範囲に当てはめる禁止条件と、その例外。 */
export interface ScopeRestriction {
  forbidden: Selector;
  applies: Verdict;
  exceptions: readonly { selector: Selector; applies: Verdict }[];
}

function* regions(scope: Selector, predicates: readonly Selector[]): Generator<Selector> {
  const mentioned = [...new Set(predicates.flatMap(selector =>
    [...selector.konamiIds ?? [], ...selector.excludedKonamiIds ?? []]))]
    .filter(id => !scope.excludedKonamiIds?.includes(id));
  const ids = scope.konamiIds ?? mentioned;
  const identities = ids.map(id => ({ konamiIds: [id] as readonly number[] }));
  const remainder = [...new Set([...scope.excludedKonamiIds ?? [], ...mentioned])];
  const identityScopes: Pick<Selector, 'konamiIds' | 'excludedKonamiIds'>[] = [...identities];
  if (!scope.konamiIds) identityScopes.push({ excludedKonamiIds: remainder });
  const sides = scope.side === 'either' ? ['actor', 'other'] as const : [scope.side];
  const separatesKinds = predicates.some(selector => selector.attributes?.kinds?.length);
  const kinds = separatesKinds ? scope.attributes?.kinds ?? cardKinds : [undefined];
  const separatesFaces = predicates.some(selector => selector.face !== undefined);
  for (const zone of scope.zones) {
    const hasFace = !['deck', 'hand', 'graveyard', 'material', 'side'].includes(zone);
    const faces = separatesFaces && hasFace && !scope.face ? ['up', 'down'] as const : [scope.face];
    yield* zoneRegions(zone, faces);
  }

  function* zoneRegions(zone: Selector['zones'][number], faces: readonly Selector['face'][]) {
    for (const identity of identityScopes) {
      for (const kind of kinds) {
        for (const side of sides) {
          yield* faces.map(face => intersectSelectors(scope, {
            ...identity, zones: [zone], side, face,
            attributes: kind ? { kinds: [kind] } : undefined,
          })?.selector).filter((region): region is Selector => !!region);
        }
      }
    }
  }
}

function covers(scope: Selector, predicate: Selector) {
  const overlap = intersectSelectors(scope, predicate);
  return !!overlap && matchesRecord(overlap.selector, scope);
}

function specialize(scope: Selector, predicate: Selector, context: ProcessContext) {
  const ids = scope.konamiIds;
  const readsOpenIdentity = scope.face === 'up'
    || scope.zones.every(zone => ['hand', 'deck', 'graveyard'].includes(zone));
  if (ids?.length !== 1 || !readsOpenIdentity) return { selector: predicate, applies: satisfied };
  const { attributes, maxLevel, ...rest } = predicate;
  const checks = checkSelectorIdentity({ ...rest, attributes, maxLevel, forEffectNegation: false },
    { kind: 'known', konamiId: ids[0] }, context.state, context.catalog, true);
  if (checks.some(([, match]) => match === false)) return;
  const missing = checks.find(([, match]) => match === undefined);
  if (!missing) return { selector: rest, applies: satisfied };
  const finding = failUnknownFact(String(ids[0]), missing[0], [missing[0]]).diagnostic;
  return { selector: rest, applies: { kind: 'undecidable', cause: 'fact', finding } as const };
}

// 禁止範囲の境界で領域を分けると、各部分ではすべてのセレクターの成否が決まる。
function permitRegion(scope: Selector, rules: readonly ScopeRestriction[],
  context: ProcessContext, excluded: readonly Selector[] = []): Verdict {
  if (excluded.some(predicate => covers(scope, predicate))) return disproved;
  const predicates = rules.flatMap(rule => [rule.forbidden,
    ...rule.exceptions.map(exception => exception.selector)]);
  const partial = predicates.find(predicate => {
    const inside = intersectSelectors(scope, predicate)?.selector;
    return inside && !covers(scope, predicate) && !excluded.some(row => covers(inside, row));
  });
  if (partial) {
    const inside = intersectSelectors(scope, partial)!.selector;
    const outside = permitRegion(scope, rules, context, [...excluded, partial]);
    if (outside.kind === 'satisfied') return outside;
    return combine('any', [outside, permitRegion(inside, rules, context, excluded)]);
  }
  const subject = context.link.source.instanceId;
  let unknown: Verdict | undefined;
  for (const rule of rules) {
    const failure = checkRestrictionSelectors({ selector: rule.forbidden, applies: rule.applies },
      rule.exceptions, ({ selector, applies }) => {
        if (!covers(scope, selector) || applies.kind === 'disproved') {
          return failOperation('selector-mismatch', subject);
        }
        if (applies.kind === 'undecidable' && applies.cause === 'fact') {
          return { ok: false, status: '情報不足', diagnostic: applies.finding };
        }
      }, () => failOperation('restriction-violated', subject));
    if (failure?.status === '条件を満たさない') return disproved;
    if (failure) unknown ??= { kind: 'undecidable', cause: 'fact', finding: failure.diagnostic };
  }
  return unknown ?? satisfied;
}

/** 実在する候補の枚数に関わらず、禁止と例外を合わせても許される範囲が残るか調べる。 */
export function checkRestrictionCoverage(context: ProcessContext, scope: Selector,
  rules: readonly ScopeRestriction[]): Verdict {
  if (!rules.length) return satisfied;
  const predicates = rules.flatMap(rule => [rule.forbidden,
    ...rule.exceptions.map(exception => exception.selector)]);
  const answers: Verdict[] = [];
  for (const region of regions(scope, predicates)) {
    const admitted = specialize(region, region, context);
    if (!admitted) continue;
    const specialized = rules.flatMap(rule => {
      const forbidden = specialize(region, rule.forbidden, context);
      if (!forbidden) return [];
      const exceptions = rule.exceptions.flatMap(exception => {
        const selector = specialize(region, exception.selector, context);
        return selector ? [{ selector: selector.selector,
          applies: combine('all', [selector.applies, exception.applies]) }] : [];
      });
      return [{ forbidden: forbidden.selector, exceptions,
        applies: combine('all', [forbidden.applies, rule.applies]) }];
    });
    const verdict = combine('all', [admitted.applies, permitRegion(region, specialized, context)]);
    if (verdict.kind === 'satisfied') return verdict;
    answers.push(verdict);
  }
  return answers.length ? combine('any', answers) : satisfied;
}
