import { expect } from 'vitest';
import { answerMoveDraft, listBookChoices, startChoiceForkDraft, type BookEditor } from '../../../src/moves';
import { valueOf } from '../../core/helpers/branchRoute';
import { inspectAction } from '../../moves/chainScene';
import { deck, drive, select } from '../../moves/draftScene';
import { instance } from '../../moves/routeChoices';
import { replayAction } from '../../rulesLedger/basicAuditScene';
import { activateResponse, commitDraft, playBook } from '../../moves/windowForkScene';
import { academy, beast, fineMelt, graflare, litera, maecenas, medius } from '../routes/artmageScenario';
import { resolveSearch } from './afterChain';
import { activate, droll, findCard, land, negateSearch,
  nervedo, openTrial, resolution, terminus, vidrium } from './trialBook';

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

export function applyNoAdd(searched: BookEditor, parent = searched) {
  const { session } = searched;
  const active = activateResponse(parent, session.nodes.at(-1)!.executable.id, droll);
  expect(active.session.nodes.slice(0, session.nodes.length)).toEqual(session.nodes);
  const link = active.session.state.chain!.links[0].link;
  expect(link).toMatchObject({ actor: 'opponent', number: 1, effect: { konamiId: droll },
    source: { location: { zone: 'hand', player: 'opponent' } } });
  expect(active.session.nodes.at(-1)!.executable.clauses.flatMap(row => row.operations)).toEqual([
    { kind: 'move', card: link.source, cause: 'cost', reason: 'send',
      to: { zone: 'graveyard', player: 'opponent' } },
  ]);
  expect(active.session.state.restrictions).toEqual(session.state.restrictions);
  const ended = playBook(active, resolution);
  const applied = ended.session.nodes.at(-2)!;
  expect(applied.historical.judgment.status).toBe('合法');
  const { state } = ended.session;
  const restrictions = state.restrictions.slice(session.state.restrictions.length);
  expect(restrictions.map(rule => rule.player)).toEqual(['opponent', 'self']);
  for (const rule of restrictions) {
    expect(rule).toMatchObject({ startsAt: applied.executable.id, source: link.source,
      definition: { action: 'move', to: 'hand', forbidden: deck, duration: 'endOfTurn' } });
  }
  for (const intent of ['commit', 'replay'] as const) {
    expect(replayAction(session, ended.session, intent)).toEqual(state);
  }
  return ended;
}

export function chooseDraw(active: BookEditor) {
  return inspectAction(active.session, resolution, question => {
    if (question.kind === 'slot') return select('monster/self/0');
    if (question.kind === 'position') return select('attack');
    if (question.kind === 'drawMode') return select('specified');
    if (question.kind === 'drawCard') return select(instance(active.session, litera));
  });
}

function continueSearch(editor: BookEditor, hasDroll: boolean) {
  const field = placeAcademy(editor);
  const active = activate(hasDroll ? field : searchAcademy(field), fineMelt, 'summon-and-draw');
  const action = chooseDraw(active);
  expect(action.questions.some(question => question.clauseKey === 'draw')).toBe(!hasDroll);
  const summoned = commitDraft(active, action.draft);
  const landed = land(summoned, hasDroll ? 'なし（メセナを温存）' : '墓地のメセナ②');
  expect(findCard(landed, fineMelt).location).toMatchObject({ zone: 'monster', slot: 0, face: 'up', position: 'attack' });
  expect(findCard(landed, litera).location.zone).toBe(hasDroll ? 'deck' : 'hand');
  return { field, active, landed };
}

export function runTerminus() {
  const start = openTrial([terminus, academy, maecenas, fineMelt], [beast]);
  const active = activateTerminus(start);
  function line(searched: BookEditor, target: number) {
    const baseline = continueSearch(searched, false).landed;
    const answered = applyNoAdd(searched, baseline);
    expect(findCard(answered, target).location.zone).toBe('hand');
    const { field, active: summoning, landed } = continueSearch(answered, true);
    return { baseline, droll: landed, field, summoning };
  }
  const first = line(resolveSearch(active, medius), medius);
  const second = line(changeSearch(first.baseline), vidrium);
  const negated = negateSearch(first.baseline, active.session.nodes[0].executable.id);
  return { first, second, skipped: resolveSearch(active), ash: land(negated, 'なし') };
}
