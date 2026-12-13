import { expect } from 'vitest';
import { commitDecisionFork, forkTriggerOrder, openBookBranch, startDecisionFork,
  type BookEditor } from '../../../src/moves';
import { valueOf } from '../../core/helpers/branchRoute';
import { inspectAction } from '../../moves/chainScene';
import { select } from '../../moves/draftScene';
import { instance, play } from '../../moves/routeChoices';
import { activateResponse, commitDraft, playBook } from '../../moves/windowForkScene';
import { beast, maecenas, medius } from '../routes/artmageScenario';
import { activateMaidenTriggers, resolveTriggers, summonMaiden } from './maiden';
import { activate, ash, findCard, impermanence, land, maiden, forkUnmarked, negateSearch,
  nervedo, openTrial, resolution, terminus, veiler, vidrium } from './trialBook';

export function activateScale(start: BookEditor, isOpeningFork = false) {
  const source = instance(start.session, vidrium);
  const request = { kind: 'activation', source } as const;
  const answers = { effect: 'activate-scale', slot: 0 };
  const fork = isOpeningFork && valueOf(startDecisionFork(start, 0));
  const active = fork ? valueOf(commitDecisionFork(fork, play(fork.session, request, answers)))
    : playBook(start, request, answers);
  expect(findCard(active, vidrium).location).toMatchObject({
    zone: 'spellTrap', slot: 0, face: 'up', position: 'pendulum',
  });
  return active;
}

export function activatePendulum(placed: BookEditor) {
  return activate(placed, vidrium, 'destroy-and-summon');
}

export function summonNervedo(active: BookEditor) {
  const source = instance(active.session, vidrium);
  const monster = instance(active.session, nervedo);
  const destroyed = playBook(active, resolution, { slot: 0,
    cards: { 'check-scale': source, destroy: source, summon: monster } });
  const events = destroyed.session.state.windowEvents!;
  expect(events).toMatchObject([
    { kind: 'move', method: 'destroy', instanceId: source, from: { zone: 'spellTrap', position: 'pendulum' },
      to: { zone: 'extra', face: 'up' } },
    { kind: 'summon', method: 'special', instanceId: monster, from: { zone: 'hand' },
      to: { zone: 'monster', slot: 0, face: 'up', position: 'attack' } },
  ]);
  expect(events[0].group).toBe(events[1].group);
  expect(findCard(destroyed, vidrium).location).toMatchObject({ zone: 'extra', face: 'up' });
  expect(findCard(destroyed, nervedo).location).toMatchObject({ zone: 'monster', slot: 0 });
  return destroyed;
}

export function placeAndDestroy(start: BookEditor, isOpeningFork = false) {
  const active = activateScale(start, isOpeningFork);
  const placed = playBook(active, resolution);
  expect(findCard(placed, vidrium).location).toEqual(findCard(active, vidrium).location);
  return summonNervedo(activatePendulum(placed));
}

export function activateSearch(destroyed: BookEditor) {
  const trigger = activate(destroyed, vidrium, 'search-on-extra', 'respond');
  expect(trigger.session.state.chain?.links).toMatchObject([
    { respondsTo: destroyed.session.state.window, link: { number: 1,
      source: { instanceId: instance(destroyed.session, vidrium), location: { zone: 'extra', face: 'up' } } } },
  ]);
  return trigger;
}

export function runVidrium() {
  const start = openTrial([vidrium, maecenas, nervedo], [medius, beast]);
  const fromHand = land(resolveTriggers(summonMaiden(start, [maiden]), [maiden]), 'ノンフィニート②、墓地のメセナ②');
  const handWindow = fromHand.session.nodes[1].executable.id;
  const target = instance(start.session, maiden);
  const negate = activateResponse(fromHand, handWindow, impermanence,
    question => question.kind === 'targets' ? select(target) : undefined);
  const negated = resolveTriggers(playBook(negate, resolution), [maiden], maiden);
  const sent = forkUnmarked(fromHand, 0, veiler, '8933 / 22138');
  const failed = inspectAction(sent.session, resolution, question => {
    if (question.kind === 'clauseStatus') return select('fail');
    if (question.kind === 'option') return select('spell-trap');
  });
  const afterVeiler = commitDraft(sent, failed.draft);
  const unnegated = resolveTriggers(sent, [maiden]);
  const trigger = activateSearch(placeAndDestroy(fromHand, true));
  const prefix = playBook(trigger, resolution, { cards: { search: instance(start.session, terminus) } });
  expect(findCard(prefix, terminus).location.zone).toBe('hand');
  expect(findCard(prefix, vidrium).location).toMatchObject({ zone: 'extra', face: 'up' });
  const order = [maiden, nervedo];
  const reversed = [...order].reverse();
  const first = summonMaiden(prefix, order);
  const field = land(resolveTriggers(first, order), 'ノンフィニート②、墓地のメセナ②（グラフレアあり）');
  const reordered = valueOf(forkTriggerOrder(field, prefix.session.actions.length, [1, 0]));
  const activated = activateMaidenTriggers(reordered, reversed);
  const reverse = land(resolveTriggers(activated, reversed), 'ノンフィニート②、墓地のメセナ②（グラフレアあり）');
  const reopenField = (editor: BookEditor) => valueOf(openBookBranch(editor.book, field.ref.id,
    editor.session.catalog, editor.session.getCard));
  const missed = negateSearch(reopenField(reverse), trigger.session.nodes.at(-1)!.executable.id);
  const earlyAsh = land(resolveTriggers(summonMaiden(missed, order), order), 'ノンフィニート②、墓地のメセナ②（グラフレアあり）');
  const stopped = activateResponse(reopenField(earlyAsh), first.session.nodes.at(-1)!.executable.id, ash);
  return { start, prefix, missed, unnegated,
    earlyAsh, reverse,
    hand: fromHand, impermanence: land(negated, 'ノンフィニート②、墓地のメセナ②（セットなし）'),
    veiler: land(afterVeiler, 'ノンフィニート②、墓地のメセナ②（セットなし）'), field,
    ash: land(resolveTriggers(playBook(stopped, resolution), order, nervedo), 'ノンフィニート②、墓地のメセナ②（グラフレアなし）') };
}
