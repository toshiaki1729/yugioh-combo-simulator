import { act, fireEvent, render, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import { parseLibraryExport, recordKey, type LibraryRemote, type LibraryStore } from '../../src/library';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { createGate } from '../library/adoptionScene';
import { FakeRemote, makeRecords } from '../library/syncScene';
import { createTabs } from '../library/tabDelivery';
import { tabUntil } from '../routeScreen';

const owner = 'A';
const deck = recordKey('deck', 'small');
const loadCards = async () => ({ ok: true as const, value: {
  version: 1, generatedAt: 'test', cards: [],
} });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });
const failed = (code: keyof typeof words.reasons) => `${words.unsaved}（${words.reasons[code]}）`;

async function exportFrom(button: HTMLElement) {
  expect(button).toBeEnabled();
  const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    fireEvent.click(button);
    expect(download).toHaveBeenCalledOnce();
    const file = url.mock.calls[0][0] as Blob;
    return valueOf(parseLibraryExport(await file.text())).records;
  } finally {
    url.mockRestore();
    download.mockRestore();
  }
}

async function setup(issue: 'lost' | 'offline' | 'quota') {
  const tabs = createTabs();
  const { first, second } = tabs;
  const { records } = makeRecords();
  const service = new FakeRemote();
  function withSize(count: number) {
    const row = JSON.parse(records[deck]);
    row.value.draft.registration = 'partial';
    row.value.draft.partialMainSize = count;
    return { ...records, [deck]: JSON.stringify(row) };
  }
  const store = first.store;
  const blank = await store.consent(owner, 'writer', true);
  const seed = await store.commit(owner, 'writer', blank, withSize(40), blank.selection, 'seed');
  expect((await service.publish(owner, seed.pending[0])).kind).toBe('acknowledged');
  const start = await store.settle(owner, 'writer', 'seed', 'saved');
  const queued = await store.commit(owner, 'writer', start, withSize(42), start.selection, 'X');
  const change = queued.pending[0];
  await store.startPublication!(owner, queued, () => {}, 'X');
  service.next = issue;
  const reply = await service.publish(owner, change);
  if (reply.kind !== 'failed') throw new Error(reply.kind);
  await store.settle(owner, 'writer', 'X', reply.code, reply.definitive ? change : undefined);

  const publish = vi.fn<LibraryRemote['publish']>(service.publish.bind(service));
  const remote = { publish, read: service.read.bind(service),
    isAcknowledged: service.isAcknowledged.bind(service) };
  function mount(storage: LibraryStore, clientId: string) {
    const app = render(<App store={storage} clientId={clientId} owner={owner} remote={remote}
      loadCards={loadCards} loadAuthored={loadAuthored} />);
    const view = within(app.container);
    function check(count: number, status: string, retry: boolean, controls: string[]) {
      expect(view.getByRole('spinbutton', { name: 'メインデッキの枚数' })).toHaveValue(count);
      expect(app.container.querySelector('.SaveNotice [role=status]')?.textContent).toBe(status);
      for (const name of [words.retry, words.exportHeld(1), words.exportCopy(1), words.refreshReceipts]) {
        const button = view.queryByRole('button', { name });
        if (name === words.retry ? retry : controls.includes(name)) expect(button).toBeEnabled();
        else expect(button).toBeNull();
      }
    }
    function press(name: string) {
      fireEvent.click(view.getByRole('button', { name }));
    }
    return { ...app, view, check, press };
  }
  const writer = mount(first.store, 'writer');
  const reader = mount(second.store, 'reader');
  const initial = [words.exportHeld(1), ...issue === 'quota' ? [] : [words.refreshReceipts]];
  for (const editor of [writer, reader]) {
    await editor.view.findByText(words.exportHeld(1));
    editor.check(42, failed(reply.code), true, initial);
  }
  async function drain(delivered: ReturnType<typeof tabs.barrier>, closed = false) {
    await act(async () => delivered(closed));
    await act(tabs.drainReads);
  }
  async function resume(event: 'pageshow' | 'visibilitychange' = 'pageshow') {
    first.resume();
    await act(async () => {
      const target = event === 'pageshow' ? window : document;
      target.dispatchEvent(new Event(event));
      await tabs.drainReads();
    });
    await act(tabs.drainReads);
  }
  async function settleFromPeer(operation: string) {
    const delivered = tabs.barrier();
    const archive = operation === 'archive';
    const settled = vi.spyOn(second.store, operation === 'retry' ? 'settle' : 'reconcile');
    if (archive) {
      reader.press(words.loadWinner);
      reader.press(words.confirmWinner);
    } else reader.press(operation === 'retry' ? words.retry : words.refreshReceipts);
    await act(async () => {
      await vi.waitFor(() => expect(settled).toHaveBeenCalled());
      await settled.mock.results.at(-1)!.value;
    });
    await drain(delivered);
    const controls = archive ? [words.exportCopy(1), words.refreshReceipts] : [];
    reader.check(archive ? 40 : 42, words.saved, false, controls);
    return controls;
  }
  return { ...tabs, writer, reader, service, initial, drain, publish, withSize, settleFromPeer, resume };
}

