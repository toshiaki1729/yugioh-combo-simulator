import { expect } from 'vitest';
import { queryResponseEligibility, type EffectDefinition, type GameState } from '../../src/core';
import { answerMoveDraft, commitBookDraft, listBookResponsePoints, listWarnedResponsePoints, readMoveDraft,
  startWindowForkDraft, type BookEditor, type MoveDraft, type WarnedResponsePoint } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { respond } from '../core/helpers/handTrapScene';
import { inspectAction } from './chainScene';
import { select } from './draftScene';
import { commitDraft, question } from './windowForkScene';

const verdicts = { Y: 'can', N: 'cannot', '?': 'undecidable' } as const;
type Expected = keyof typeof verdicts;

// T1-W23/W62 では先頭の個体は保護されている。対象がなければ不適切な個体を渡して拒否を確かめる。
function getResponseTarget(state: GameState, definition: EffectDefinition) {
  if (!definition.clauses.some(row => row.choices.some(choice => choice.kind === 'targets'))) return;
  return state.cards.find(row => row.location.zone === 'monster' && row.location.slot === 0)
    ?? state.cards[0];
}

export function checkClosedWindow(editor: BookEditor, index: number, cards: number[],
  warnings?: WarnedResponsePoint[][]) {
  const { actions, state, catalog, getCard } = editor.session;
  const nodeId = actions[index].nodeIds.at(-1)!;
  const after = actions[index + 1]?.before ?? state;
  const point = { branch: editor.ref, nodeId, windowId: after.window?.id ?? 'window:absent',
    firstPlayer: 'self', description: '', branchTiming: '' } as const;
  expect(valueOf(listBookResponsePoints(editor)).some(entry => entry.nodeId === nodeId)).toBe(false);
  const lists = warnings ?? [valueOf(listWarnedResponsePoints(editor.book, editor.ref, cards, catalog, getCard))];
  for (const list of lists) expect(list.some(entry => entry.nodeId === nodeId)).toBe(false);
  for (const warned of [cards, []]) expect(startWindowForkDraft(editor, point, warned).ok).toBe(false);
  const before = structuredClone(after);
  const code = after.window ? 'trigger-order-invalid' : 'window-mismatch';
  const window = after.window ?? { kind: 'afterProcedure', id: point.windowId } as const;
  for (const cid of cards) {
    const definition = catalog.cards.find(card => card.konamiId === cid)!.effects[0];
    const target = getResponseTarget(after, definition);
    expect(queryResponseEligibility(after, window, definition, catalog, { player: 'opponent' }))
      .toMatchObject({ kind: 'cannot', code });
    expect(respond(after, definition, catalog, target)).toMatchObject({ ok: false, diagnostic: { code } });
  }
  expect(after).toEqual(before);
}

function checkManual(editor: BookEditor, draft: MoveDraft, konamiId: number, reasonCode?: string) {
  const action = inspectAction(editor.session, draft.request, input => {
    switch (input.kind) {
      case 'declareName': return { kind: 'name', konamiId };
      case 'effect': return select('manual');
      case 'option': return select('sendToGraveyard');
      case 'slot': return select(input.candidates[0].id);
      case 'position': return select('spellTrap');
      case 'manualClause': return select('finish');
      case 'manualNotes': return { kind: 'notes', notes: { playerChoice: String(konamiId), evidenceNote: String(konamiId) } };
    }
  });
  if (reasonCode === 'monster-response-forbidden') {
    const refusal = { kind: 'refusal', diagnostic: { code: reasonCode }, preview: { operations: [] } };
    expect(action.read).toMatchObject(refusal);
    expect(commitBookDraft(editor, action.draft)).toMatchObject(refusal);
    return;
  }
  const manual = commitDraft(editor, action.draft);
  expect(manual.session.nodes.at(-1)).toMatchObject({
    executable: { actor: 'opponent', processing: { mode: 'manual' },
      lifecycle: { kind: 'activate', link: { effect: { kind: 'playerDescribed', konamiId } } } },
    historical: { labels: expect.arrayContaining(['手動処理']),
      judgment: { status: '自動判定未対応', finding: { code: 'description-processed' } } },
  });
}

