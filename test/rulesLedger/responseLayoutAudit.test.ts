import { expect, it } from 'vitest';
import { applyNode, queryResponseEligibility, type GameState, type InstanceId } from '../../src/core';
import { changeLayouts, getLayouts } from '../../src/core/state/identityLayouts';
import { projectCandidates } from '../../src/core/state/layoutBounds';
import { activation } from '../core/helpers/historyNodes';
import { definition, reference, withEffects } from '../moves/draftScene';
import { scene } from '../moves/scene';

function permutations<T>(values: readonly T[]): T[][] {
  if (!values.length) return [[]];
  return values.flatMap((value, index) => permutations(values.filter((_, i) => i !== index))
    .map(tail => [value, ...tail]));
}

it('[V85.Layout.Oracle] distinguishes universal hand eligibility from mixed histories with identical slot candidates', () => {
  const effect = definition([], { timing: { phases: ['main1'], opportunity: 'response' },
    conditions: [{ kind: 'any', conditions: [90006, 90008].map(konamiId => ({
      kind: 'present', minimum: 1, selector: { side: 'actor', zones: ['hand'], konamiIds: [konamiId] },
    })) }] });
  const initial = withEffects(scene([90006, 90008, 90001, 90002, 90002], [90003, 90004, 90005]), effect);
  const slots = [0, 1, 5, 6, 7];
  const ids = slots.map(slot => initial.state.cards[slot].instanceId);
  const qualifies = (assignment: readonly InstanceId[]) =>
    assignment.slice(0, 2).some(id => ids.slice(0, 2).includes(id));
  const mixed = permutations(ids);
  const universal = mixed.filter(qualifies);
  expect([universal.length, mixed.length, mixed.filter(row => !qualifies(row)).length]).toEqual([84, 120, 36]);
  const marginals = (rows: InstanceId[][]) => slots.map((_, index) =>
    [...new Set(rows.map(row => row[index]))].sort());
  expect(marginals(universal)).toEqual(marginals(mixed));
  const [a, b, c, d, e] = ids;
  const twoUniversal = [[a, d, c, b, e], [c, b, a, d, e]];
  const twoMixed = [[a, b, c, d, e], [c, d, a, b, e]];
  expect(twoUniversal.map(qualifies)).toEqual([true, true]);
  expect(twoMixed.map(qualifies)).toEqual([true, false]);
  expect(marginals(twoUniversal)).toEqual(marginals(twoMixed));

  const window = { kind: 'afterProcedure', id: 'window:before-hand-layout' } as const;
  const { catalog } = initial;
  const pin = reference(effect);
  const source = initial.state.cards[2];
  const start = activation({ ...initial.state, window }, 'hand-layout', source);
  const node = { ...start, versions: { ...start.versions, definitions: [pin] },
    lifecycle: { ...start.lifecycle, link: { ...start.lifecycle.link, effect: pin } } };
  const layout = getLayouts(initial.state, 'actual')[0];
  const identitySources = initial.state.cards.map(({ instanceId, owner, identity }) =>
    ({ instanceId, owner: owner!, identity }));
  const makeLayout = (assignment: InstanceId[]) => ({ ...layout,
    domains: layout.domains.map((domain, slot) =>
      slots.includes(slot) ? [assignment[slots.indexOf(slot)]] : domain) });
  const exactBoard = (assignment: InstanceId[]): GameState => {
    const assigned = makeLayout(assignment);
    return { ...initial.state, identitySources, window,
      layouts: { actual: [assigned], self: [assigned], opponent: [assigned] },
      cards: initial.state.cards.map((card, slot) => ({
        ...card, identity: identitySources.find(row => row.instanceId === assigned.domains[slot][0])!.identity,
        possibleInstances: { actual: assigned.domains[slot], self: assigned.domains[slot],
          opponent: assigned.domains[slot] },
      })) };
  };
  for (const assignment of mixed) {
    const state = exactBoard(assignment);
    const prior = structuredClone(state);
    const result = applyNode(state, node, catalog);
    expect(result, result.ok ? undefined : JSON.stringify(result.diagnostic)).toMatchObject(qualifies(assignment)
      ? { ok: true, judgment: { status: '合法' } }
      : { ok: false, status: '条件を満たさない', diagnostic: { code: 'activation-condition-unmet' } });
    expect(state).toEqual(prior);
  }
  const project = (assignments: InstanceId[][], retainedLayouts: number) => {
    const state = exactBoard(assignments[0]);
    state.layouts = { ...state.layouts!, self: assignments.map(makeLayout) };
    expect(projectCandidates(state.layouts.self).map(row => [...row].sort()).filter((_, i) => slots.includes(i)))
      .toEqual(marginals(assignments));
    expect(changeLayouts(state, parent => [parent])).toBe(true);
    expect(state.layouts.self).toHaveLength(retainedLayouts);
    expect(slots.map(i => [...state.cards[i].possibleInstances!.self].sort())).toEqual(marginals(assignments));
    return state;
  };
  const verdict = (state: GameState) =>
    queryResponseEligibility(state, window, pin, catalog, { player: 'self', source });
  expect(verdict(exactBoard(universal[0])).kind).toBe('can');
  expect(verdict(exactBoard(mixed.find(row => !qualifies(row))!))).toMatchObject({ kind: 'cannot',
    code: 'activation-condition-unmet', missingFacts: [] });
  project(twoUniversal, 2);
  project(universal, 0);
  for (const [assignments, retainedLayouts] of [[twoMixed, 2], [mixed, 0]] as const) {
    expect(verdict(project(assignments, retainedLayouts))).toMatchObject({ kind: 'undecidable',
      missingFacts: [expect.objectContaining({ code: 'selector-fact-unknown' })] });
  }
});