for (const suspended of [false, true]) {
  it.each(['retry', 'archive', 'receipt'])(
    `C66 C69 C73: %s reaches the first render of both editors (suspended ${suspended})`,
    async operation => {
      const tabs = await setup(operation === 'receipt' ? 'lost' : 'offline');
      const { first, second, reader, writer, initial, drain, publish, withSize } = tabs;
      if (suspended) first.suspend();
      const archive = operation === 'archive';
      const controls = await tabs.settleFromPeer(operation);
      if (suspended) {
        expect(first.skipped()).toBeGreaterThan(0);
        writer.check(42, failed('offline'), true, initial);
        first.resume();
        const gate = createGate();
        const { read } = first.store;
        const resumed = vi.spyOn(first.store, 'read').mockImplementationOnce(async (...args) => {
          await gate.paused;
          return read(...args);
        });
        await act(async () => {
          window.dispatchEvent(new Event('pageshow'));
          await vi.waitFor(() => expect(resumed).toHaveBeenCalled());
        });
        expect(writer.view.getByRole('button', { name: words.retry })).toBeDisabled();
        expect(writer.view.getByRole('spinbutton', { name: 'メインデッキの枚数' })).toBeDisabled();
        await act(async () => {
          gate.release();
          await resumed.mock.results[0].value;
          await tabs.drainReads();
        });
        await act(tabs.drainReads);
      }
      writer.check(42, archive ? failed('acknowledgement') : words.saved, false, controls);
      const current = await first.store.readShared(owner);
      expect(current.pending).toEqual([]);
      expect(current.records).toEqual(withSize(archive ? 40 : 42));
      expect(current.revisions[deck]).toBe(archive ? 'seed' : 'X');
      expect(current.unresolvedIds ?? []).toEqual(archive ? ['X'] : []);
      expect(publish.mock.calls.map(([, change]) => change.id)).toEqual(operation === 'retry' ? ['X'] : []);
      if (archive) {
        const copies = await second.store.listConflicts(owner);
        expect(copies).toMatchObject([{ id: 'X', records: withSize(42), outcome: 'uncertain' }]);
        const button = reader.view.getByRole('button', { name: words.exportCopy(1) });
        expect(await exportFrom(button)).toEqual(withSize(42));
        reader.press(words.removeCopy(1));
        const removed = tabs.barrier();
        reader.press('削除する');
        await reader.view.findByText(words.copyRemoved);
        await drain(removed);
        reader.check(40, words.saved, false, [words.refreshReceipts]);
        writer.check(42, failed('acknowledgement'), false, [words.refreshReceipts]);
        for (const editor of [reader, writer]) {
          expect(editor.view.getByText(words.changeId('X'), { exact: false })).toBeVisible();
        }
      }
    });
}

