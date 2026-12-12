import { expect } from 'vitest';
import { listBookChoices, startChoiceForkDraft, type BookEditor } from '../../../src/moves';
import { valueOf } from '../../core/helpers/branchRoute';
import { graveyard, hand, move } from '../../core/helpers/reducerBoards';
import { inspectAction } from '../../moves/chainScene';
import { select } from '../../moves/draftScene';
import { instance } from '../../moves/routeChoices';
import { commitDraft, playBook } from '../../moves/windowForkScene';
import { academy, beast, fineMelt, graflare, litera, maecenas, medius } from '../routes/artmageScenario';
import { activate, ash, describe, droll, findCard, land, forkUnmarked,
  nervedo, openTrial, ordinary, prohibiting, resolution, terminus, vidrium } from './trialBook';

function search(active: BookEditor, target?: number) {
  const sent = move(findCard(active, nervedo), graveyard, 'send', 'effect');
  const operations = [sent, ...(target ? [move(findCard(active, target), hand, 'addToHand', 'effect'),
    { kind: 'reveal' as const, card: { instanceId: instance(active.session, target), location: hand },
      toPlayer: 'opponent' as const }] : []), { kind: 'shuffle' as const, player: 'self' as const, outcome: 'unknown' as const }];
  const result = commitDraft(active, { request: resolution, answers: [{ kind: 'manual', status: 'applied',
    operations, notes: { playerChoice: String(target ?? 'skip'), evidenceNote: '22565' } }] });
  expect(findCard(result, terminus).location.zone).toBe('graveyard');
  expect(findCard(result, nervedo).location.zone).toBe('graveyard');
  if (target) expect(findCard(result, target).location.zone).toBe('hand');
  const node = result.session.nodes.at(-2)!.executable;
  expect(node.processing.mode).toBe('manual');
  expect(valueOf(listBookChoices(result, node.id))).toEqual([]);
  if (target) {
    const fork = startChoiceForkDraft(result, { branch: result.ref, nodeId: node.id,
      clauseKey: node.clauses[0].clauseKey, choiceKey: 'search', description: '22565' });
    expect(fork).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry' } });
  }
  return result;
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
  const active = describe(start, { kind: 'manualActivation', source: instance(start.session, terminus),
    description: { domain: 'spellTrap', activation: 'sendToGraveyard' } }, '22565');
  const searched = search(active, medius);
  const first = describe(searched, { kind: 'manualActivation', source: instance(start.session, cid),
    description: { domain: 'spellTrap', activation: 'sendToGraveyard' } }, cid === ordinary ? 'ordinary' : 'no monster responses (Q24256)', 'respond');
  const ended = describe(first, resolution, String(cid));
  return { ended, chained: forkUnmarked(ended, 2, droll, '9279') };
}

export function runTerminus() {
  const start = openTrial([terminus, academy, maecenas, fineMelt], [beast]);
  const active = describe(start, { kind: 'manualActivation', source: instance(start.session, terminus),
    description: { domain: 'spellTrap', activation: 'sendToGraveyard' } }, '22565');
  function line(target: number) {
    const searched = search(active, target);
    const baseline = continueSearch(searched, false).landed;
    const answered = forkUnmarked(baseline, 1, droll, '9279');
    expect(findCard(answered, target).location.zone).toBe('hand');
    const { landed, drawn } = continueSearch(answered, true);
    return { baseline, droll: landed, searched, drawn };
  }
  const first = line(medius);
  const negated = forkUnmarked(first.baseline, 0, ash, '12950');
  return { first, second: line(vidrium), skipped: search(active),
    ash: land(describe(negated, resolution, '12950'), 'なし') };
}
