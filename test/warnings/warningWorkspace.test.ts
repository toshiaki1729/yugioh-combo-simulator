import { expect, it } from 'vitest';
import {
  getDeckWarnings, getSelectedEnvironment, initialWarningWorkspace, listWarningRows, reduceWarnings,
  type WarningAction, type WarningWorkspace,
} from '../../src/ui/deck/warningWorkspace';

const ash = 12950, impermanence = 13631, veiler = 8933, ogre = 11708, maxx = 9455;

function apply(workspace: WarningWorkspace, ...actions: WarningAction[]) {
  return actions.reduce((current, action) => {
    const changed = reduceWarnings(current, action);
    if (!changed.ok) throw Error(changed.problem);
    return changed.value;
  }, workspace);
}

// S19: 同じ環境を使う 2 つのデッキの設定。一方だけ泡影を外し、うさぎを足す。
function setUpTwoDecks() {
  const created = apply(initialWarningWorkspace,
    { type: 'createEnvironment', deckId: 'first', id: 'md', name: ' MD ランクマッチ ' },
    ...[ash, impermanence, veiler].map(konamiId =>
      ({ type: 'setEnvironmentCard', id: 'md', konamiId, isWarned: true }) as const),
    { type: 'selectEnvironment', deckId: 'second', id: 'md' });
  return apply(created,
    { type: 'setDeckCard', deckId: 'first', konamiId: impermanence, isWarned: false },
    { type: 'setDeckCard', deckId: 'first', konamiId: ogre, isWarned: true });
}

it('keeps the second deck setting unaffected by the first deck’s own changes (S19, wiring model)', () => {
  const workspace = setUpTwoDecks();
  expect(getSelectedEnvironment(workspace, 'first')?.name).toBe('MD ランクマッチ');
  expect(getDeckWarnings(workspace, 'first')).toEqual([ash, veiler, ogre]);
  expect(getDeckWarnings(workspace, 'second')).toEqual([ash, impermanence, veiler]);
  expect(listWarningRows(workspace, 'first').map(row => [row.konamiId, row.kind])).toEqual([
    [ash, 'inherited'], [impermanence, 'removed'], [veiler, 'inherited'], [ogre, 'added']]);
  expect(listWarningRows(workspace, 'second').map(row => row.kind))
    .toEqual(['inherited', 'inherited', 'inherited']);

  // 環境の変更は両方のデッキに効く。デッキ自身の解除・追加はそのまま。
  const edited = apply(workspace,
    { type: 'setEnvironmentCard', id: 'md', konamiId: maxx, isWarned: true },
    { type: 'setEnvironmentCard', id: 'md', konamiId: ash, isWarned: false });
  expect(getDeckWarnings(edited, 'first')).toEqual([veiler, maxx, ogre]);
  expect(getDeckWarnings(edited, 'second')).toEqual([impermanence, veiler, maxx]);
});

it('undoes a deck’s own change, and keeps overrides after the environment is deleted', () => {
  const workspace = setUpTwoDecks();
  const undone = apply(workspace, { type: 'resetDeckCard', deckId: 'first', konamiId: impermanence },
    { type: 'resetDeckCard', deckId: 'first', konamiId: ogre });
  expect(getDeckWarnings(undone, 'first')).toEqual([ash, impermanence, veiler]);
  expect(listWarningRows(undone, 'first').every(row => row.kind === 'inherited')).toBe(true);

  const deleted = apply(workspace, { type: 'deleteEnvironment', id: 'md' });
  expect(deleted.environments).toEqual([]);
  expect(getSelectedEnvironment(deleted, 'first')).toBeUndefined();
  expect(getDeckWarnings(deleted, 'first')).toEqual([ogre]);
  expect(getDeckWarnings(deleted, 'second')).toEqual([]);
  // 選んでいる環境に無い解除も、取り消せるように一覧に残す。
  expect(listWarningRows(deleted, 'first').map(row => [row.key, row.kind])).toEqual([
    [`addition:${ogre}`, 'added'], [`removal:${impermanence}`, 'removedOnly']]);
});

it('renames, refuses blank names with a reason and returns the same workspace for no change', () => {
  const workspace = setUpTwoDecks();
  const renamed = apply(workspace, { type: 'renameEnvironment', id: 'md', name: '大会' });
  expect(getSelectedEnvironment(renamed, 'second')?.name).toBe('大会');
  expect(reduceWarnings(workspace, { type: 'renameEnvironment', id: 'md', name: ' ' }))
    .toEqual({ ok: false, problem: '環境の名前を入力してください。' });
  expect(reduceWarnings(workspace,
    { type: 'createEnvironment', deckId: 'first', id: 'other', name: '' })).toMatchObject({ ok: false });
  for (const action of [
    { type: 'renameEnvironment', id: 'md', name: 'MD ランクマッチ' },
    { type: 'setEnvironmentCard', id: 'md', konamiId: ash, isWarned: true },
    { type: 'setDeckCard', deckId: 'first', konamiId: ogre, isWarned: true },
    { type: 'resetDeckCard', deckId: 'second', konamiId: ash },
    { type: 'setEnvironmentCard', id: 'missing', konamiId: ash, isWarned: true },
  ] satisfies WarningAction[]) {
    expect(reduceWarnings(workspace, action)).toEqual({ ok: true, value: workspace });
  }
});

it('starts a deck without a setting at 「環境なし」 with no warnings', () => {
  expect(getDeckWarnings(initialWarningWorkspace, 'deck')).toEqual([]);
  expect(listWarningRows(initialWarningWorkspace, 'deck')).toEqual([]);
  const selected = apply(initialWarningWorkspace,
    { type: 'createEnvironment', deckId: 'other', id: 'md', name: 'MD' },
    { type: 'selectEnvironment', deckId: 'deck', id: 'md' },
    { type: 'selectEnvironment', deckId: 'deck', id: null });
  expect(getSelectedEnvironment(selected, 'deck')).toBeUndefined();
  expect(getSelectedEnvironment(selected, 'other')?.id).toBe('md');
});
