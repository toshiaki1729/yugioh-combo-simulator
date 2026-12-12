import { expect } from 'vitest';
import { applyNode, listTriggerCandidates, type EffectDefinition } from '../../src/core';
import { commitMoveDraft, undoPlayerAction, type RouteSession } from '../../src/moves';
import { getEffect } from '../core/helpers/artmageScene';
import { beast, graflare, medius } from '../fixtures/routes/artmageScenario';
import type { runMedius } from '../fixtures/trials/medius';
import { ash, findCard, impermanence, maiden, nervedo, vidrium } from '../fixtures/trials/trialBook';
import type { runVidrium } from '../fixtures/trials/vidrium';
import { directActivation } from '../rulesLedger/activationAuditScene';
import { replayAction } from '../rulesLedger/basicAuditScene';
import { inspectAction } from './chainScene';
import { definition, select, withEffects } from './draftScene';
import { instance } from './routeChoices';
import { checkTrialResponse } from './trialResponses';

function checkTiming(session: RouteSession, effect: EffectDefinition, canActivate: boolean) {
  const { state, catalog } = session;
  const before = structuredClone(state);
  const source = instance(session, effect.konamiId);
  const offered = listTriggerCandidates(state, catalog).some(row => row.source.instanceId === source
    && row.effect.effectKey === effect.effectKey && row.triggerClass === 'turnOptional');
  expect(offered).toBe(canActivate);
  const action = inspectAction(session, { kind: 'activation', source }, question => {
    if (question.kind === 'effect') return select(question.candidates.find(row =>
      row.effect?.effectKey === effect.effectKey)!.id);
    if (question.kind === 'windowTiming') return select('respond');
  });
  const result = commitMoveDraft(session, action.draft);
  const direct = applyNode(state, directActivation(state, source, effect), catalog);
  if (canActivate) {
    expect(result.kind).toBe('complete');
    expect(direct).toMatchObject({ ok: true, judgment: { status: '合法' } });
  } else {
    const diagnostic = { code: 'activation-condition-unmet' };
    expect(action.read).toMatchObject({ kind: 'refusal', diagnostic, preview: { operations: [] } });
    expect(result).toMatchObject({ kind: 'refusal', diagnostic });
    expect(direct).toMatchObject({ ok: false, status: '条件を満たさない', diagnostic });
  }
  expect(state).toEqual(before);
}

export function checkMediusTriggers({ baseline, recruited, spent, defined, revived }: ReturnType<typeof runMedius>) {
  const { actions, nodes } = baseline.session;
  expect(actions[1].before.windowEvents).toMatchObject([
    { kind: 'summon', method: 'normal', instanceId: instance(baseline.session, medius) },
  ]);
  expect(nodes[1].executable.clauses).toEqual([]);
  expect(actions[2].before.usages).toMatchObject([{ subject: { konamiId: medius }, consumed: 1 }]);
  const fusion = actions[5].before.windowEvents!;
  expect(fusion.find(row => row.instanceId === instance(baseline.session, beast)))
    .toMatchObject({ from: { zone: 'monster' }, to: { zone: 'graveyard' } });
  checkTrialResponse(defined, defined.session.nodes.at(-1)!.executable.id, ash, 'Y');

  // T1-S40/W40/Q05。直前に特殊召喚されたのはネルヴェドだけ。乙女①のリンクも応答の窓も開かない。
  expect(findCard(recruited, maiden).location).toMatchObject({ zone: 'extra', face: 'down' });
  expect(findCard(recruited, nervedo).location).toMatchObject({ zone: 'monster', slot: 0 });
  const effect = getEffect(maiden, 'set-spell-trap');
  checkTiming(recruited.session, effect, false);
  checkTiming(undoPlayerAction(spent.session), effect, true);

  const previous = undoPlayerAction(revived.session);
  const events = revived.session.state.windowEvents!;
  expect(events, 'T1-S46').toMatchObject([
    { kind: 'move', method: 'return', group: expect.any(String), instanceId: instance(revived.session, maiden),
      from: { zone: 'monster' }, to: { zone: 'extra', face: 'down' } },
    { kind: 'summon', method: 'special', instanceId: instance(revived.session, medius),
      from: { zone: 'graveyard' }, to: { zone: 'monster', slot: 0, face: 'up' } },
  ]);
  expect(events[0].group, 'T1-S46').toBe(events[1].group);
  for (const intent of ['commit', 'replay'] as const) {
    expect(replayAction(previous, revived.session, intent).windowEvents, 'T1-S46').toEqual(events);
  }
}

export function checkVidriumTriggers(trial: ReturnType<typeof runVidrium>) {
  // T128 が実カードを定義する前に、同じ表側 EX の登場が別の窓で再利用されないことを確かめる。
  const entry = definition([], { konamiId: vidrium, timing: { phases: ['main1'], opportunity: 'trigger' },
    conditions: [{ kind: 'moved', from: ['spellTrap'], to: {
      side: 'actor', zones: ['extra'], face: 'up', relation: 'effectSource',
    } }] });
  const effects = trial.field.session.catalog.cards.flatMap(card => card.effects);
  let route = withEffects(trial.field.session, ...effects, entry);
  while (route.actions.length > 6) route = undoPlayerAction(route);
  checkTiming(route, entry, false);
  const afterDestruction = undoPlayerAction(undoPlayerAction(route));
  checkTiming(afterDestruction, entry, true);

  checkTrialResponse(trial.hand, trial.hand.session.nodes[1].executable.id, ash, 'N');
  for (const editor of [trial.field, trial.reverse]) {
    const { actions } = editor.session;
    const last = actions[8].nodeIds.at(-1)!;
    checkTrialResponse(editor, last, ash, editor === trial.field ? 'Y' : 'N');
    checkTrialResponse(editor, last, impermanence, 'Y');
    const after = actions[9].before;
    expect(after.cards.filter(card => card.location.zone === 'monster').map(card => card.instanceId))
      .toEqual([instance(editor.session, maiden)]);
  }
  const { actions } = trial.ash.session;
  const chain = actions[10].before.chain!;
  expect(chain.links).toMatchObject([
    { link: { number: 1, effect: { konamiId: maiden } } },
    { link: { number: 2, effect: { konamiId: nervedo } } },
    { link: { number: 3, effect: { konamiId: ash } } },
  ]);
  const ashId = chain.links[2].link.source.instanceId;
  expect(actions[10].before.cards.find(card => card.instanceId === ashId)?.location)
    .toEqual({ zone: 'graveyard', player: 'opponent' });
  expect(actions[11].before.chain?.links.map(row => row.status)).toEqual(['pending', 'effectNegated', 'resolved']);
  expect(actions[12].before.chain?.links[1].resolution).toBe('effectNegated');
  expect(findCard(trial.ash, nervedo).location).toMatchObject({ zone: 'extra', face: 'up' });
  expect(findCard(trial.ash, graflare).location.zone).toBe('deck');
}
