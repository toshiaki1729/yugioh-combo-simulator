import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBObjectStore } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import { recordKey } from '../../src/library';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { prepareDispatch } from '../library/durableDispatchScene';
import { checkExport, makeRecords } from '../library/syncScene';
import { button, owner, pause } from './recoveryScene';

const routeKey = recordKey('route', 'route');
const sibling = recordKey('route', 'sibling');
const environment = recordKey('environment', 'environment');

async function startRetry(operation: 'edit' | 'confirmed deletion') {
  const { connect, remote, client: writer, original, changed: local }
    = await prepareDispatch(operation);
  // 公開版だけで環境名を変更し、送信時の控えと、受領後の正本とを区別する。
  const other = makeRecords().edit('environment', '別の端末');
  const winner = { ...original, [environment]: other[environment] };
  const result = await remote.publish(owner, { id: 'winner', entries: [
    { key: environment, baseRevision: 'seed', value: winner[environment] },
  ] });
  expect(result.kind).toBe('acknowledged');
  const held = pause();
  remote.wait = held.wait;
  remote.next = 'lost';
  const receipts = vi.spyOn(remote, 'isAcknowledged');
  const events: string[] = [];
  const put = IDBObjectStore.prototype.put;
  const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(
    function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key);
      this.transaction.addEventListener('complete', () => events.push('complete'));
      return request;
    });
  const publish = remote.publish.bind(remote);
  const dispatch = vi.spyOn(remote, 'publish').mockImplementation((user, change) => {
    events.push('dispatch');
    return publish(user, change);
  });
  const retry = writer.retry();
  try {
    await waitFor(() => expect(dispatch).toHaveBeenCalledOnce());
    expect(dispatch.mock.calls[0][1].id).toBe('X');
  } finally {
    write.mockRestore();
    writer.close();
  }
  async function acceptWithoutReply() {
    await held.release();
    expect(await retry).toBe(true);
    expect(remote.accepted.get('X')).toBe(owner);
  }
  function reopen() {
    const adapter = connect();
    const view = render(<App store={adapter} remote={remote} owner={owner} clientId="reader"
      loadCards={async () => ({ ok: true, value: { version: 1, generatedAt: 'test', cards: [] } })}
      loadAuthored={() => ({ ok: true, value: { cards: [], evidence: [] } })} />);
    return { adapter, ...view };
  }
  return { reopen, remote, events, receipts, local, winner, acceptWithoutReply };
}

it.each(['edit', 'confirmed deletion'] as const)(
  'C75: route %s stays uncertain through winner recovery and reload until receipt',
  async change => {
    const operation = change === 'edit' ? 'update' : 'delete';
    const { reopen, remote, events, receipts, local, winner, acceptWithoutReply }
      = await startRetry(change);
    const user = userEvent.setup();
    const reader = reopen();
    expect(await screen.findByText(words.outcome.uncertain)).toBeVisible();
    const pending = await reader.adapter.readShared(owner);
    expect(pending.submittedIds).toEqual(['X']);
    checkExport(pending, local);
    await user.click(button(words.loadWinner));
    await user.click(button(words.confirmWinner));
    expect(await screen.findByText(words.winnerLoaded)).toBeVisible();
    expect(button(words.refreshReceipts)).toBeEnabled();
    expect(screen.getByText(words.outcome.uncertain)).toBeVisible();
    expect(screen.queryByText(words.outcome.unsubmitted)).toBeNull();
    expect((await remote.read(owner)).image.records).toEqual(winner);
    const recovered = await reader.adapter.readShared(owner);
    expect(recovered.unresolvedIds).toEqual(['X']);
    expect(recovered.pending).toEqual([]);
    checkExport(recovered, winner);
    reader.unmount();
    await reader.adapter.close();

    const { adapter } = reopen();
    const check = await screen.findByRole('button', { name: words.refreshReceipts });
    receipts.mockClear();
    await user.click(check);
    expect(await screen.findByText(words.receiptsChecked)).toBeVisible();
    expect(receipts).toHaveBeenCalledWith(owner, 'X');
    expect(check).toBeEnabled();
    const item = words.item(words.route, operation === 'delete' ? '展開' : '変更後',
      words.operation[operation]);
    expect(button(words.exportCopy(1))).toHaveAccessibleDescription(
      item + ' ' + words.outcome.uncertain);
    expect(screen.queryByText(words.outcome.unsubmitted)).toBeNull();
    const archived = await adapter.readShared(owner);
    expect(archived.unresolvedIds).toEqual(['X']);
    checkExport(archived, winner);
    const copies = await adapter.listConflicts(owner);
    expect(copies).toMatchObject([{ id: 'X', clientId: 'writer', outcome: 'uncertain',
      awaitingReceipt: true, items: [{ key: routeKey, operation }] }]);
    checkExport({ ...archived, records: copies[0].records }, local);

    await acceptWithoutReply();
    const expected = { ...local, [environment]: winner[environment] };
    const image = (await remote.read(owner)).image;
    expect(image.records).toEqual(expected);
    expect(image.revisions[routeKey]).toBe('X');
    expect(image.records[sibling]).toBe(winner[sibling]);
    expect(image.revisions[sibling]).toBe('seed');
    if (operation === 'delete') expect(image.records[routeKey]).toBeUndefined();
    expect((await adapter.readShared(owner)).unresolvedIds).toEqual(['X']);
    expect(await adapter.listConflicts(owner)).toEqual(copies);
    expect(button(words.refreshReceipts)).toBeEnabled();
    expect(screen.getByText(words.outcome.uncertain)).toBeVisible();
    receipts.mockClear();
    await user.click(check);
    expect(await screen.findByText(words.receiptsChecked)).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('button', { name: words.exportCopy(1) }))
      .toBeNull());
    expect(receipts).toHaveBeenCalledWith(owner, 'X');
    expect(screen.queryByRole('button', { name: words.refreshReceipts })).toBeNull();
    expect(screen.queryByText(words.outcome.uncertain)).toBeNull();
    expect(screen.queryByText(words.outcome.unsubmitted)).toBeNull();
    const settled = await adapter.readShared(owner);
    expect(settled.settled?.X).toBe('acknowledged');
    expect(settled.unresolvedIds).toEqual([]);
    expect(settled.revisions).toEqual(image.revisions);
    checkExport(settled, expected);
    expect(await adapter.listConflicts(owner)).toEqual([]);
    expect(remote.requests.map(row => row.change.id)).toEqual(['seed', 'winner', 'X']);
    expect(events).toEqual(['complete', 'dispatch']);
  });
