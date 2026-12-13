import { expect, it } from 'vitest';
import { applyNode } from '../../src/core';
import { commitMoveDraft, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { academy, beast, burnish, diactorus, maecenas, medius }
  from '../fixtures/routes/artmageScenario';
import { openTrial, resolution } from '../fixtures/trials/trialBook';
import { fieldMonster, prepareCard } from '../rulesLedger/activationAuditScene';
import { inspectAction } from './chainScene';
import { select } from './draftScene';
import { instance, play } from './routeChoices';

function activateFusion() {
  const { session } = openTrial([beast, medius, academy, burnish, maecenas], []);
  const source = instance(session, beast);
  const partner = instance(session, medius);
  const field = prepareCard(prepareCard(session, source, fieldMonster(0)), partner, fieldMonster(1));
  const active = play(field, { kind: 'activation', source }, { effect: 'fusion-summon' });
  expect(active.nodes.at(-1)?.historical.judgment?.status).toBe('合法');
  return { active, source, partner };
}

function failFusion(route: RouteSession, recipe: string) {
  const { draft, questions } = inspectAction(route, resolution, question => {
    if (question.kind === 'option') return select(recipe);
    if (question.kind === 'clauseStatus') return select('fail');
    if (question.kind === 'cards') return select();
  });
  const result = commitMoveDraft(route, draft);
  expect(questions.map(question => question.kind)).not.toContain('cards');
  return result;
}

it.each(['artmage-pair', 'nerva-trio'])(
  'allows a failed Beast Fusion (%s) only after the last legal partner leaves', recipe => {
    const { active, partner } = activateFusion();
    const lost = prepareCard(active, partner, { zone: 'banished', player: 'self', face: 'up' });
    const result = failFusion(lost, recipe);
    if (result.kind !== 'complete') throw Error(JSON.stringify(result));
    const steps = result.session.nodes.slice(active.nodes.length).map(row => row.executable);
    expect(steps.map(step => step.lifecycle.kind)).toEqual(['pass', 'resolve', 'closeChain']);
    const [pass, resolve] = steps;
    expect(result.session.nodes[active.nodes.length + 1].historical.judgment?.finding.code)
      .toBe('binding-unsupported');
    expect(resolve.clauses.find(row => row.clauseKey === recipe)).toMatchObject({
      status: 'failed', choices: [], operations: [],
    });
    expect(result.session.state.cards).toEqual(lost.state.cards);
    expect(result.session.state.window?.kind).toBe('afterChain');
    for (const intent of ['commit', 'replay'] as const) {
      let state = lost.state;
      for (const step of steps) state = valueOf(applyNode(state, step, lost.catalog, intent));
      expect(state).toEqual(result.session.state);
    }

    // 3 体の素材がなくても、2 体で融合召喚できる間は処理を省けない。
    const diagnostic = { code: 'clause-outcome-invalid' };
    const snapshot = structuredClone(active.state);
    expect(failFusion(active, recipe)).toMatchObject({ kind: 'refusal', diagnostic });
    expect(active.state).toEqual(snapshot);
    const passed = valueOf(applyNode(active.state, pass, active.catalog));
    const before = structuredClone(passed);
    expect(applyNode(passed, resolve, active.catalog)).toMatchObject({ ok: false, diagnostic });
    expect(passed).toEqual(before);
  },
);

it('rejects relabeling the selected materials or the completed Fusion Summon as failed', () => {
  const { active, source, partner } = activateFusion();
  const result = play(active, resolution, { options: { recipe: 'artmage-pair' }, slot: 0,
    cards: { 'cards/artmage-pair': [source, partner],
      'operand/artmage-pair': instance(active, diactorus) } });
  const [pass, resolve] = result.nodes.slice(active.nodes.length).map(row => row.executable);
  const state = valueOf(applyNode(active.state, pass, active.catalog));
  const before = structuredClone(state);
  expect(applyNode(state, resolve, active.catalog)).toMatchObject({ ok: true });
  for (const shouldKeepOperations of [true, false]) {
    const clauses = resolve.clauses.map(row => row.clauseKey !== 'artmage-pair' ? row : {
      ...row, status: 'failed' as const, code: 'clause-failed', reason: 'failure',
      operations: shouldKeepOperations ? row.operations : [],
    });
    const forged = applyNode(state, { ...resolve, clauses }, active.catalog);
    expect(forged).toMatchObject({ ok: false, diagnostic: { code: 'clause-outcome-invalid' } });
    expect(state).toEqual(before);
  }
});
