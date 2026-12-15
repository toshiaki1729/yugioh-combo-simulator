import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import {
  exportLibrary, libraryMessages, parseLibraryExport, type LibraryRemote,
} from '../../src/library';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { setupClient } from '../library/syncScene';
import {
  button, card, chooseHand, deck, owner, pause, prepareDamage, prepareEditor, size,
} from './recoveryScene';

it.each(['offline', 'conflict'])(
  'C50 C54: a stale-library refusal adopts the other tab’s %s status with its value',
  async outcome => {
    const { store, remote, user, reach, mount, submitted, withSize, publishWinner } =
      await prepareEditor();
    mount();
    await screen.findByText(words.saved);
    expect(size()).toHaveValue(40);
    const other = setupClient(store, remote, 'other').client;
    await other.open(owner);
    const loaded = await other.loadWinner();
    if (loaded.kind !== 'loaded') throw new Error(loaded.code);
    if (outcome === 'offline') remote.next = 'offline';
    else await publishWinner();
    await other.save(loaded.snapshot, withSize(42), loaded.snapshot.selection);
    await other.whenIdle();
    other.close();
    const requests = outcome === 'offline' ? ['tab-1', 'other-1'] : ['tab-1', 'device', 'other-1'];
    expect(submitted()).toEqual(requests);
    await reach(size());
    await user.keyboard('{End}{Backspace}');
    expect(await screen.findByRole('alert')).toHaveTextContent('ライブラリが更新されたため');
    expect(size()).toHaveValue(42);
    expect(screen.queryByText(words.saved)).toBeNull();
    expect(submitted()).toEqual(requests);
    if (outcome === 'conflict') {
      expect(screen.getByText(`未保存（${words.conflict}）`)).toBeVisible();
      expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
      expect(button(words.loadWinner)).toBeEnabled();
      return;
    }
    expect(screen.getByText(`未保存（${words.reasons.offline}）`)).toBeVisible();
    const pending = pause();
    remote.wait = pending.wait;
    await reach(button(words.retry));
    await user.keyboard('{Enter}');
    expect(submitted()).toEqual([...requests, 'other-1']);
    expect(screen.queryByText(words.saved)).toBeNull();
    expect(size()).toHaveValue(42);
    await pending.release();
    expect(await screen.findByText(words.saved)).toBeVisible();
    expect(size()).toHaveValue(42);
    expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
    expect((await remote.read(owner)).image.records[deck]).toBe(withSize(42)[deck]);
    expect(submitted()).toEqual([...requests, 'other-1']);
  },
);

