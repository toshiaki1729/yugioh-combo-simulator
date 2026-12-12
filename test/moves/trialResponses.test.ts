import { beforeAll, expect, it } from 'vitest';
import { queryResponseEligibility } from '../../src/core';
import { commitBookDraft, listBookResponsePoints, listWarnedResponsePoints, startWindowForkDraft,
  type BookEditor, type WarnedResponsePoint } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { respond } from '../core/helpers/handTrapScene';
import { beast } from '../fixtures/routes/artmageScenario';
import { rows } from '../fixtures/trials/caseList';
import { runMedius } from '../fixtures/trials/medius';
import { ash, impermanence, ogre } from '../fixtures/trials/trialBook';
import { inspectAction } from './chainScene';
import { select } from './draftScene';
import { instance } from './routeChoices';
import { checkTrialResponse } from './trialResponses';

const cards = [ash, impermanence, ogre];
const paths = new Map<string, { editor: BookEditor; index: number; warnings: WarnedResponsePoint[][] }>();

beforeAll(() => {
  const trial = runMedius();
  function indexPath(editor: BookEditor, tip: string) {
    const { actions, catalog, getCard } = editor.session;
    const warnings = cards.map(cid =>
      valueOf(listWarnedResponsePoints(editor.book, editor.ref, [cid], catalog, getCard)));
    let id = tip;
    for (let index = actions.length - 1; index >= 0; index--) {
      const step = rows.find(row => row.id === id)!;
      const window = step.id.replace('-S', '-W');
      if (!paths.has(window)) paths.set(window, { editor, index, warnings });
      id = step.prerequisites[0];
    }
    expect(id).toBeUndefined();
  }
  indexPath(trial.baseline, 'T1-S23');
  indexPath(trial.ash, 'T1-S41');
  indexPath(trial.impermanence, 'T1-S42');
  indexPath(trial.spent, 'T1-S39');
  indexPath(trial.ogre, 'T1-S62');
}, 20000);

// W02 は Q01、W49 は直前の効果が手動の対照。解決中・誘発の順序指定中の空白も照合する。
const controls = ['T1-W02', 'T1-W25', 'T1-W28', 'T1-W31', 'T1-W33', 'T1-W34', 'T1-W36', 'T1-W38', 'T1-W49'];
const windows = rows.filter(row => (['T127', 'T129'].includes(row.owner) && row.id.includes('-W'))
  || controls.includes(row.id));
const checks = windows.flatMap(row => row.expected === 'X' ? [{ ...row, position: -1, cid: 'closed' }]
  : cards.map((cid, position) => ({ ...row, position, cid: String(cid) })));

it.each(checks)('$owner $id $cid agrees across marks, groups, drafts and direct commits ($expected)', row => {
  const { editor, index, warnings } = paths.get(row.id)!;
  const { actions, state } = editor.session;
  const nodeId = actions[index].nodeIds.at(-1)!;
  if (row.expected === 'X') {
    const after = actions[index + 1]?.before ?? state;
    const point = { branch: editor.ref, nodeId, windowId: after.window?.id ?? 'window:absent',
      description: '', branchTiming: '' } as const;
    expect(valueOf(listBookResponsePoints(editor)).some(entry => entry.nodeId === nodeId)).toBe(false);
    for (const list of warnings) expect(list.some(entry => entry.nodeId === nodeId)).toBe(false);
    for (const warned of [cards, []]) expect(startWindowForkDraft(editor, point, warned).ok).toBe(false);
    const { catalog } = editor.session;
    const before = structuredClone(after);
    for (const cid of cards) {
      const definition = catalog.cards.find(card => card.konamiId === cid)!.effects[0];
      const target = cid === impermanence
        ? after.cards.find(card => card.location.zone === 'monster') ?? after.cards[0] : undefined;
      if (after.window) {
        expect(queryResponseEligibility(after, after.window, definition, catalog, { player: 'opponent' }))
          .toMatchObject({ kind: 'cannot', code: 'trigger-order-invalid' });
      }
      const code = after.window ? 'trigger-order-invalid' : 'window-mismatch';
      expect(respond(after, definition, catalog, target)).toMatchObject({ ok: false, diagnostic: { code } });
    }
    expect(after).toEqual(before);
    return;
  }
  expect(row.expected).toMatch(/^[YN?]{3}$/);
  const expected = row.expected[row.position] as 'Y' | 'N' | '?';
  const reason = row.id === 'T1-W01' && expected === 'N' ? 'effect-timing-invalid' : undefined;
  checkTrialResponse(editor, nodeId, cards[row.position], expected, reason, warnings[row.position]);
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
  const point = warnings[cards.indexOf(impermanence)].find(row => row.nodeId === nodeId)!;
  const original = JSON.stringify(editor.book);
  const fork = valueOf(startWindowForkDraft(editor, point, cards));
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
