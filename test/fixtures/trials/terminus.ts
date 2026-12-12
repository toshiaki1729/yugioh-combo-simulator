import { expect } from 'vitest';
import { answerMoveDraft, listBookChoices, startChoiceForkDraft, type BookEditor } from '../../../src/moves';
import { valueOf } from '../../core/helpers/branchRoute';
import { inspectAction } from '../../moves/chainScene';
import { drive, select } from '../../moves/draftScene';
import { instance } from '../../moves/routeChoices';
import { commitDraft, playBook } from '../../moves/windowForkScene';
import { academy, beast, fineMelt, graflare, litera, maecenas, medius } from '../routes/artmageScenario';
import { resolveSearch } from './afterChain';
import { activate, describe, droll, findCard, land, forkUnmarked, negateSearch,
  nervedo, openTrial, ordinary, prohibiting, resolution, terminus, vidrium } from './trialBook';

export function activateTerminus(start: BookEditor) {
  const source = instance(start.session, terminus);
  const active = playBook(start, { kind: 'activation', source }, { effect: 'send-and-search', slot: 0 });
  expect(findCard(active, terminus).location).toMatchObject({ zone: 'spellTrap', slot: 0, face: 'up' });
  expect(active.session.nodes.at(-1)!.executable.clauses.flatMap(row => row.choices)).toEqual([]);
  return active;
}

function changeSearch(baseline: BookEditor) {
  const original = baseline.session.nodes[2].executable;
  const choices = valueOf(listBookChoices(baseline, original.id));
  const point = choices.find(row => row.clauseKey === 'search')!;
  expect(point.diagnostic).toBeUndefined();
  const fork = valueOf(startChoiceForkDraft(baseline, point));
  const choice = select(instance(baseline.session, vidrium));
  const alternativeDraft = drive(fork.editor.session, answerMoveDraft(fork.draft, choice));
  const changed = commitDraft(fork.editor, alternativeDraft.draft);
  const alternative = changed.session.nodes.at(-2)!.executable;
  expect(changed.session.nodes[0]).toEqual(baseline.session.nodes[0]);
  expect(alternative.choiceOrigin).toMatchObject({ nodeId: original.id, choiceKey: point.choiceKey });
  expect(alternative.clauses.find(row => row.clauseKey === 'send'))
    .toEqual(original.clauses.find(row => row.clauseKey === 'send'));
  expect(findCard(changed, nervedo).location.zone).toBe('graveyard');
  expect(findCard(changed, medius).location.zone).toBe('deck');
  expect(findCard(changed, vidrium).location.zone).toBe('hand');
  return changed;
}

export function placeAcademy(editor: BookEditor) {
  const source = instance(editor.session, academy);
  const activated = playBook(editor, { kind: 'activation', source },
    { effect: 'activate-field-spell', cards: { 'check-face-up-activation': source } });
  expect(findCard(activated, academy).location).toMatchObject({ zone: 'fieldSpell', face: 'up' });
  const result = playBook(activated, resolution);
  expect(findCard(result, academy).location).toEqual(findCard(activated, academy).location);
  return result;
}

export function searchAcademy(editor: BookEditor) {
  const card = (cid: number) => instance(editor.session, cid);
  const declared = playBook(editor, { kind: 'activation', source: card(academy) },
    { effect: 'declare-and-search', name: graflare, cards: { discard: card(maecenas) } });
  expect(findCard(declared, maecenas).location.zone).toBe('graveyard');
  const added = playBook(declared, resolution, {
    cards: { 'check-academy-source': card(academy), search: card(graflare) } });
  expect(findCard(added, graflare).location.zone).toBe('hand');
  expect(added.session.state.restrictions).toMatchObject([{ player: 'self',
    source: { instanceId: card(academy) }, startsAt: added.session.nodes.at(-2)!.executable.id,
    definition: { action: 'summon', methods: ['special'], duration: 'endOfTurn' } }]);
  return added;
}

function continueSearch(editor: BookEditor, hasDroll: boolean) {
  const field = placeAcademy(editor);
  const active = activate(hasDroll ? field : searchAcademy(field), fineMelt, 'summon-and-draw');
  function summon(shouldDraw: boolean) {
    const action = inspectAction(active.session, resolution, question => {
      if (question.kind === 'slot') return select('monster/self/0');
      if (question.kind === 'position') return select('attack');
      if (question.kind === 'drawMode') return select('specified');
      if (question.kind === 'drawCard') return select(instance(active.session, litera));
      if (question.kind === 'clauseStatus' && question.clauseKey === 'draw' && !shouldDraw) return select('skip');
    });
    return commitDraft(active, action.draft);
  }
  const drawn = summon(true);
  expect(findCard(drawn, litera).location.zone).toBe('hand');
  const landed = land(hasDroll ? summon(false) : drawn, hasDroll ? 'なし（メセナを温存）' : '墓地のメセナ②');
  expect(findCard(landed, fineMelt).location).toMatchObject({ zone: 'monster', slot: 0, face: 'up', position: 'attack' });
  expect(findCard(landed, litera).location.zone).toBe(hasDroll ? 'deck' : 'hand');
  return { landed, drawn };
}

export function runPriorityControl(cid: typeof ordinary | typeof prohibiting) {
  const start = openTrial([terminus, academy, maecenas, fineMelt, cid], []);
  const active = activateTerminus(start);
  const searched = resolveSearch(active, medius);
  const first = describe(searched, { kind: 'manualActivation', source: instance(start.session, cid),
    description: { domain: 'spellTrap', activation: 'sendToGraveyard' } }, cid === ordinary ? 'ordinary' : 'no monster responses (Q24256)', 'respond');
  const ended = describe(first, resolution, String(cid));
  return { ended, chained: forkUnmarked(ended, 2, droll, '9279') };
}

export function runTerminus() {
  const start = openTrial([terminus, academy, maecenas, fineMelt], [beast]);
  const active = activateTerminus(start);
  function line(searched: BookEditor, target: number) {
    const baseline = continueSearch(searched, false).landed;
    const answered = forkUnmarked(baseline, 1, droll, '9279');
    expect(findCard(answered, target).location.zone).toBe('hand');
    const { landed, drawn } = continueSearch(answered, true);
    return { baseline, droll: landed, searched, drawn };
  }
  const first = line(resolveSearch(active, medius), medius);
  const second = line(changeSearch(first.baseline), vidrium);
  const negated = negateSearch(first.baseline, active.session.nodes[0].executable.id);
  return { first, second, skipped: resolveSearch(active), ash: land(negated, 'なし') };
}
