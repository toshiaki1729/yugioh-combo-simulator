import { expect, it } from 'vitest';
import { applyNode } from '../../src/core';
import { answerMoveDraft, commitMoveDraft, startMoveDraft, type DraftAnswer } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { fineMelt, graflare, litera, medius } from '../fixtures/routes/artmageScenario';
import { describe, maiden, openTrial, ordinary, resolution } from '../fixtures/trials/trialBook';
import { prepareCard } from '../rulesLedger/activationAuditScene';
import { confirm } from './chainScene';
import { select } from './draftScene';
import { instance } from './routeChoices';

it.each([
  { destination: { zone: 'banished', player: 'self', face: 'up' }, picks: [select('banished'), select('up')] },
  { destination: { zone: 'graveyard', player: 'self' }, picks: [select('graveyard')] },
])('accepts a player-described Fusion using Graveyard materials with destination $destination.zone', ({
  destination, picks,
}) => {
  const editor = openTrial([ordinary, graflare, fineMelt, medius, litera], []);
  const { session } = describe(editor, { kind: 'manualActivation',
    source: instance(editor.session, ordinary),
    description: { domain: 'spellTrap', activation: 'sendToGraveyard' } }, 'Manual Fusion');
  const materials = [graflare, fineMelt].map(id => instance(session, id));
  const route = materials.reduce((current, id) =>
    prepareCard(current, id, { zone: 'graveyard', player: 'self' }), session);
  const target = instance(route, maiden);
  const answers: DraftAnswer[] = [select('summon'), select('fusion'), select(target),
    select(...materials), select('monster/self/0'), select('attack'),
    ...picks, ...picks, select('finish'),
    { kind: 'notes', notes: { playerChoice: 'Manual Fusion', evidenceNote: 'Graveyard pair' } }];
  const next = confirm(route, answers.reduce(answerMoveDraft, startMoveDraft(resolution)));
  const [pass, resolutionNode] = next.nodes.slice(route.nodes.length);
  expect(resolutionNode.historical).toMatchObject({ labels: ['手動処理'],
    judgment: { status: '自動判定未対応' } });
  const state = valueOf(applyNode(route.state, pass.executable, route.catalog, 'commit'));
  const direct = applyNode(state, resolutionNode.executable, route.catalog, 'commit');
  expect(direct).toMatchObject({ ok: true, judgment: { status: '自動判定未対応' } });
  const inHand = valueOf(applyNode(session.state, pass.executable, session.catalog, 'commit'));
  const before = structuredClone(inHand);
  expect(applyNode(inHand, resolutionNode.executable, session.catalog, 'commit')).toMatchObject({
    ok: false, diagnostic: { code: 'instance-not-in-origin' },
  });
  expect(inHand).toEqual(before);
  for (const result of [next.state, valueOf(direct)]) {
    for (const id of materials) {
      expect(result.cards.find(card => card.instanceId === id)?.location).toEqual(destination);
    }
    expect(result.cards.find(card => card.instanceId === target)?.location)
      .toMatchObject({ zone: 'monster', slot: 0, face: 'up' });
    expect(result.usages).toMatchObject([{ subject: { konamiId: maiden }, consumed: 1 }]);
  }
});

it('checks the materials and consumes the shared limit on a player-described Fusion effect', () => {
  const editor = openTrial([ordinary, graflare, fineMelt, medius, litera], []);
  const { session } = describe(editor, { kind: 'manualActivation',
    source: instance(editor.session, ordinary),
    description: { domain: 'spellTrap', activation: 'sendToGraveyard' } }, 'Manual Fusion');
  const first = instance(session, graflare);
  const target = instance(session, maiden);
  function draftFor(method: 'fusion' | 'special', second: number) {
    const answers: DraftAnswer[] = [select('summon'), select(method), select(target),
      select(first, instance(session, second)), select('monster/self/0'),
      select('attack'), select('graveyard'), select('graveyard'), select('finish'),
      { kind: 'notes', notes: { playerChoice: 'Manual Fusion', evidenceNote: 'Material pair' } }];
    return answers.reduce(answerMoveDraft, startMoveDraft(resolution));
  }
  const next = confirm(session, draftFor('fusion', fineMelt));
  const [pass, resolved] = next.nodes.slice(session.nodes.length);
  expect(resolved.historical).toMatchObject({ labels: ['手動処理'],
    judgment: { status: '自動判定未対応' } });
  const node = resolved.executable;
  const state = valueOf(applyNode(session.state, pass.executable, session.catalog, 'commit'));
  const success = valueOf(applyNode(state, node, session.catalog, 'commit'));
  expect(success.usages).toEqual(next.state.usages);
  expect(success.usages).toMatchObject([{ subject: { konamiId: maiden }, consumed: 1 }]);
  const before = structuredClone(state);
  const [summon] = node.clauses[0].operations;
  if (summon.kind !== 'summon' || summon.method !== 'fusion') throw Error('Missing Fusion');
  for (const [method, second, code] of [
    ['fusion', medius, 'fusion-materials-mismatch'],
    ['special', fineMelt, 'summon-policy-violated'],
  ] as const) {
    const draft = draftFor(method, second);
    expect(commitMoveDraft(session, draft)).toMatchObject({ kind: 'refusal', diagnostic: { code } });
    const [one, two] = summon.materials;
    const materials = [one, { ...two, card: { ...two.card, instanceId: instance(session, second) } }];
    const invalid = { ...node, clauses: [{ ...node.clauses[0],
      operations: [{ ...summon, method, materials }] }] };
    expect(applyNode(state, invalid, session.catalog, 'commit')).toMatchObject({
      ok: false, diagnostic: { code } });
    expect(state).toEqual(before);
  }
});
