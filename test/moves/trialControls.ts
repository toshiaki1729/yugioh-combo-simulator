import { expect } from 'vitest';
import { applyNode } from '../../src/core';
import { commitMoveDraft, openBookBranch, type BookEditor } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { academy, beast, burnish, diactorus, fineMelt, graflare, litera, maecenas, medius } from '../fixtures/routes/artmageScenario';
import type { runMedius } from '../fixtures/trials/medius';
import { ash, findCard, impermanence, maiden, nervedo, ogre, resolution, veiler } from '../fixtures/trials/trialBook';
import { summonMaiden } from '../fixtures/trials/maiden';
import type { runVidrium } from '../fixtures/trials/vidrium';
import { instance, play } from './routeChoices';
import { checkTrialResponse } from './trialResponses';
import { checkLanding } from './windowForkScene';

export function checkRevivedFusion(editor: BookEditor) {
  const { session } = editor;
  const { catalog } = session;
  const { instanceId, location } = findCard(editor, medius);
  if (location.zone !== 'monster') throw Error('Expected revived Medius');
  const prepared = session.state;
  expect(prepared.banishOnDeparture).toEqual([{ instanceId, occurrenceId: location.occurrenceId }]);
  const source = instance(session, beast);
  const target = instance(session, diactorus);
  const active = play(session, { kind: 'activation', source }, { effect: 'fusion-summon' });
  const resolved = play(active, resolution, { options: { recipe: 'artmage-pair' }, slot: 0,
    cards: { 'cards/artmage-pair': [source, instanceId], 'operand/artmage-pair': target } });
  let state = prepared;
  for (const { historical, executable } of resolved.nodes.slice(session.nodes.length)) {
    const direct = applyNode(state, executable, catalog, 'commit');
    const kind = executable.lifecycle.kind;
    if (kind === 'activate' || kind === 'resolve') {
      const id = kind === 'activate' ? 'T1-S47' : 'T1-S48';
      expect(executable.processing.mode, id).toBe('automatic');
      const judgment = { status: '合法', finding: { code: 'binding-complete' } };
      expect(historical.judgment, id).toMatchObject(judgment);
      expect(direct, id).toMatchObject({ ok: true, judgment });
    }
    if (kind === 'resolve') {
      const wrong = structuredClone(executable);
      const operations = wrong.clauses.flatMap(clause => clause.operations);
      expect(operations).toMatchObject([{ kind: 'summon', method: 'fusion',
        card: { instanceId: target }, to: { zone: 'monster', slot: 0, face: 'up', position: 'attack' },
        materials: [
          { card: { instanceId: source }, to: { zone: 'graveyard' } },
          { card: { instanceId }, to: { zone: 'banished', face: 'up' } },
        ] }]);
      const fusion = operations[0];
      if (fusion.kind !== 'summon') throw Error('Expected Fusion Summon');
      fusion.materials[1].to = { zone: 'graveyard', player: 'self' };
      const before = structuredClone(state);
      expect(applyNode(state, wrong, catalog, 'commit')).toMatchObject({
        ok: false, diagnostic: { code: 'summon-material-invalid' },
      });
      expect(state).toEqual(before);
    }
    const replayed = valueOf(applyNode(state, executable, catalog, 'replay'));
    state = valueOf(direct);
    expect(replayed).toEqual(state);
  }
  expect(state).toEqual(resolved.state);
  const placed = (id: string) => state.cards.find(card => card.instanceId === id)!.location;
  expect(placed(target)).toMatchObject({ zone: 'monster', slot: 0, face: 'up', position: 'attack' });
  expect(placed(source)).toEqual({ zone: 'graveyard', player: 'self' });
  expect(placed(instanceId)).toEqual({ zone: 'banished', player: 'self', face: 'up' });
}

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
  } else {
    expect(operations).toMatchObject([{ kind: 'move', card: source, cause: 'cost',
      reason: konamiId === ash ? 'discard' : 'send' }]);
    expect(card?.location).toEqual({ zone: 'graveyard', player: 'opponent' });
  }
  if (konamiId === impermanence || konamiId === veiler) {
    const choices = activation.clauses.flatMap(row => row.choices).filter(row => row.kind === 'targets');
    expect(choices).toMatchObject([{ cards: [target] }]);
    const negator = nodes[4].executable;
    const [negation] = actions[4].before.negatedEffects;
    expect(negation).toMatchObject({ occurrence: { instanceId: target }, startsAt: negator.id,
      duration: 'endOfTurn', resetsWhenFaceDown: true, negatesPendingAfterDeparture: true,
      source: { instanceId: source.instanceId, location: konamiId === veiler ? source.location : card!.location } });
    expect(negator.clauses.flatMap(row => row.operations)).toMatchObject([{ kind: 'negateInstance' }]);
    const checked = { kind: 'negation', occurrenceId: negation.occurrence.occurrenceId, startsAt: negator.id };
    const pending = actions[4].before;
    const resolved = applyNode(pending, nodes[5].executable, catalog);
    expect(resolved).toMatchObject({ ok: true, resolution: 'instanceNegated',
      judgment: { checkedStates: [checked] } });
    expect(nodes[5].historical.judgment.checkedStates).toEqual([checked]);
    expect(nodes[5].executable.clauses.every(row => row.status === 'skipped' && !row.operations.length)).toBe(true);
    expect(session.state.cards.find(row => row.instanceId === source.instanceId)?.location.zone).toBe('graveyard');
    expect(session.state.negatedEffects).toEqual([negation]);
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
  const baseline = trial.baseline.session;
  const summoned = baseline.actions[3].before.cards.find(card => card.instanceId === instance(baseline, beast));
  expect(summoned?.location, 'T1-S03').toMatchObject({ zone: 'monster', slot: 1, face: 'up', position: 'attack' });
  const searched = baseline.actions[7].before.cards.find(card => card.instanceId === instance(baseline, academy));
  expect(searched?.location, 'T1-S07').toMatchObject({ zone: 'hand' });
  for (const { session } of [trial.baseline, trial.ogre]) {
    const field = instance(session, academy);
    const limits = session.state.restrictions.filter(rule => rule.source.instanceId === field);
    expect(limits).toHaveLength(3);
    const spell = instance(session, burnish);
    const activation = session.nodes.find(({ executable: { lifecycle } }) =>
      lifecycle.kind === 'activate' && lifecycle.link.source.instanceId === spell)!;
    const set = session.actions.find(action => action.nodeIds.includes(activation.executable.id))!;
    expect(set.before.cards.find(card => card.instanceId === spell)?.location, 'T1-S13/S54')
      .toMatchObject({ zone: 'spellTrap', face: 'down', slot: 0 });
    const recovered = instance(session, maecenas);
    const sources = session.nodes.flatMap(({ executable }) => executable.clauses.flatMap(clause =>
      clause.operations.flatMap(operation =>
        operation.kind === 'move' && operation.card.instanceId === recovered && operation.to.zone === 'hand'
          ? [operation.card.location.zone] : [])));
    expect(sources, 'T1-S15/S19/S56/S58').toEqual(['deck', 'graveyard']);
    for (const [index, target] of [graflare, litera, fineMelt].entries()) {
      const rule = limits[index];
      expect(rule).toMatchObject({ player: 'self', definition: { action: 'summon', duration: 'endOfTurn' } });
      const search = session.nodes.find(row => row.executable.id === rule.startsAt)!;
      expect(search.executable.clauses.flatMap(row => row.operations)).toContainEqual(expect.objectContaining({
        kind: 'move', card: expect.objectContaining({ instanceId: instance(session, target) }), reason: 'addToHand',
      }));
    }
  }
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

export function checkVidriumResponses(trial: ReturnType<typeof runVidrium>) {
  checkSecondLink(trial.impermanence, impermanence, maiden);
  checkSecondLink(trial.veiler, veiler, maiden);
  // T1-Q04 の対照。乙女だけが発動した時点で幽鬼うさぎが未使用なら応答できる。
  checkTrialResponse(trial.hand, trial.hand.session.nodes[1].executable.id, ogre, 'Y');
  const landed = checkLanding(trial.missed);
  const { catalog, getCard } = landed.session;
  const reopened = valueOf(openBookBranch(landed.book, landed.ref.id, catalog, getCard));
  const spent = summonMaiden(reopened, [maiden, nervedo]);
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