for (const operation of ['retry', 'archive']) {
  it.each(['read failure', 'copy failure', 'held copies', 'second resume',
    'second resume during copies', 'second resume overtakes first copies'])(
    `C69 C73 R1 #9–10: ${operation} settles during suspension, %s before input`,
    async ordering => {
      const tabs = await setup('offline');
      const { first, reader, writer, publish, withSize, resume } = tabs;
      await act(tabs.drainReads);
      const size = () => writer.view.getByRole('spinbutton', { name: 'メインデッキの枚数' });
      const repeated = ordering.startsWith('second resume');
      const held = repeated || ordering === 'held copies';
      const latestHeld = ordering === 'held copies' || ordering === 'second resume during copies';
      const entered = createGate();
      const release = createGate();
      const { read, readCopies } = first.store;
      function pauseResume() {
        if (ordering === 'read failure') {
          vi.spyOn(first.store, 'read').mockRejectedValueOnce(new Error('read failed'));
        } else if (ordering === 'copy failure') {
          vi.spyOn(first.store, 'readCopies').mockRejectedValueOnce(new Error('copies failed'));
        } else if (ordering === 'second resume') {
          vi.spyOn(first.store, 'read').mockImplementationOnce(async (...args) => {
            const stale = await read(...args);
            entered.release();
            await release.paused;
            return stale;
          });
        } else {
          let initial = true;
          vi.spyOn(first.store, 'readCopies').mockImplementation(async (...args) => {
            const copies = await readCopies!(...args);
            if (initial || latestHeld) {
              initial = false;
              entered.release();
              await release.paused;
            }
            return copies;
          });
        }
      }
      first.suspend();
      if (repeated) {
        pauseResume();
        await resume();
        await entered.paused;
        expect.soft(size()).toBeDisabled();
        first.suspend();
      }
      const controls = await tabs.settleFromPeer(operation);
      expect(first.skipped()).toBeGreaterThan(0);
      if (!repeated) pauseResume();
      await resume(ordering === 'second resume during copies' ? 'visibilitychange' : 'pageshow');
      if (held) {
        await entered.paused;
        if (latestHeld) {
          expect.soft(size()).toBeDisabled();
          for (const name of [words.retry, words.refreshReceipts, words.exportHeld(1)]) {
            const obsolete = writer.view.queryByRole('button', { name });
            if (obsolete) expect.soft(obsolete).toBeDisabled();
          }
        }
        await act(async () => {
          release.release();
          await tabs.drainReads();
        });
        await act(tabs.drainReads);
      }
      const archive = operation === 'archive';
      writer.check(42, archive ? failed('acknowledgement') : words.saved, false, controls);
      expect(size()).toBeEnabled();
      reader.check(archive ? 40 : 42, words.saved, false, controls);
      const current = await first.store.readShared(owner);
      expect(current.records).toEqual(withSize(archive ? 40 : 42));
      expect(current.revisions[deck]).toBe(archive ? 'seed' : 'X');
      expect(current.pending).toEqual([]);
      expect(publish.mock.calls.map(([, change]) => change.id)).toEqual(archive ? [] : ['X']);
      const copies = await first.store.listConflicts(owner);
      if (archive) {
        expect(copies).toMatchObject([{ id: 'X', records: withSize(42), outcome: 'uncertain' }]);
        expect(writer.view.getByText(words.outcome.uncertain)).toBeVisible();
      } else {
        expect(copies).toEqual([]);
        expect(writer.view.queryByText(words.outcome.uncertain)).toBeNull();
      }
    });
}

it('C73 R1 #10: a successful resume restores keyboard focus to the retained input', async () => {
  const { writer, reader, resume, initial } = await setup('offline');
  reader.unmount();
  const user = userEvent.setup();
  const size = writer.view.getByRole('spinbutton', { name: 'メインデッキの枚数' });
  for (let i = 0; i < 30 && document.activeElement !== size; i++) await user.tab();
  expect(size).toHaveFocus();
  await resume('visibilitychange');
  writer.check(42, failed('offline'), true, initial);
  expect(size).toHaveFocus();
  await user.tab();
  expect(size).not.toHaveFocus();
});

