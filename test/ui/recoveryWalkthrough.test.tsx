import { act, render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it, onTestFinished, vi } from 'vitest';
import App from '../../src/App';
import { parseLibraryExport, readLibrary } from '../../src/library';
import { BASELINE_BRANCH_ID } from '../../src/moves';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { libraryScreenMessages as labels } from '../../src/ui/library/libraryScreenMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { startAccount } from '../library/syncScene';
import { owner, prepareDamage } from './recoveryScene';

const loadCards = async () => ({ ok: true as const, value: {
  version: 1, generatedAt: 'test', cards: [],
} });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });

async function press(user: UserEvent, target: HTMLElement, shift = false) {
  for (let i = 0; i < 120 && document.activeElement !== target; i++) await user.tab({ shift });
  expect(target).toHaveFocus();
  expect(target).toBeEnabled();
  await user.keyboard('{Enter}');
}

function captureFiles(user: UserEvent) {
  let file: Blob | undefined;
  const url = vi.spyOn(URL, 'createObjectURL').mockImplementation(value => {
    file = value as Blob;
    return 'blob:download';
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  onTestFinished(() => {
    url.mockRestore();
    click.mockRestore();
  });
  return async (target: HTMLElement, shift = false) => {
    click.mockClear();
    await press(user, target, shift);
    expect(click).toHaveBeenCalledOnce();
    return valueOf(parseLibraryExport(await file!.text())).records;
  };
}

it('T63: two keyboard editors cancel then recover a conflict and an unrelated queued deletion',
  async () => {
    const { store, remote, client, read } = await startAccount();
    await client.select({ deckId: 'small', routeId: 'route', branchId: BASELINE_BRANCH_ID });
    client.close();
    const user = userEvent.setup();
    const download = captureFiles(user);
    function tab(clientId: string) {
      const { container } = render(<App store={store} remote={remote} owner={owner}
        clientId={clientId} loadCards={loadCards} loadAuthored={loadAuthored} />);
      return within(container);
    }
    const second = tab('other');
    const first = tab('tab');
    async function rename(view: typeof first, name: string, shift = false) {
      await press(user, view.getByRole('button', { name: labels.deck.rename }), shift);
      expect(view.getByRole('textbox', { name: labels.deck.field })).toHaveFocus();
      await user.keyboard(name + '{Enter}');
    }
    for (const view of [first, second]) await view.findByText(words.saved);
    await rename(second, 'winner');
    await second.findByText(words.saved);
    const winner = (await remote.read(owner)).image.records;
    expect(readLibrary(winner).decks[0].name).toBe('winner');
    remote.next = 'offline';
    await press(user, second.getByRole('button', { name: words.removeRoute }));
    expect(second.getByRole('button', { name: 'やめる' })).toHaveFocus();
    await user.keyboard('{Tab}{Enter}');
    await second.findByText(`未保存（${words.reasons.offline}）`);
    const deleted = (await store.readShared(owner)).records;
    expect(readLibrary(deleted).routes).toHaveLength(0);
    expect((await remote.read(owner)).image.records).toEqual(winner);
    await rename(first, 'lost');
    await first.findByText(`未保存（${words.conflict}${words.reasons.offline}）`);
    const before = await read();
    expect(readLibrary(before.records).decks[0].name).toBe('lost');
    const conflict = first.getByRole('button', { name: words.exportConflict });
    expect(await download(conflict, true)).toEqual(before.records);
    const trigger = first.getByRole('button', { name: words.loadWinner });
    await press(user, trigger);
    expect(first.getByText(words.confirmRecovery)).toBeVisible();
    expect(first.getByRole('button', { name: 'やめる' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(trigger).toHaveFocus();
    expect(await read()).toEqual(before);
    await user.keyboard('{Enter}{Tab}{Enter}');
    const message = await first.findByText(words.winnerLoaded);
    expect(message).toHaveFocus();
    expect(message).toHaveAccessibleDescription(words.archived(1));
    expect((await read()).pending).toEqual([]);
    expect((await read()).records).toEqual(winner);
    const copies = await store.listConflicts(owner);
    expect(copies).toHaveLength(2);
    const [removal, loss] = copies;
    expect(readLibrary(loss.records).decks[0].name).toBe('lost');
    expect(removal.records).toEqual(deleted);
    const change = first.getByRole('button', { name: words.exportCopy(2) });
    expect(change).toHaveAccessibleDescription(/デッキ「lost」の変更.*サーバーに送信していません/);
    expect(await download(change)).toEqual(loss.records);
    // 別のタブに戻った通知だけを送る。フォーカス移動と操作は Tab と Enter で行う。
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(await second.findByText(words.conflictCopies)).toBeVisible();
    const deletion = second.getByRole('button', { name: words.exportCopy(1) });
    expect(deletion).toHaveAccessibleDescription(/ルート「.*」の削除.*保存結果を確認できていません/);
    expect(await download(deletion, true)).toEqual(deleted);
    await rename(second, 'stale');
    expect(await second.findByRole('alert')).toHaveTextContent('ライブラリが更新されたため');
    expect((await read()).records).toEqual(winner);
    await rename(second, 'after');
    await second.findByText(words.saved);
    expect(readLibrary((await remote.read(owner)).image.records).decks[0].name).toBe('after');
    expect(await store.listConflicts(owner)).toEqual(copies);
  }, 30_000);

it('T63: the refused deletion names the blocking edit and exports it before and after recovery',
  async () => {
    const { read, before, user, mount, confirmRecovery, deleteRoute } = await prepareDamage();
    const download = captureFiles(user);
    mount();
    await screen.findByRole('button', { name: words.exportHeld(1) });
    await deleteRoute();
    expect(await screen.findByRole('alert')).toHaveFocus();
    const pending = screen.getByRole('button', { name: words.exportHeld(1) });
    expect(pending).toHaveAccessibleDescription(/ルート「展開」の変更.*サーバーに送信していません.*tab-2/);
    expect(await download(pending)).toEqual(before.records);
    expect(await read()).toEqual(before);
    await confirmRecovery();
    const notice = await screen.findByText(words.winnerLoaded);
    expect(notice).toHaveAccessibleDescription(words.archived(1));
    const archived = screen.getByRole('button', { name: words.exportCopy(1) });
    expect(archived).toHaveAccessibleDescription(/ルート「展開」の変更/);
    expect(await download(archived)).toEqual(before.records);
    expect((await read()).pending).toEqual([]);
  });
