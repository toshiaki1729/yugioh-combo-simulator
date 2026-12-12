import { expect } from 'vitest';
import { applyNode } from '../../src/core';
import { commitMoveDraft, type BookEditor } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { medius } from '../fixtures/routes/artmageScenario';
import type { runMedius } from '../fixtures/trials/medius';
import { ash, impermanence, maiden, nervedo, ogre } from '../fixtures/trials/trialBook';
import { prepareSpentAsh, type runVidrium } from '../fixtures/trials/vidrium';
import { instance } from './routeChoices';
import { checkTrialResponse } from './trialResponses';

function checkSecondLink(editor: BookEditor, konamiId: number, first: number) {
  const { session } = editor;
  const { actions, nodes, catalog } = session;
  const activation = nodes[2].executable;
  const target = instance(session, first);
  const after = actions[3].before;
  expect(after.chain?.links).toMatchObject([
    { status: 'pending', link: { number: 1, source: { instanceId: target } } },
    { status: 'pending', link: { number: 2, actor: 'opponent', effect: { konamiId } } },
  ]);
  const source = after.chain!.links[1].link.source;
  expect(source.location).toEqual({ zone: 'hand', player: 'opponent' });
  const card = after.cards.find(row => row.instanceId === source.instanceId);
  const operations = activation.clauses.flatMap(row => row.operations);
  if (konamiId === impermanence) {
    expect(operations).toMatchObject([{ kind: 'move', card: source, reason: 'place', cause: 'rule' }]);
    expect(card?.location).toMatchObject({ zone: 'spellTrap', player: 'opponent', face: 'up' });
    const choices = activation.clauses.flatMap(row => row.choices).filter(row => row.kind === 'targets');
    expect(choices).toMatchObject([{ cards: [target] }]);
  } else {
    expect(operations).toMatchObject([{ kind: 'move', card: source, cause: 'cost',
      reason: konamiId === ash ? 'discard' : 'send' }]);
    expect(card?.location).toEqual({ zone: 'graveyard', player: 'opponent' });
  }
  const direct = applyNode(actions[2].before, activation, catalog, 'commit');
  expect(valueOf(direct)).toEqual(after);
  expect(direct).toMatchObject({ ok: true, clauses: activation.clauses, judgment: { status: '合法' } });
}

function checkAshResolution(editor: BookEditor) {
  const { session } = editor;
  const { actions, nodes, catalog } = session;
  const active = actions[3].before;
  const [first, second] = active.chain!.links;
  const afterPass = valueOf(applyNode(active, nodes[3].executable, catalog, 'commit'));
  const resolution = nodes[4].executable;
  expect(resolution.lifecycle).toMatchObject({ kind: 'resolve', linkId: second.link.id });
  expect(resolution.clauses.flatMap(row => row.operations)).toEqual([
    { kind: 'negateEffect', linkId: first.link.id },
  ]);
  const after = valueOf(applyNode(afterPass, resolution, catalog, 'commit'));
  expect(after).toEqual(actions[4].before);
  expect(after.chain?.links.map(row => row.status)).toEqual(['effectNegated', 'resolved']);

  const before = structuredClone(active);
  const linkId = first.link.id;
  const draft = { request: { kind: 'resolution', linkId }, answers: [] } as const;
  expect(commitMoveDraft({ ...session, state: active, nodes: nodes.slice(0, 3),
    actions: actions.slice(0, 3) }, draft)).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'draft-link-missing' },
  });
  expect(active).toEqual(before);
  const passed = structuredClone(afterPass);
  const wrong = { ...nodes[5].executable, parentId: resolution.parentId };
  expect(wrong.lifecycle).toMatchObject({ kind: 'resolve', linkId });
  expect(applyNode(afterPass, wrong, catalog, 'commit')).toMatchObject({
    ok: false, diagnostic: { code: 'resolution-order-invalid' },
  });
  expect(afterPass).toEqual(passed);
}

export function checkMediusResponses(trial: ReturnType<typeof runMedius>) {
  checkSecondLink(trial.ash, ash, medius);
  checkAshResolution(trial.ash);
  checkSecondLink(trial.impermanence, impermanence, medius);
  checkSecondLink(trial.ogre, ogre, medius);
  // T1-Q03: 同じメディウスでも、効果無効がそのリンクだけなら対象にできる。
  for (const line of [trial.ash, trial.impermanence]) {
    const close = line.session.nodes.find(node => node.executable.lifecycle.kind === 'closeChain')!;
    const isNegated = line === trial.impermanence;
    const after = line.session.actions[5].before;
    expect(after.negatedEffects.map(entry => entry.occurrence.instanceId))
      .toEqual(isNegated ? [instance(line.session, medius)] : []);
    checkTrialResponse(line, close.executable.id, impermanence,
      isNegated ? 'N' : 'Y', isNegated ? 'activation-condition-unmet' : undefined);
  }
  const { nodes, state } = trial.spent.session;
  expect(state.chain?.links).toMatchObject([{ link: { number: 1, effect: { konamiId: maiden } } }]);
  expect(state.pendingTriggers).toEqual([]);
  checkTrialResponse(trial.spent, nodes.at(-1)!.executable.id, ogre, 'N', 'usage-limit-reached');
}

export function checkVidriumResponses(trial: ReturnType<typeof runVidrium>, blocked: BookEditor) {
  checkSecondLink(trial.impermanence, impermanence, maiden);
  // T1-Q04 の対照。乙女だけが発動した時点で幽鬼うさぎが未使用なら応答できる。
  checkTrialResponse(trial.hand, trial.hand.session.nodes[1].executable.id, ogre, 'Y');
  const spent = prepareSpentAsh(blocked);
  expect(spent.session.state.usages.filter(row => row.subject.player === 'opponent')).toMatchObject([
    { subject: { scope: 'cardName', konamiId: ash }, consumed: 1, reservations: [] },
  ]);
  expect(spent.session.state.chain?.links).toMatchObject([
    { link: { number: 1, effect: { konamiId: maiden } } },
    { link: { number: 2, effect: { konamiId: nervedo } } },
  ]);
  const fresh = trial.field.session.nodes.find(({ executable: { lifecycle } }) =>
    lifecycle.kind === 'activate' && lifecycle.link.effect.konamiId === nervedo)!;
  checkTrialResponse(trial.field, fresh.executable.id, ash, 'Y');
  checkTrialResponse(spent, spent.session.nodes.at(-1)!.executable.id, ash, 'N', 'usage-limit-reached');
  checkTrialResponse(trial.impermanence, trial.impermanence.session.nodes.at(-1)!.executable.id,
    impermanence, 'N', 'activation-condition-unmet');
}