it.each(['success', 'failure'])(
  'locks the 42-card editor through recovery %s and accepts the next keyboard edit',
  async outcome => {
    const { store, client, remote, base, read, user, reach, mount, submitted, withSize,
      publishWinner, confirmRecovery } = await prepareEditor();
    await publishWinner();
    await client.save(base, withSize(42), base.selection);
    await client.whenIdle();
    const pending = pause();
    const before = await read();
    const attempt = vi.fn<NonNullable<LibraryRemote['read']>>(async account => {
      await pending.wait;
      return outcome === 'success' ? remote.read(account) : { kind: 'failed', code: 'offline' };
    });
    mount({ read: attempt, publish: remote.publish.bind(remote),
      isAcknowledged: remote.isAcknowledged.bind(remote) });
    await screen.findByRole('button', { name: words.exportCopy(1) });
    expect(size()).toHaveValue(42);
    expect(button(chooseHand)).toBeEnabled();
    await confirmRecovery();
    expect(await screen.findByText(words.loading)).toHaveFocus();
    expect(button(chooseHand)).toBeDisabled();
    expect(size()).toBeDisabled();
    expect(screen.getByRole('combobox', { name: words.route })).toBeDisabled();
    expect(button(words.exportCopy(1))).toBeDisabled();
    expect(button(words.loadWinner)).toBeDisabled();
    await user.tab();
    expect(button(chooseHand)).not.toHaveFocus();
    expect(attempt).toHaveBeenCalledOnce();
    expect(await read()).toEqual(before);
    expect(submitted()).toEqual(['tab-1', 'device', 'tab-2']);
    await pending.release();
    if (outcome === 'failure') {
      expect(await screen.findByRole('alert')).toHaveTextContent(words.winnerFailed + words.reasons.offline);
      expect(button(words.loadWinner)).toBeEnabled();
      expect(screen.queryByText(words.saved)).toBeNull();
      expect(await read()).toEqual(before);
      expect(size()).toHaveValue(42);
    } else {
      expect(await screen.findByText(words.winnerLoaded)).toHaveFocus();
      expect(screen.getByText(words.saved)).toBeVisible();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(size()).toHaveValue(41);
      expect((await read()).pending).toEqual([]);
    }
    expect(button(chooseHand)).toBeEnabled();
    expect(button(words.exportCopy(1))).toBeEnabled();
    await reach(size());
    await user.keyboard('{End}{Backspace}5');
    expect(size()).toHaveValue(45);
    const latest = (await read()).records[deck];
    expect(JSON.parse(latest).value.draft.partialMainSize).toBe(45);
    if (outcome === 'success') {
      expect(await screen.findByText(words.saved)).toBeVisible();
      expect((await remote.read(owner)).image.records[deck]).toBe(latest);
    } else {
      expect(screen.queryByText(words.saved)).toBeNull();
      expect((await remote.read(owner)).image.records[deck]).toBe(withSize(41)[deck]);
      expect((await store.listConflicts(owner)).some(copy => copy.records[deck] === latest)).toBe(true);
    }
  },
);

it('refuses deletion without a conflict and requires fresh confirmation after recovery', async () => {
  const { remote, store, before, read, reach, user, mount, confirmRecovery, submitted, deleteRoute } =
    await prepareDamage();
  let offline = true;
  const attempt = vi.fn<NonNullable<LibraryRemote['read']>>(async account =>
    offline ? { kind: 'failed', code: 'offline' } : remote.read(account));
  mount({ read: attempt, publish: remote.publish.bind(remote),
    isAcknowledged: remote.isAcknowledged.bind(remote) });
  await screen.findByRole('button', { name: words.exportHeld(1) });
  await deleteRoute();
  expect(await screen.findByRole('alert')).toHaveFocus();
  expect(screen.getByRole('alert')).toHaveTextContent(/変更 ID: tab-2.*削除できません/);
  expect(screen.queryByText(words.deleted)).toBeNull();
  expect(screen.queryByText(words.saved)).toBeNull();
  expect(screen.getByText(`未保存（${words.reasons.damaged}）`)).toBeVisible();
  expect(button(words.exportHeld(1))).toBeEnabled();
  expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
  expect(await read()).toEqual(before);
  await reach(button(words.loadWinner));
  await user.keyboard('{Enter}');
  expect(document.activeElement).toHaveAccessibleName('やめる');
  await user.keyboard('{Enter}');
  expect(button(words.loadWinner)).toHaveFocus();
  expect(attempt).not.toHaveBeenCalled();
  await confirmRecovery();
  expect(await screen.findByText(words.winnerFailed + words.reasons.offline)).toHaveFocus();
  expect(await read()).toEqual(before);
  expect(button(words.loadWinner)).toBeEnabled();
  offline = false;
  await confirmRecovery();
  expect(await screen.findByText(words.winnerLoaded)).toHaveFocus();
  expect(screen.queryByRole('group', { name: words.removeRoute })).toBeNull();
  expect(button(words.removeRoute)).toBeEnabled();
  expect((await read()).records[card]).toBe('{?');
  expect((await read()).pending).toEqual([]);
  expect((await store.listConflicts(owner))[0].records).toEqual(before.records);
  expect(submitted()).toEqual(['tab-1']);
  await deleteRoute();
  expect(await screen.findByText(words.deleted)).toBeVisible();
  expect(await screen.findByText(words.saved)).toBeVisible();
  expect((await remote.read(owner)).image.records[card]).toBeUndefined();
  expect((await store.listConflicts(owner))[0].records).toEqual(before.records);
});

