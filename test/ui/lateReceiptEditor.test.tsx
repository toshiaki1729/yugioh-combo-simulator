import { screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createLibraryClient, recordKey, type LibraryRemote } from '../../src/library';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { button, chooseHand, deck, owner, pause, prepareEditor, size } from './recoveryScene';

// 競合した環境の控えとは別に、枚数変更の再送が終わる前に公開版を読み込む。
async function recoverWhileUploading(failFollowingRead = false) {
  const editor = await prepareEditor();
  const { base, client, remote, read, user, mount, reach, withSize, confirmRecovery } = editor;
  const key = recordKey('environment', 'environment');
  function rename(name: string) {
    const row = JSON.parse(base.records[key]);
    row.value.name = name;
    return JSON.stringify(row);
  }
  const result = await remote.publish(owner, { id: 'other', entries: [
    { key, value: rename('別の端末'), baseRevision: base.revisions[key] },
  ] });
  expect(result.kind).toBe('acknowledged');
  await client.save(base, { ...base.records, [key]: rename('この端末') }, base.selection);
  await client.whenIdle();
  const conflict = await read();
  expect(conflict.conflict).toBe(true);
  remote.next = 'offline';
  await client.save(conflict, { ...conflict.records, [deck]: withSize(42)[deck] }, base.selection);
  await client.whenIdle();
  const deferred = pause();
  const publish = vi.fn<LibraryRemote['publish']>(async (user, change) => {
    await deferred.wait;
    return remote.publish(user, change);
  });
  let hasRecovered = false;
  mount({ publish, isAcknowledged: remote.isAcknowledged.bind(remote),
    async read(user) {
      if (hasRecovered && failFollowingRead) {
        failFollowingRead = false;
        return { kind: 'failed', code: 'offline' };
      }
      return remote.read(user);
    } });
  await screen.findByRole('button', { name: words.exportCopy(1) });
  expect(size()).toHaveValue(42);
  await reach(button(words.retry));
  await user.keyboard('{Enter}');
  expect(publish).toHaveBeenCalledOnce();
  await confirmRecovery();
  expect(await screen.findByText(words.winnerLoaded)).toHaveFocus();
  expect(size()).toHaveValue(40);
  expect(button(words.exportCopy(2))).toBeEnabled();
  expect(button(words.refreshReceipts)).toBeEnabled();
  hasRecovered = true;
  return { ...editor, deferred, publish };
}

it('C71: 40 remains historical after retry 42 is acknowledged but its image cannot be read',
  async () => {
    const { deferred, publish, reach, user, read } = await recoverWhileUploading(true);
    await deferred.release();
    expect(await screen.findByText(words.outcome.acknowledged)).toBeVisible();
    expect(screen.getByText(words.reasons.refresh, { exact: false })).toBeVisible();
    expect(screen.queryByText(words.saved)).toBeNull();
    expect(screen.queryByText(words.outcome.uncertain, { exact: false })).toBeNull();
    expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
    expect(size()).toHaveValue(40);
    expect((await read()).settled?.['tab-3']).toBe('acknowledged');
    await reach(button(words.refreshReceipts));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(size()).toHaveValue(42));
    expect(screen.getByText(words.saved)).toBeVisible();
    expect(screen.queryByText(words.outcome.acknowledged)).toBeNull();
    expect(publish).toHaveBeenCalledOnce();
  });

it('R5 #6: a late acceptance updates the recovered deck, status and receipt controls together',
  async () => {
    const { deferred, read, publish, withSize } = await recoverWhileUploading();
    await deferred.release();
    expect((await read()).records[deck]).toEqual(withSize(42)[deck]);
    await waitFor(() => expect(size()).toHaveValue(42));
    expect(screen.getByText(words.saved)).toBeVisible();
    expect(screen.queryByText(words.outcome.uncertain, { exact: false })).toBeNull();
    expect(screen.queryByRole('button', { name: words.refreshReceipts })).toBeNull();
    expect(screen.queryByRole('button', { name: words.exportCopy(2) })).toBeNull();
    expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
    expect(publish).toHaveBeenCalledOnce();
  });

