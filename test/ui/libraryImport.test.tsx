import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  exportLibrary, libraryMessages, readLibrary, recordKey, type LibraryRecords,
} from '../../src/library';
import { editorMessages } from '../../src/ui/editorMessages';
import { importMessages as words } from '../../src/ui/library/importMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { tabUntil } from '../routeScreen';
import { card, owner, pause, prepareDamage, prepareEditor } from './recoveryScene';
import { selectFile } from './saveWalkthroughFiles';

const keyboardTimeout = 30_000;

function backup(records: LibraryRecords) {
  const encoded = valueOf(exportLibrary(records, { appVersion: 'test', exportedAt: 'now' }));
  return new File([encoded], 'backup.json', { type: 'application/json' });
}

async function preview(user: UserEvent, file: File) {
  const input = await selectFile(user, file);
  const group = within(await screen.findByRole('group', { name: words.preview(file.name) }));
  expect(group.getByRole('button', { name: 'やめる' })).toHaveFocus();
  return { input, group };
}

it('reports file and format errors at the input, then allows cancellation without a write', async () => {
  const { base, mount, user, read, submitted } = await prepareEditor();
  mount();
  const file = backup(base.records);
  vi.spyOn(file, 'text').mockRejectedValueOnce(new Error('unavailable'));
  const input = await selectFile(user, file);
  const nearby = within(input.closest('.ImportLibrary') as HTMLElement);
  expect(await nearby.findByRole('alert')).toHaveTextContent(words.failed);
  await selectFile(user, new File(['{"version":"unknown"}'], 'wrong.json'));
  expect(nearby.getByRole('alert')).toHaveTextContent(libraryMessages['unknown-envelope-version']);
  const { group } = await preview(user, file);
  expect(nearby.queryByRole('alert')).toBeNull();
  expect(group.getByText('デッキ「試験用」 保存済み')).toBeVisible();
  expect(group.queryByRole('radio')).toBeNull();
  await user.keyboard('{Enter}');
  expect(input).toHaveFocus();
  expect(nearby.queryByRole('group')).toBeNull();
  expect(await read()).toEqual(base);
  expect(submitted()).toEqual(['tab-1']);
}, keyboardTimeout);

it('requires a collision decision and skips a different deck without changing its route', async () => {
  const { base, mount, user, read, submitted, withSize } = await prepareEditor();
  mount();
  const { input, group } = await preview(user, backup(withSize(42)));
  const choices = group.getAllByRole('radio');
  expect(choices).toHaveLength(4);
  for (const choice of choices) expect(choice).not.toBeChecked();
  await tabUntil(user, words.confirm);
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('alert')).toHaveTextContent(libraryMessages['import-decision-required']);
  expect(await read()).toEqual(base);
  await tabUntil(user, 'やめる', true);
  for (const item of ['デッキ「試験用」', 'ルート「展開」']) {
    const skip = group.getByRole('radio', { name: words.choice(libraryMessages.skip, item) });
    await user.keyboard('{Tab}{ArrowRight}');
    expect(skip).toHaveFocus();
    expect(skip).toBeChecked();
  }
  await user.keyboard('{Tab}{Enter}');
  expect(await screen.findByText(words.unchanged)).toBeVisible();
  expect(input).toHaveFocus();
  expect(await read()).toEqual(base);
  expect(submitted()).toEqual(['tab-1']);
}, keyboardTimeout);

it('imports a healthy route as an editable copy and preserves every damaged byte', async () => {
  const { base, before, mount, user, read } = await prepareDamage(false);
  mount();
  const { group } = await preview(user, backup(base.records));
  expect(group.getByText('デッキ「試験用」 保存済み')).toBeVisible();
  const copy = group.getByRole('radio', { name: 'コピーとして読み込む（ルート「展開」）' });
  expect(copy).not.toBeChecked();
  await user.keyboard('{Tab} ');
  expect(copy).toHaveFocus();
  expect(copy).toBeChecked();
  await user.keyboard('{Tab}{Enter}');
  expect(await screen.findByText(words.imported)).toBeVisible();
  const imported = await read();
  expect(imported.records).toMatchObject(before.records);
  expect(imported.records[card]).toBe(' { ');
  const library = readLibrary(imported.records);
  expect(library.routes).toHaveLength(2);
  expect(library.lockedRoutes?.has('route')).toBe(true);
  const copyId = imported.selection.routeId!;
  expect(copyId).not.toBe('route');
  expect(imported.records[recordKey('card', copyId, '90001')]).toBe(base.records[card]);
  expect(library.routes.find(route => route.id === copyId)?.book.damage).toBeUndefined();
  await tabUntil(user, '名前を変える（無誘発ルート）');
  await user.keyboard('{Enter}');
  expect(screen.getByRole('textbox', { name: '枝の名前' })).toHaveFocus();
  await user.keyboard('復元した枝{Enter}');
  expect(await screen.findByRole('heading', { name: '復元した枝' })).toBeVisible();
  const edited = await read();
  expect(edited.records).toMatchObject(before.records);
  expect(edited.records[recordKey('route', copyId)])
    .not.toBe(imported.records[recordKey('route', copyId)]);
}, keyboardTimeout);

it('ignores a file read started before recovery, even if it ends after the new snapshot', async () => {
  const { base, mount, user, read, remote, confirmRecovery } = await prepareDamage();
  const file = backup(base.records);
  const pending = pause();
  const text = await file.text();
  const open = vi.spyOn(file, 'text').mockImplementation(async () => {
    await pending.wait;
    return text;
  });
  mount();
  const input = await selectFile(user, file);
  expect(open).toHaveBeenCalledOnce();
  await confirmRecovery();
  expect(await screen.findByText(editorMessages.winnerLoaded)).toHaveFocus();
  await pending.release();
  expect(screen.queryByRole('group', { name: words.preview(file.name) })).toBeNull();
  expect(screen.queryByText(words.stale)).toBeNull();
  expect(await screen.findByLabelText(words.file)).toBeEnabled();
  expect(input).not.toHaveFocus();
  expect((await read()).records).toEqual((await remote.read(owner)).image.records);
}, keyboardTimeout);