it('C69 C73 R1 #10: a resume that discovers offline Z waits for its newly required export',
  async () => {
    const { first, second, writer, reader, resume, settleFromPeer, withSize, service,
      barrier, drain, drainReads, initial, publish } = await setup('offline');
    await settleFromPeer('retry');
    writer.check(42, words.saved, false, []);
    const query = createGate();
    const response = createGate();
    const { readCopies } = first.store;
    const requests: boolean[] = [];
    const copies = vi.spyOn(first.store, 'readCopies').mockImplementation(async (user, includePending) => {
      requests.push(includePending);
      if (!includePending) await query.paused;
      const rows = await readCopies!(user, includePending);
      if (includePending) await response.paused;
      return rows;
    });
    await resume();
    expect(requests).toEqual([false]);
    const size = writer.view.getByRole('spinbutton', { name: 'メインデッキの枚数' });
    expect(size).toBeDisabled();
    // 送信待ちを含まない控えを照会する直前に、別の画面で Z が送信待ちになる。
    first.suspend();
    const delivered = barrier();
    const base = await second.store.readShared(owner);
    const queued = await second.store.commit(owner, 'reader', base, withSize(45), base.selection, 'Z');
    await second.store.startPublication!(owner, queued, () => {}, 'Z');
    service.next = 'offline';
    const result = await publish(owner, queued.pending[0]);
    if (result.kind !== 'failed') throw new Error(result.kind);
    await second.store.settle(owner, 'reader', 'Z', result.code);
    await drain(delivered);
    expect(first.skipped()).toBeGreaterThan(0);
    reader.check(42, failed('offline'), true, initial);
    first.resume();
    await act(async () => {
      query.release();
      await copies.mock.results[0].value;
      await drainReads();
    });
    await act(drainReads);
    expect.soft(requests).toEqual([false, true]);
    expect.soft(size).toBeDisabled();
    await act(async () => {
      response.release();
      await copies.mock.results.at(-1)!.value;
      await drainReads();
    });
    await act(drainReads);
    writer.check(42, failed('offline'), true, initial);
    expect(size).toBeEnabled();
    const button = writer.view.getByRole('button', { name: words.exportHeld(1) });
    expect(await exportFrom(button)).toEqual(withSize(45));
    expect(publish.mock.calls.map(([, change]) => change.id)).toEqual(['X', 'Z']);
  });

it.each(['read', 'readCopies'] as const)(
  'C69 C73 R1 #9–10: persistent %s failure freezes exports and editing across every later resume',
  async method => {
    const { first, writer, reader, settleFromPeer, resume, publish, withSize } = await setup('offline');
    first.suspend();
    const controls = await settleFromPeer('archive');
    expect(first.skipped()).toBeGreaterThan(0);
    const failure = vi.spyOn(first.store, method).mockRejectedValue(new Error('storage unavailable'));
    await resume();
    expect(failure).toHaveBeenCalled();
    expect(writer.view.getByText(words.memoryOnly)).toBeVisible();
    expect(writer.view.queryByRole('spinbutton')).toBeNull();
    const button = writer.view.getByRole('button', { name: words.export });
    expect(await exportFrom(button)).toEqual(withSize(42));
    failure.mockRestore();
    await resume('visibilitychange');
    expect(writer.view.getByText(words.memoryOnly)).toBeVisible();
    expect(writer.view.queryByRole('spinbutton')).toBeNull();
    expect(await exportFrom(writer.view.getByRole('button', { name: words.export }))).toEqual(withSize(42));
    reader.check(40, words.saved, false, controls);
    expect(publish).not.toHaveBeenCalled();
  });