it('R5 #6: a second tab settling the archived change updates the recovering editor',
  async () => {
    const { remote, store, mount, confirmRecovery, withSize } = await prepareEditor();
    const deferred = pause();
    const publish = vi.fn<LibraryRemote['publish']>(async (user, change) => {
      await deferred.wait;
      return remote.publish(user, change);
    });
    const writer = createLibraryClient({ store, clientId: 'other', createChangeId: () => 'X',
      remote: { publish, read: remote.read.bind(remote),
        isAcknowledged: remote.isAcknowledged.bind(remote) } });
    const opened = await writer.open(owner);
    await writer.save(opened, withSize(42), opened.selection);
    await waitFor(() => expect(publish).toHaveBeenCalledOnce());
    mount();
    await screen.findByRole('button', { name: words.loadWinner });
    await confirmRecovery();
    expect(await screen.findByText(words.winnerLoaded)).toHaveFocus();
    expect(size()).toHaveValue(40);
    expect(button(words.refreshReceipts)).toBeEnabled();
    await deferred.release();
    await writer.whenIdle();
    await waitFor(() => expect(size()).toHaveValue(42));
    expect(screen.getByText(words.saved)).toBeVisible();
    expect(screen.queryByText(words.outcome.uncertain, { exact: false })).toBeNull();
    expect(screen.queryByRole('button', { name: words.refreshReceipts })).toBeNull();
    expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
    expect(publish).toHaveBeenCalledOnce();
    writer.close();
  });

it('R5 #6: discarding a copy and receiving a late rejection clears its receipt notice',
  async () => {
    const { deferred, user, reach, read, publish, publishWinner } = await recoverWhileUploading();
    const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      await reach(button(words.exportCopy(2)));
      await user.keyboard('{Enter}{Tab}{Enter}{Tab}{Enter}');
      expect(await screen.findByText(words.copyRemoved)).toHaveFocus();
      expect(click).toHaveBeenCalledOnce();
      expect(await screen.findByText(words.changeId('tab-3'), { exact: false })).toBeVisible();
    } finally {
      url.mockRestore();
      click.mockRestore();
    }
    await reach(button(chooseHand));
    await user.keyboard('{Enter}');
    const draft = screen.getByRole('heading', { name: 'メインデッキから選ぶ' });
    await publishWinner();
    await deferred.release();
    expect((await read()).unresolvedIds).toEqual([]);
    await waitFor(() => expect(screen.queryByText(words.outcome.uncertain, { exact: false })).toBeNull());
    expect(screen.queryByRole('button', { name: words.refreshReceipts })).toBeNull();
    expect(screen.queryByRole('button', { name: words.exportCopy(2) })).toBeNull();
    expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
    expect(size()).toHaveValue(40);
    expect(draft).toBeVisible();
    expect(publish).toHaveBeenCalledOnce();
  });

it('R5 #6: a late acceptance keeps the newer local deck size and exposes the next conflict',
  async () => {
    const { deferred, user, reach, read, remote, withSize } = await recoverWhileUploading();
    await reach(size());
    await user.keyboard('{End}{Backspace}3');
    expect(size()).toHaveValue(43);
    expect(screen.queryByText(words.saved)).toBeNull();
    await deferred.release();
    expect(await screen.findByText(`未保存（${words.conflict}）`)).toBeVisible();
    expect(size()).toHaveValue(43);
    expect(screen.queryByText(words.saved)).toBeNull();
    expect(screen.queryByText(words.outcome.uncertain, { exact: false })).toBeNull();
    expect(screen.queryByRole('button', { name: words.refreshReceipts })).toBeNull();
    expect((await remote.read(owner)).image.records[deck]).toEqual(withSize(42)[deck]);
    expect(JSON.parse((await read()).records[deck]).value.draft.partialMainSize).toBe(43);
  });