function checkDraft(editor: BookEditor, draft: MoveDraft, konamiId: number,
  expected: Expected, code: string) {
  const chosen = answerMoveDraft(draft, { kind: 'name', konamiId });
  const effects = question(editor, chosen);
  expect(effects.kind).toBe('effect');
  expect(effects.candidates.map(candidate => candidate.id)).toContain('manual');
  const defined = effects.candidates.find(candidate => candidate.effect?.konamiId === konamiId);
  if (!defined) throw Error('Missing defined response for ' + konamiId);
  if (expected === 'N') {
    expect(defined.diagnostic?.code).toBe(code);
    const blocked = answerMoveDraft(chosen, select(defined.id));
    const refusal = { kind: 'refusal', diagnostic: { code }, preview: { operations: [] } };
    expect(readMoveDraft(editor.session, blocked)).toMatchObject(refusal);
    expect(commitBookDraft(editor, blocked)).toMatchObject(refusal);
    return;
  }
  expect(defined.diagnostic).toBeUndefined();
  if (expected === '?') expect(defined.finding?.code).toBe(code);
  const action = inspectAction(editor.session, draft.request, input => {
    if (input.kind === 'declareName') return { kind: 'name', konamiId };
    if (input.kind === 'effect') return select(defined.id);
    if (input.kind === 'slot' || input.kind === 'targets') {
      return select(input.candidates.find(candidate => !candidate.diagnostic && candidate.match !== 'doesNotMatch')!.id);
    }
  });
  expect(action.read.kind).toBe('complete');
  const result = commitDraft(editor, action.draft);
  const status = expected === 'Y' ? '合法' : '情報不足';
  expect(result.session.nodes.slice(editor.session.nodes.length)).toMatchObject([{
    executable: { actor: 'opponent', processing: { mode: 'automatic' },
      lifecycle: { kind: 'activate', respondsTo: editor.session.state.window, link: { effect: { konamiId } } } },
    historical: { judgment: { status, finding: { code: expected === 'Y' ? 'binding-complete' : code } } },
  }]);
}

export function checkTrialResponse(editor: BookEditor, nodeId: string, konamiId: number,
  expected: Expected, reasonCode?: string, warnings?: WarnedResponsePoint[]) {
  const { catalog, getCard } = editor.session;
  const points = warnings ?? valueOf(listWarnedResponsePoints(editor.book, editor.ref, [konamiId], catalog, getCard));
  const point = points.find(row => row.nodeId === nodeId);
  if (!point) throw Error('Missing response window after ' + nodeId);
  const kind = verdicts[expected];
  expect(point).toMatchObject({ marked: expected === 'Y', cards: [{ konamiId, kind }] });
  const card = catalog.cards.find(row => row.konamiId === konamiId)!;
  const definition = card.effects[0];
  const { code } = point.cards[0].effects[0];
  if (reasonCode) expect(code).toBe(reasonCode);
  for (const isWarned of [true, false]) {
    const fork = valueOf(startWindowForkDraft(editor, point, isWarned ? [konamiId] : []));
    const { state } = fork.editor.session;
    const before = structuredClone(state);
    const answer = queryResponseEligibility(state, state.window!, definition, catalog, { player: 'opponent' });
    expect(answer).toMatchObject({ kind, code });
    if (expected === '?') expect(answer.missingFacts.map(fact => fact.code)).toContain(code);
    const picker = question(fork.editor, fork.draft, name => catalog.cards.filter(row => row.name === name));
    expect(picker.cardGroups!.at(-1)?.label).toBe('名前で探す');
    expect(picker.search!(card.name).map(candidate => candidate.konamiId)).toContain(konamiId);
    const groups = picker.cardGroups!.filter(group => group.candidates.some(row => row.konamiId === konamiId));
    const unwarned = { Y: ['定義のある誘発'], N: [], '?': ['確かめられない誘発'] };
    expect(groups.map(group => group.label)).toEqual(isWarned ? ['警戒している誘発'] : unwarned[expected]);
    if (!isWarned && expected === '?') {
      expect(groups[0].candidates.find(row => row.konamiId === konamiId)?.finding?.code).toBe(code);
    }
    const target = getResponseTarget(state, definition);
    const direct = respond(state, definition, catalog, target);
    if (expected === 'N') expect(direct).toMatchObject({ ok: false, diagnostic: { code } });
    else expect(direct).toMatchObject({ ok: true, judgment: {
      status: expected === 'Y' ? '合法' : '情報不足', finding: { code: expected === 'Y' ? 'binding-complete' : code },
    } });
    checkDraft(fork.editor, fork.draft, konamiId, expected, code);
    if (expected !== 'Y' && !isWarned) checkManual(fork.editor, fork.draft, konamiId, reasonCode);
    expect(state).toEqual(before);
  }
}