it('exports the blocking edit and reads the winner without granting upload consent', async () => {
  const { store, before, read, user, reach, mount, submitted, deleteRoute } =
    await prepareDamage(false);
  const page = mount();
  await screen.findByRole('button', { name: words.exportHeld(1) });
  await deleteRoute();
  expect(await screen.findByRole('alert')).toHaveTextContent(/変更 ID: tab-2.*削除できません/);
  expect(screen.getByText(`未保存（${words.reasons.consent}）`)).toBeVisible();
  expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
  let file: Blob | undefined;
  const url = vi.spyOn(URL, 'createObjectURL').mockImplementation(value => {
    file = value as Blob;
    return 'blob:test';
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    await reach(button(words.exportHeld(1)));
    await user.keyboard('{Enter}');
    expect(click).toHaveBeenCalledOnce();
    expect(valueOf(parseLibraryExport(await file!.text())).records).toEqual(before.records);
    expect(await read()).toEqual(before);
  } finally {
    url.mockRestore();
    click.mockRestore();
  }
  await reach(button(words.loadWinner));
  await user.keyboard('{Enter}');
  expect(screen.getByText(words.confirmRecovery)).toBeVisible();
  expect(screen.getByText(words.readOnlyRecovery)).toBeVisible();
  expect(document.activeElement).toHaveAccessibleName('やめる');
  await user.keyboard('{Tab}{Enter}');
  expect(await screen.findByText(words.winnerLoaded)).toHaveFocus();
  page.unmount();
  mount();
  expect(await screen.findByRole('button', { name: words.exportCopy(1) })).toBeEnabled();
  expect(screen.getByText(words.outcome.unsubmitted)).toBeVisible();
  expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
  expect((await store.listConflicts(owner))[0].records).toEqual(before.records);
  expect(await read()).toMatchObject({ consent: false, pending: [], records: { [card]: '{?' } });
  expect(submitted()).toEqual(['tab-1']);
});

it('ignores a backup selected before confirmation that finishes reading during recovery', async () => {
  const { remote, base, before, mount, read, user, confirmRecovery, submitted } = await prepareDamage();
  const pendingRead = pause();
  const pendingFile = pause();
  mount({ publish: remote.publish.bind(remote), isAcknowledged: remote.isAcknowledged.bind(remote),
    read: async account => {
      await pendingRead.wait;
      return remote.read(account);
    } });
  const input = await screen.findByLabelText(libraryMessages.copy);
  const backup = valueOf(exportLibrary(base.records, { appVersion: 'test', exportedAt: 'now' }));
  const file = new File([backup], 'backup.json', { type: 'application/json' });
  const text = vi.spyOn(file, 'text').mockImplementation(async () => {
    await pendingFile.wait;
    return backup;
  });
  await user.upload(input, file);
  expect(text).toHaveBeenCalledOnce();
  await confirmRecovery();
  expect(input).toBeDisabled();
  await pendingFile.release();
  expect(screen.getByText(words.loading)).toHaveFocus();
  expect(screen.queryByText(words.openedCopy)).toBeNull();
  expect(await read()).toEqual(before);
  await pendingRead.release();
  expect(await screen.findByText(words.winnerLoaded)).toHaveFocus();
  expect(screen.getByLabelText(libraryMessages.copy)).toBeEnabled();
  expect(screen.queryByText(words.stale)).toBeNull();
  expect(screen.queryByText(words.openedCopy)).toBeNull();
  expect((await read()).records).toEqual((await remote.read(owner)).image.records);
  expect(submitted()).toEqual(['tab-1']);
});