it.each(['read', 'readCopies'] as const)(
  'C66 C69 C73 R2 #7–8: two %s failures on peer acknowledgement replace the observing editor',
  async method => {
    const { writer, reader, first, second, publish, barrier, drain, drainReads, withSize, service } =
      await setup('offline');
    const held = createGate();
    service.wait = held.paused;
    const dispatch = barrier();
    reader.press(words.retry);
    await act(async () => vi.waitFor(() => expect(publish).toHaveBeenCalledOnce()));
    await drain(dispatch);
    expect(writer.view.getByText(words.outcome.uncertain)).toBeVisible();
    const failure = vi.spyOn(first.store, method)
      .mockRejectedValueOnce(new Error('storage unavailable'))
      .mockRejectedValueOnce(new Error('storage unavailable'));
    const settled = barrier();
    await act(async () => held.release());
    await drain(settled);
    expect(failure).toHaveBeenCalledTimes(2);
    expect(writer.view.getByText(words.memoryOnly)).toBeVisible();
    expect(writer.view.queryByText(words.saved)).toBeNull();
    expect(writer.view.queryByText(words.outcome.uncertain)).toBeNull();
    expect(writer.view.queryByRole('spinbutton')).toBeNull();
    for (const name of [words.retry, words.refreshReceipts, words.loadWinner]) {
      expect(writer.view.queryByRole('button', { name })).toBeNull();
    }
    reader.check(42, words.saved, false, []);
    expect((await second.store.readShared(owner)).pending).toEqual([]);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await drainReads();
    });
    expect(failure).toHaveBeenCalledTimes(2);
    expect(writer.view.getByText(words.memoryOnly)).toBeVisible();
    expect(await exportFrom(writer.view.getByRole('button', { name: words.export }))).toEqual(withSize(42));
    expect(publish.mock.calls.map(([, change]) => change.id)).toEqual(['X']);
  });

it.each(['refused', 'quota', 'startPublication', 'settle'] as const)(
  'R2 #10: keyboard retry with %s reports the new result and keeps the submitted bytes',
  async outcome => {
    const { writer, reader, first, second, publish, withSize, service, drainReads, barrier, drain } =
      await setup('quota');
    await act(drainReads);
    const user = userEvent.setup();
    const gate = vi.spyOn(first.store, 'startPublication');
    if (outcome === 'refused') gate.mockResolvedValue(false);
    if (outcome === 'startPublication') gate.mockRejectedValue(new Error('cannot dispatch'));
    if (outcome === 'settle') {
      vi.spyOn(first.store, 'settle').mockRejectedValue(new Error('cannot commit outcome'));
    }
    service.next = 'quota';
    await tabUntil(user, words.retry);
    expect(writer.view.getByRole('button', { name: words.retry })).toHaveFocus();
    await user.keyboard('{Enter}');
    const sent = outcome === 'quota' || outcome === 'settle';
    if (outcome === 'startPublication' || outcome === 'settle') {
      expect(await writer.view.findByText(words.memoryOnly)).toBeVisible();
      expect(writer.view.queryByRole('button', { name: words.retry })).toBeNull();
      expect(writer.view.queryByText(failed('quota'))).toBeNull();
      expect(writer.view.queryByRole('spinbutton')).toBeNull();
    } else {
      const alert = await writer.view.findByRole('alert');
      expect(alert).toHaveTextContent(sent ? words.retryFailed : words.retryBlocked);
      expect(alert).toHaveFocus();
      expect(writer.view.getByRole('button', { name: words.retry })).toBeEnabled();
      expect(writer.view.getByText(failed('quota'))).toBeVisible();
      await user.tab();
      expect(alert).not.toHaveFocus();
    }
    expect(gate).toHaveBeenCalledOnce();
    expect(publish.mock.calls.map(([, change]) => change.id)).toEqual(sent ? ['X'] : []);
    expect((await second.store.readShared(owner)).pending.map(change => change.id)).toEqual(['X']);
    expect(await exportFrom(writer.view.getByRole('button', { name: words.export }))).toEqual(withSize(42));
    if (outcome === 'refused' || outcome === 'quota') {
      gate.mockRestore();
      service.next = undefined;
      await tabUntil(user, words.retry);
      const delivered = barrier();
      const settled = vi.spyOn(first.store, 'settle');
      await user.keyboard('{Enter}');
      await act(async () => {
        await vi.waitFor(() => expect(settled).toHaveBeenCalledOnce());
        await settled.mock.results[0].value;
      });
      await drain(delivered);
      writer.check(42, words.saved, false, []);
      reader.check(42, words.saved, false, []);
      expect(writer.view.queryByRole('alert')).toBeNull();
      expect(publish.mock.calls.map(([, change]) => change.id)).toEqual(sent ? ['X', 'X'] : ['X']);
      expect((await second.store.readShared(owner)).pending).toEqual([]);
    }
  });

