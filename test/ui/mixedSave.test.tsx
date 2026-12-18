import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import { parseLibraryExport, recordKey, type LibraryRemote } from '../../src/library';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { makeRecords, setupClient, startAccount } from '../library/syncScene';

const loadCards = async () => ({ ok: true as const, value: {
  version: 1, generatedAt: 'test', cards: [],
} });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });
const size = { name: 'メインデッキの枚数' };
const deck = recordKey('deck', 'small');
const environment = recordKey('environment', 'environment');
const owner = 'A';

async function reach(user: ReturnType<typeof userEvent.setup>, name: string) {
  const target = screen.getByRole('button', { name });
  for (let i = 0; i < 12 && document.activeElement !== target; i++) await user.tab();
  expect(target).toHaveFocus();
}

async function loadWinner(user: ReturnType<typeof userEvent.setup>) {
  await reach(user, words.loadWinner);
  await user.keyboard('{Enter}');
  expect(screen.getByRole('button', { name: 'やめる' })).toHaveFocus();
  expect(screen.getByText(words.confirmRecovery)).toBeVisible();
  await user.tab();
  expect(screen.getByRole('button', { name: words.confirmWinner })).toHaveFocus();
  await user.keyboard('{Enter}');
}

it('C50 C54: retries beside a losing value and loads the winner by keyboard after a failed read',
  async () => {
    const user = userEvent.setup();
    const { store, client, remote, base, edit } = await startAccount();
    function setSize(total: number) {
      const row = JSON.parse(base.records[deck]);
      row.value.draft.registration = 'partial';
      row.value.draft.partialMainSize = total;
      return JSON.stringify(row);
    }
    const winner = setSize(41);
    await remote.publish(owner, { id: 'other', entries: [
      { key: deck, value: winner, baseRevision: base.revisions[deck] },
    ] });
    const losing = { ...base.records, [deck]: setSize(42) };
    await client.save(base, losing, base.selection);
    await client.whenIdle();
    const conflict = await store.read(owner, 'tab');
    remote.next = 'offline';
    const independent = edit('environment', '変更後')[environment];
    await client.save(conflict, { ...losing, [environment]: independent }, base.selection);
    await client.whenIdle();
    client.close();
    let offline = true;
    const adapter: LibraryRemote = {
      publish: remote.publish.bind(remote),
      read: async account => offline ? { kind: 'failed', code: 'offline' } : remote.read(account),
    };
    render(<App store={store} remote={adapter} owner={owner} clientId="tab"
      loadCards={loadCards} loadAuthored={loadAuthored} />);
    await screen.findByRole('button', { name: words.exportCopy(1) });
    expect(screen.getByText(`未保存（${words.conflict}${words.reasons.offline}）`)).toBeVisible();
    expect(screen.getByRole('spinbutton', size)).toHaveValue(42);
    expect(screen.queryByText(words.saved)).toBeNull();
    await reach(user, words.retry);
    await user.keyboard('{Enter}');
    expect(await screen.findByText(`未保存（${words.conflict}）`)).toHaveFocus();
    expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
    expect(screen.queryByText(words.saved)).toBeNull();
    expect(screen.getByRole('spinbutton', size)).toHaveValue(42);
    expect((await remote.read(owner)).image.records[environment]).toBe(independent);
    expect(remote.requests.slice(-2).map(row => row.change.id)).toEqual(['tab-3', 'tab-3']);
    await reach(user, words.loadWinner);
    await user.keyboard('{Enter}{Enter}');
    expect(screen.getByRole('button', { name: words.loadWinner })).toHaveFocus();
    expect(screen.queryByText(words.confirmRecovery)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    await loadWinner(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(words.winnerFailed + words.reasons.offline);
    expect(screen.getByRole('alert')).toHaveFocus();
    expect(screen.getByRole('spinbutton', size)).toHaveValue(42);
    expect(screen.queryByText(words.saved)).toBeNull();
    offline = false;
    await loadWinner(user);
    expect(await screen.findByText(words.winnerLoaded)).toHaveFocus();
    expect(screen.getByText(words.saved)).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('spinbutton', size)).toHaveValue(41);
    expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
    expect(screen.queryByRole('button', { name: words.loadWinner })).toBeNull();
    expect(screen.getByText(words.conflictCopies)).toBeVisible();
    expect(screen.getByText(words.outcome.rejected)).toBeVisible();
    expect(screen.queryByText(words.outcome.uncertain)).toBeNull();
    expect(screen.queryByRole('button', { name: words.refreshReceipts })).toBeNull();
    await user.tab();
    expect(screen.getByRole('button', { name: words.exportCopy(1) })).toHaveFocus();
    expect((await store.listConflicts(owner))[0].records).toEqual(losing);
  });

it('keeps a conflicting and an unreadable change exportable without offering a retry', async () => {
  const user = userEvent.setup();
  const { store, client, remote, base, edit } = await startAccount();
  await remote.publish(owner, { id: 'other', entries: [
    { key: deck, value: edit('deck', 'winner')[deck], baseRevision: base.revisions[deck] },
  ] });
  const losing = edit('deck', 'lost');
  await client.save(base, losing, base.selection);
  await client.whenIdle();
  const conflict = await store.read(owner, 'tab');
  await client.save(conflict, { ...losing, [environment]: ' {' }, base.selection);
  await client.whenIdle();
  client.close();
  render(<App store={store} remote={remote} owner={owner} clientId="tab"
    loadCards={loadCards} loadAuthored={loadAuthored} />);
  expect(await screen.findByRole('button', { name: words.exportHeld(1) })).toBeVisible();
  expect(screen.getByText(`未保存（${words.conflict}${words.reasons.damaged}）`)).toBeVisible();
  expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
  const before = remote.requests.length;
  expect(screen.getByText(words.outcome.rejected)).toBeVisible();
  expect(screen.getByText(words.outcome.unsubmitted)).toBeVisible();
  await loadWinner(user);
  expect(await screen.findByText(words.winnerLoaded)).toHaveFocus();
  expect(await screen.findByRole('button', { name: words.exportCopy(2) })).toBeVisible();
  expect(screen.getByText(words.saved)).toBeVisible();
  expect(screen.getByText(words.conflictCopies)).toBeVisible();
  expect(screen.getByText(words.outcome.rejected)).toBeVisible();
  expect(screen.getByText(words.outcome.unsubmitted)).toBeVisible();
  expect(screen.queryByRole('button', { name: words.refreshReceipts })).toBeNull();
  expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
  expect(screen.queryByRole('button', { name: words.exportHeld(1) })).toBeNull();
  expect(remote.requests).toHaveLength(before);
  await user.tab();
  expect(screen.getByRole('button', { name: words.exportCopy(1) })).toHaveFocus();
});

it('exports an unreadable queued change separately from the current version by keyboard', async () => {
  const user = userEvent.setup();
  const { store, client, remote } = setupClient();
  const initial = await client.open(owner);
  const first = { [deck]: '  {"unknown":true}' };
  const second = { [deck]: makeRecords().records[deck] };
  const retained = await client.save(initial, first, initial.selection);
  await client.save(retained, second, initial.selection);
  await client.consent(true);
  await client.whenIdle();
  client.close();
  let file: Blob | undefined;
  const url = vi.spyOn(URL, 'createObjectURL').mockImplementation(value => {
    file = value as Blob;
    return 'blob:test';
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    render(<App store={store} remote={remote} owner={owner} clientId="tab"
      loadCards={loadCards} loadAuthored={loadAuthored} />);
    const button = await screen.findByRole('button', { name: words.exportHeld(1) });
    // 最初のタブ位置は、ヘッダーの「閲覧」。
    await user.tab();
    await user.tab();
    expect(screen.getByRole('button', { name: words.export })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByText(words.checkDownload)).toBeVisible();
    expect(valueOf(parseLibraryExport(await file!.text())).records).toEqual(second);
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(click).toHaveBeenCalledTimes(2);
    expect(screen.getByText(words.checkDownload)).toBeVisible();
    expect(valueOf(parseLibraryExport(await file!.text())).records).toEqual(first);
    url.mockImplementationOnce(() => { throw new Error('unavailable'); });
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(words.exportFailed);
    expect(screen.queryByText(words.checkDownload)).toBeNull();
    expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
    expect(screen.getByText(`未保存（${words.reasons.damaged}）`)).toBeVisible();
    await user.tab();
    expect(button).not.toHaveFocus();
    expect(remote.requests).toEqual([]);
  } finally {
    url.mockRestore();
    click.mockRestore();
  }
});

it('checks an archived receipt after copy removal and reload, without retrying it', async () => {
  const user = userEvent.setup();
  const { store, client, remote, base } = await startAccount();
  const row = JSON.parse(base.records[deck]);
  row.value.draft.registration = 'partial';
  row.value.draft.partialMainSize = 43;
  const records = { ...base.records, [deck]: JSON.stringify(row) };
  remote.next = 'offline';
  await client.save(base, records, base.selection);
  await client.whenIdle();
  const change = remote.requests.at(-1)!.change;
  expect((await client.loadWinner()).kind).toBe('loaded');
  client.close();
  const mount = () => render(<App store={store} remote={remote} owner={owner} clientId="tab"
    loadCards={loadCards} loadAuthored={loadAuthored} />);
  const view = mount();
  const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    expect(await screen.findByText(words.outcome.uncertain)).toBeVisible();
    expect(screen.getByText(words.saved)).toBeVisible();
    expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
    await reach(user, words.exportCopy(1));
    await user.keyboard('{Enter}{Tab}{Enter}{Tab}{Enter}');
    expect(await screen.findByText(words.copyRemoved)).toHaveFocus();
    expect(screen.getByText(words.saved)).toBeVisible();
    expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
    expect(await store.listConflicts(owner)).toEqual([]);
    expect(click).toHaveBeenCalledOnce();
  } finally {
    url.mockRestore();
    click.mockRestore();
    view.unmount();
  }
  mount();
  expect(await screen.findByText(words.refreshReceipts)).toBeEnabled();
  expect(screen.queryByRole('button', { name: words.exportCopy(1) })).toBeNull();
  expect(screen.getByText(words.changeId(change.id), { exact: false })).toBeVisible();
  expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
  const request = vi.spyOn(remote, 'publish');
  await reach(user, words.refreshReceipts);
  await user.keyboard('{Enter}');
  expect(await screen.findByText(words.receiptsChecked)).toHaveFocus();
  expect(request).not.toHaveBeenCalled();
  expect((await remote.publish(owner, change)).kind).toBe('acknowledged');
  await reach(user, words.refreshReceipts);
  await user.keyboard('{Enter}');
  expect(await screen.findByText(words.receiptsChecked)).toHaveFocus();
  expect(screen.getByText(words.saved)).toBeVisible();
  expect(screen.getByRole('spinbutton', size)).toHaveValue(43);
  expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
  expect(screen.queryByRole('button', { name: words.refreshReceipts })).toBeNull();
  expect((await store.readShared(owner)).records).toEqual(records);
  expect(request).toHaveBeenCalledTimes(1);
});
