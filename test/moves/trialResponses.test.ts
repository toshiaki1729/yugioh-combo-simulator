import { beforeAll, expect, it } from 'vitest';
import { commitBookDraft, listBookResponsePoints, listWarnedResponsePoints, startWindowForkDraft,
  type BookEditor, type WarnedResponsePoint } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { respond } from '../core/helpers/handTrapScene';
import { academy, beast, fineMelt, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { runPriorityControl } from '../fixtures/trials/afterChain';
import { rows } from '../fixtures/trials/caseList';
import { runMedius } from '../fixtures/trials/medius';
import { activateTerminus, runTerminus } from '../fixtures/trials/terminus';
import { ash, describe, droll, findCard, impermanence, nervedo, ogre, openTrial, ordinary,
  prohibiting, resolution, terminus, veiler, vidrium } from '../fixtures/trials/trialBook';
import { activateSearch, placeAndDestroy, runVidrium } from '../fixtures/trials/vidrium';
import { activateResponse, checkLanding, playBook } from './windowForkScene';
import { inspectAction } from './chainScene';
import { select } from './draftScene';
import { instance } from './routeChoices';
import { checkClosedWindow, checkTrialResponse } from './trialResponses';

const mediusResponses = [ash, impermanence, ogre];
const searchResponses = [ash, droll];
const vidriumResponses = [ash, impermanence, veiler];
const paths = new Map<string, { editor: BookEditor; index: number; warnings: WarnedResponsePoint[][] }>();

function getResponses(id: string) {
  if (id.startsWith('T3-')) return vidriumResponses;
  return id.startsWith('T2-') ? searchResponses : mediusResponses;
}

function indexPath(editor: BookEditor, tip: string, ...alternateTips: string[]) {
  const { actions, catalog, getCard } = editor.session;
  const warnings = getResponses(tip).map(cid =>
    valueOf(listWarnedResponsePoints(editor.book, editor.ref, [cid], catalog, getCard)));
  for (let id of [tip, ...alternateTips]) {
    for (let index = actions.length - 1; index >= 0; index--) {
      const step = rows.find(row => row.id === id)!;
      const window = step.id.replace('-S', '-W');
      if (!paths.has(window)) paths.set(window, { editor, index, warnings });
      id = step.prerequisites[0];
    }
    expect(id).toBeUndefined();
  }
}

beforeAll(() => {
  const trial = runMedius();
  indexPath(trial.baseline, 'T1-S23');
  indexPath(trial.ash, 'T1-S41');
  indexPath(trial.impermanence, 'T1-S42');
  indexPath(trial.spent, 'T1-S39');
  indexPath(trial.ogre, 'T1-S62');
  indexPath(trial.defined, 'T1-S63');
}, 20000);

beforeAll(() => {
  const { first, second, skipped, ash } = runTerminus();
  indexPath(first.baseline, 'T2-S08');
  indexPath(second.baseline, 'T2-S15');
  indexPath(ash, 'T2-S18', 'T2-S46');
  indexPath(first.droll, 'T2-S26', 'T2-S47');
  indexPath(second.droll, 'T2-S34', 'T2-S48');
  indexPath(skipped, 'T2-S35');
  const { ended, chained } = runPriorityControl(ordinary);
  indexPath(ended, 'T2-S37');
  indexPath(chained!, 'T2-S39');
  indexPath(runPriorityControl(prohibiting).ended, 'T2-S41');
}, 20000);

beforeAll(() => {
  const trial = runVidrium();
  indexPath(trial.hand, 'T3-S03');
  indexPath(trial.field, 'T3-S14');
  indexPath(trial.reverse, 'T3-S18');
  indexPath(trial.impermanence, 'T3-S21');
  indexPath(trial.veiler, 'T3-S24', 'T3-S40');
  indexPath(trial.ash, 'T3-S28');
  indexPath(trial.earlyAsh, 'T3-S36');
  indexPath(trial.missed, 'T3-S31', 'T3-S39');
}, 20000);

// 発動自体を拒否する T1-W40、T2-W23–24、31–32、42–43 は各手の拒否と一緒に検証する。
const windows = rows.filter(row => row.id.includes('-W') && (
  row.trial === 'T1' ? row.id !== 'T1-W40' : row.expected !== 'X'));
const ashExclusions = rows.find(row => row.id === 'T1-Q02')!.prerequisites;
const drollControls = rows.find(row => row.id === 'T2-Q02')!.prerequisites;
const veilerControls = rows.find(row => row.id === 'T3-Q02')!.prerequisites;
const checks = windows.flatMap(row => row.expected === 'X' ? [{ ...row, position: -1, cid: 'closed' }]
  : getResponses(row.id).map((cid, position) => ({ ...row, position, cid: String(cid) })));

it.each(checks)('$owner $id $cid agrees across marks, groups, drafts and direct commits ($expected)', row => {
  const { editor, index, warnings } = paths.get(row.id)!;
  const cards = getResponses(row.id);
  if (row.expected === 'X') return checkClosedWindow(editor, index, cards, warnings);
  const nodeId = editor.session.actions[index].nodeIds.at(-1)!;
  const cid = cards[row.position];
  expect(row.expected).toMatch(row.trial === 'T2' ? /^[YN]{2}$/ : /^[YN?]{3}$/);
  const expected = row.expected[row.position] as 'Y' | 'N' | '?';
  if (cid === ash && ashExclusions.includes(row.id)) expect(expected, 'T1-Q02').toBe('N');
  if (cid === droll && drollControls.includes(row.id)) {
    const isEligible = ['T2-W02', 'T2-W09', 'T2-W36'].includes(row.id);
    expect(expected, 'T2-Q02').toBe(isEligible ? 'Y' : 'N');
  }
  if (cid === veiler && veilerControls.includes(row.id)) {
    expect(expected, 'T3-Q02').toBe(row.id === 'T3-W02' ? 'Y' : 'N');
  }
  let reason;
  if (row.id === 'T1-W01' && expected === 'N') reason = 'effect-timing-invalid';
  if (row.id === 'T2-W40') reason = 'monster-response-forbidden';
  checkTrialResponse(editor, nodeId, cid, expected, reason, warnings[row.position]);
});

it('T1-Q03 still refuses before placement when only the contract checks target availability', () => {
  // 同じ条件が通常の発動条件にもあるので、対照では取り決めにだけ残す。
  for (const id of ['T1-W26', 'T1-W29']) {
    const { editor, index } = paths.get(id)!;
    const { session } = editor;
    const cards = session.catalog.cards.map(card => card.konamiId !== impermanence ? card : {
      ...card, effects: card.effects.map(effect => ({ ...effect,
        conditions: effect.conditions.filter(condition => condition.kind !== 'targetAvailable'),
      })),
    });
    const control = { ...editor, session: { ...session, catalog: { ...session.catalog, cards } } };
    const nodeId = session.actions[index].nodeIds.at(-1)!;
    const isNegated = id === 'T1-W29';
    checkTrialResponse(control, nodeId, impermanence, isNegated ? 'N' : 'Y',
      isNegated ? 'activation-applicability-unmet' : undefined);
  }
});

it('T1-Q01 refuses a Deck target at Medius CL1 without placing Impermanence or publishing a fork', () => {
  const { editor, index, warnings } = paths.get('T1-W02')!;
  const nodeId = editor.session.actions[index].nodeIds.at(-1)!;
  const point = warnings[mediusResponses.indexOf(impermanence)].find(row => row.nodeId === nodeId)!;
  const original = JSON.stringify(editor.book);
  const fork = valueOf(startWindowForkDraft(editor, point, mediusResponses));
  const { session } = fork.editor;
  const { state, catalog } = session;
  const before = structuredClone(state);
  const target = state.cards.find(card => card.instanceId === instance(session, beast))!;
  expect(target.location.zone).toBe('deck');
  const action = inspectAction(session, fork.draft.request, input => {
    if (input.kind === 'declareName') return { kind: 'name', konamiId: impermanence };
    if (input.kind === 'slot') return select(input.candidates[0].id);
    if (input.kind === 'targets') return select(target.instanceId);
  });
  const diagnostic = { code: 'selector-mismatch' };
  expect(action.read).toMatchObject({ kind: 'refusal', diagnostic });
  expect(commitBookDraft(fork.editor, action.draft)).toMatchObject({ kind: 'refusal', diagnostic });
  const trap = catalog.cards.find(card => card.konamiId === impermanence)!;
  expect(respond(state, trap.effects[0], catalog, target)).toMatchObject({ ok: false, diagnostic });
  expect(state).toEqual(before);
  expect(JSON.stringify(editor.book)).toBe(original);
});

it.each([
  { id: 'T2-Q01', window: 'T2-W01', start: () =>
    activateTerminus(openTrial([terminus, academy, maecenas, fineMelt], [beast])) },
  { id: 'T3-Q04', window: 'T3-W08', start: () =>
    activateSearch(placeAndDestroy(openTrial([vidrium, maecenas, nervedo], [medius, beast]))) },
])('$id marks Ash at $window and accepts the fork before the search choice', ({ window, start }) => {
  const editor = start();
  const { actions, nodes } = editor.session;
  const last = nodes.at(-1)!.executable;
  expect(last.clauses.flatMap(row => row.choices)).toEqual([]);
  expect(rows.find(row => row.id === window)?.expected[0]).toBe('Y');
  checkTrialResponse(editor, last.id, ash, 'Y');
  if (window === 'T3-W08') {
    for (const index of [0, 2]) checkTrialResponse(editor, actions[index].nodeIds.at(-1)!, ash, 'N');
  }
});

it.each([
  { id: 'T2-S44–46 R08', cid: terminus, zone: 'graveyard' },
  { id: 'T3-S37–39 R05', cid: vidrium, zone: 'extra' },
])('$id also replays a defined Ash negating the original manual control', ({ cid, zone }) => {
  const isSpell = cid === terminus;
  const start = isSpell ? openTrial([terminus, academy, maecenas, fineMelt], [beast])
    : placeAndDestroy(openTrial([vidrium, maecenas, nervedo], [medius, beast]));
  const source = instance(start.session, cid);
  const active = describe(start, { kind: 'manualActivation', source, description: isSpell
    ? { domain: 'spellTrap', activation: 'sendToGraveyard' } : { domain: 'monster' } },
  String(cid), isSpell ? 'pass' : 'respond');
  const response = activateResponse(active, active.session.nodes.at(-1)!.executable.id, ash);
  expect(response.session.nodes.at(-1)!.historical.judgment.finding.code).toBe('responded-resolution-unknown');
  const closed = describe(playBook(response, resolution), resolution, '12950');
  const { session, book, ref } = closed;
  expect(findCard(closed, cid).location.zone).toBe(zone);
  expect(session.nodes.at(-2)!.executable.clauses).toMatchObject([{ status: 'skipped', operations: [] }]);
  const last = session.nodes.at(-1)!.executable.id;
  expect(valueOf(listBookResponsePoints(closed)).at(-1)?.nodeId).toBe(last);
  expect(valueOf(listWarnedResponsePoints(book, ref, [ash], session.catalog, session.getCard))
    .at(-1)?.nodeId).toBe(last);
  checkLanding(closed);
});