it('C66 C73: a late refusal after unmount removes the other editor’s unresolved notice',
  async () => {
    const { writer, reader, first, second, publish, barrier, drain } = await setup('quota');
    const gate = createGate();
    publish.mockImplementationOnce(async () => {
      await gate.paused;
      return { kind: 'failed', code: 'quota', definitive: true };
    });
    const held = barrier();
    writer.press(words.retry);
    await act(async () => { await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce()); });
    reader.press(words.loadWinner);
    reader.press(words.confirmWinner);
    await reader.view.findByText(words.winnerLoaded);
    await drain(held);
    reader.check(40, words.saved, false, [words.exportCopy(1), words.refreshReceipts]);
    expect(reader.view.getByText(words.outcome.uncertain)).toBeVisible();
    writer.unmount();
    await first.store.close();
    const settle = vi.spyOn(first.store, 'settle');
    const settled = barrier();
    await act(async () => {
      gate.release();
      await vi.waitFor(() => expect(settle).toHaveBeenCalledOnce());
      await settle.mock.results[0].value;
    });
    await drain(settled, true);
    reader.check(40, words.saved, false, [words.exportCopy(1)]);
    expect(reader.view.getByText(words.outcome.rejected)).toBeVisible();
    expect(reader.view.queryByText(words.outcome.uncertain)).toBeNull();
    expect((await second.store.readShared(owner)).unresolvedIds).toEqual([]);
    expect(publish.mock.calls.map(([, change]) => change.id)).toEqual(['X']);
  });

it('R2 #8/#10: a failed retry settlement keeps the previously offered pending export from the peer',
  async () => {
    const { writer, reader, first, second, service, publish, barrier, drain, settleFromPeer,
      withSize, initial } = await setup('offline');
    await settleFromPeer('retry');
    const pending = barrier();
    const base = await first.store.readShared(owner);
    const queued = await first.store.commit(owner, 'writer', base, withSize(45), base.selection, 'Y');
    await first.store.startPublication!(owner, queued, () => {}, 'Y');
    service.next = 'offline';
    const result = await publish(owner, queued.pending[0]);
    if (result.kind !== 'failed') throw new Error(result.kind);
    await first.store.settle(owner, 'writer', 'Y', result.code);
    await drain(pending);
    reader.check(42, failed('offline'), true, initial);
    const button = reader.view.getByRole('button', { name: words.exportHeld(1) });
    expect(await exportFrom(button)).toEqual(withSize(45));

    const held = createGate();
    service.wait = held.paused;
    service.next = 'quota';
    const dispatch = barrier();
    vi.spyOn(second.store, 'settle').mockRejectedValue(new Error('cannot commit outcome'));
    const user = userEvent.setup();
    await tabUntil(user, words.retry);
    expect(reader.view.getByRole('button', { name: words.retry })).toHaveFocus();
    await user.keyboard('{Enter}');
    await drain(dispatch);
    expect(reader.view.getByText(words.saving)).toBeVisible();
    await act(async () => held.release());
    expect(await reader.view.findByText(words.memoryOnly)).toBeVisible();
    const files = reader.view.getAllByRole('button', { name: /ファイルに書き出す$/ });
    expect(files).toHaveLength(2);
    expect(await exportFrom(files[0])).toEqual(withSize(42));
    expect(await exportFrom(files[1])).toEqual(withSize(45));
    writer.check(42, failed('offline'), true, initial);
    expect(publish.mock.calls.map(([, change]) => change.id)).toEqual(['X', 'Y', 'Y']);
  });
