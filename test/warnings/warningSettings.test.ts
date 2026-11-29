import { expect, it } from 'vitest';
import { createDeckWarningSetting, createWarningEnvironment, decodeDeckWarningSetting,
  decodeWarningEnvironment, deleteWarningEnvironment, getEffectiveWarnings, renameWarningEnvironment,
  resetDeckWarning, selectWarningEnvironment, setDeckWarning, setEnvironmentWarning } from '../../src/warnings';
import { valueOf } from '../core/helpers/branchRoute';

const ash = 12950, impermanence = 13631, veiler = 8933, ogre = 11708, maxx = 9455;
const empty = createDeckWarningSetting();
const md = valueOf(createWarningEnvironment('md', 'MD ランクマッチ'));

it('keeps two decks independent through an environment edit and deletion (S19)', () => {
  const environment = [ash, impermanence, veiler].reduce((current, id) =>
    valueOf(setEnvironmentWarning(current, id, true)), md);
  const decks = [environment];
  const second = selectWarningEnvironment(empty, environment);
  const removed = valueOf(setDeckWarning(second, decks, impermanence, false));
  const first = valueOf(setDeckWarning(removed, decks, ogre, true));
  expect(first).toEqual({ environmentId: 'md', additions: [ogre], removals: [impermanence] });
  expect(getEffectiveWarnings(first, decks)).toEqual([ash, veiler, ogre]);
  expect(getEffectiveWarnings(second, decks)).toEqual([ash, impermanence, veiler]);

  const updated = [valueOf(setEnvironmentWarning(environment, maxx, true))];
  expect(getEffectiveWarnings(first, updated)).toEqual([ash, veiler, maxx, ogre]);
  expect(getEffectiveWarnings(second, updated)).toEqual([ash, impermanence, veiler, maxx]);
  const deleted = deleteWarningEnvironment(updated, { first, second, other: empty }, md.id);
  expect(deleted.environments).toEqual([]);
  expect(deleted.decks.first).toEqual({ ...first, environmentId: null });
  expect(getEffectiveWarnings(deleted.decks.first, deleted.environments)).toEqual([ogre]);
  expect(getEffectiveWarnings(deleted.decks.second, deleted.environments)).toEqual([]);
  expect(deleted.decks.other).toBe(empty);
});

it('normalises redundant deck edits and retains overrides across environment switches', () => {
  const environment = valueOf(setEnvironmentWarning(md, ash, true));
  const other = valueOf(setEnvironmentWarning(valueOf(createWarningEnvironment('other', '大会')), ogre, true));
  const shared = [environment, other];
  const initial = selectWarningEnvironment(empty, environment);
  expect(valueOf(setDeckWarning(initial, shared, ash, true))).toBe(initial);
  expect(valueOf(setDeckWarning(initial, shared, ogre, false))).toBe(initial);
  const added = valueOf(setDeckWarning(initial, shared, ogre, true));
  const overrides = valueOf(setDeckWarning(added, shared, ash, false));
  expect(valueOf(setDeckWarning(added, shared, ogre, false))).toEqual(initial);
  expect(valueOf(setDeckWarning(overrides, shared, ash, true))).toEqual(added);
  const switched = selectWarningEnvironment(overrides, other);
  expect(getEffectiveWarnings(switched, shared)).toEqual([ogre]);
  expect(selectWarningEnvironment(switched, environment)).toEqual(overrides);
  expect(valueOf(decodeDeckWarningSetting(JSON.parse(JSON.stringify(switched))))).toEqual(switched);
  expect(getEffectiveWarnings(switched, [environment])).toEqual([ogre]);
});

it('revises and round-trips an environment only when its name or membership changes', () => {
  const renamed = valueOf(renameWarningEnvironment(md, '大会'));
  const added = valueOf(setEnvironmentWarning(renamed, ash, true));
  expect(valueOf(setEnvironmentWarning(added, ash, true))).toBe(added);
  expect(valueOf(renameWarningEnvironment(added, added.name))).toBe(added);
  expect(valueOf(decodeWarningEnvironment(JSON.parse(JSON.stringify(added))))).toEqual(added);
  const removed = valueOf(setEnvironmentWarning(added, ash, false));
  expect(removed).toEqual({ ...md, name: '大会', revision: 4 });
  expect(valueOf(setEnvironmentWarning(removed, ash, false))).toBe(removed);
  expect(md).toEqual({ id: 'md', name: 'MD ランクマッチ', revision: 1, cardIds: [] });
});

it('rejects malformed records, conflicting overrides and invalid edits with field diagnostics', () => {
  for (const [raw, code, path] of [
    [null, 'invalid-object', ['environment']], [{ ...md, id: '' }, 'blank-description', ['id']],
    [{ ...md, name: ' ' }, 'blank-description', ['name']], [{ ...md, revision: -1 }, 'invalid-integer', ['revision']],
    [{ ...md, cardIds: {} }, 'invalid-array', ['cardIds']], [{ ...md, cardIds: [2.5] }, 'invalid-integer', ['cardIds', 0]],
    [{ ...md, cardIds: [1, 1] }, 'duplicate-id', ['cardIds', 1]],
  ]) expect(decodeWarningEnvironment(raw)).toMatchObject({ ok: false, diagnostic: { code, path } });
  for (const [raw, code] of [[[], 'invalid-object'], [{ ...empty, environmentId: '' }, 'invalid-string'],
    [{ ...empty, additions: [0] }, 'invalid-integer'], [{ ...empty, removals: false }, 'invalid-array'],
    [{ ...empty, additions: [1], removals: [1] }, 'duplicate-id']]) {
    expect(decodeDeckWarningSetting(raw)).toMatchObject({ ok: false, diagnostic: { code } });
  }
  expect(renameWarningEnvironment(md, ' ')).toMatchObject({ ok: false, diagnostic: { code: 'blank-description' } });
  expect(createWarningEnvironment('', '大会').ok).toBe(false);
  expect(setEnvironmentWarning(md, -1, true).ok).toBe(false);
  expect(setDeckWarning(empty, [md], NaN, false).ok).toBe(false);
});

it('resets a deck override without adding the opposite one, also after an environment switch', () => {
  const environment = valueOf(setEnvironmentWarning(md, ash, true));
  const other = valueOf(createWarningEnvironment('other', '大会'));
  const shared = [environment, other];
  const selected = selectWarningEnvironment(empty, environment);
  const changed = valueOf(setDeckWarning(valueOf(setDeckWarning(selected, shared, ash, false)), shared, ogre, true));
  expect(resetDeckWarning(changed, ash)).toEqual({ environmentId: 'md', additions: [ogre], removals: [] });
  expect(resetDeckWarning(changed, ogre)).toEqual({ environmentId: 'md', additions: [], removals: [ash] });
  expect(resetDeckWarning(changed, veiler)).toBe(changed);
  // 別の環境では効かない解除も、追加に変えずに消す。
  const switched = selectWarningEnvironment(changed, other);
  expect(getEffectiveWarnings(resetDeckWarning(switched, ash), shared)).toEqual([ogre]);
  expect(resetDeckWarning(switched, ash).additions).toEqual([ogre]);
});
