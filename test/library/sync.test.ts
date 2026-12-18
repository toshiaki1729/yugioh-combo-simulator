import { describe, expect, it, vi } from 'vitest';
import { encodeLibrary, readLibrary, recordKey } from '../../src/library';
import { valueOf } from '../core/helpers/branchRoute';
import { cases, checkExport, makeRecords, setupClient, startAccount } from './syncScene';

describe.each(cases)('$kind', ({ kind, key }) => {
  const testName = kind === 'deletion' ? 'refuses an obsolete deletion without a conflict copy'
    : 'preserves the second tab’s exact conflicting change across reload without sending it';
  it(testName, async () => {
    const { client, store, remote, base, edit, read } = await startAccount();
    const second = setupClient(store, remote, 'second');
    const stale = await second.client.open('A');
    const winner = edit(kind, 'first');
    const loser = edit(kind, 'second');
    second.statuses.length = 0;
    await client.save(base, winner, base.selection);
    await client.whenIdle();
    const pending = await second.client.save(stale, loser, stale.selection);
    await second.client.whenIdle();
    if (kind === 'deletion') {
      expect(pending.refusal?.code).toBe('stale-library');
      expect(await second.client.listConflicts()).toEqual([]);
      second.client.close();
      const restored = await second.client.open('A');
      checkExport(restored, winner);
      expect(restored.pending).toEqual([]);
      await second.client.retry();
      expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'tab-2']);
      return;
    }
    expect(pending.conflict).toBe(true);
    expect(second.statuses.at(-1)).toMatchObject({ kind: 'conflict', keys: expect.arrayContaining([key]) });
    second.client.close();
    const restored = await second.client.open('A');
    checkExport(restored, loser);
    expect(restored.pending.at(-1)?.entries).toContainEqual({
      key, value: loser[key] ?? null, baseRevision: stale.revisions[key],
    });
    await second.client.retry();
    expect(second.statuses).not.toContainEqual({ kind: 'saved' });
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'tab-2']);
    expect((await read()).records).toEqual(winner);
  });

  it('accepts a lost acknowledgement by the same ID exactly once', async () => {
    const { client, remote, base, edit, read, statuses } = await startAccount();
    remote.next = 'lost';
    const next = edit(kind, 'second');
    await client.save(base, next, base.selection);
    await client.whenIdle();
    expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'offline' });
    const [change] = (await read()).pending;
    expect(remote.accepted.get(change.id)).toBe('A');
    await client.retry();
    expect(statuses.at(-1)).toEqual({ kind: 'saved' });
    expect(remote.requests.slice(-2).map(row => row.change.id)).toEqual([change.id, change.id]);
    expect(remote.accepted.size).toBe(2);
    expect((await read()).pending).toEqual([]);
  });

  it('keeps a newer remote revision intact when retrying an older base', async () => {
    const { client, remote, base, edit, read, statuses } = await startAccount();
    remote.next = 'offline';
    const local = edit(kind, 'second');
    await client.save(base, local, base.selection);
    await client.whenIdle();
    const newer = edit(kind, 'first');
    expect(await remote.publish('A', { id: 'another-device',
      entries: [{ key, value: newer[key], baseRevision: base.revisions[key] }] }))
      .toMatchObject({ kind: 'acknowledged' });
    await client.retry();
    expect(statuses.at(-1)).toMatchObject({ kind: 'conflict', keys: expect.arrayContaining([key]) });
    expect(statuses).not.toContainEqual({ kind: 'saved' });
    expect(remote.records.get(JSON.stringify(['A', key]))).toBe(newer[key]);
    expect((await read()).pending).toMatchObject([{ error: 'conflict' }]);
    client.close();
    checkExport(await client.open('A'), local);
    await client.retry();
    expect(remote.requests).toHaveLength(4);
    expect(statuses.at(-1)?.kind).toBe('conflict');
  });

  it.each(['offline', 'expired', 'quota', 'wrong'] as const)(
    'persists %s until the correct acknowledgement after reload', async issue => {
      const { client, remote, base, edit, statuses, read } = await startAccount();
      remote.next = issue;
      const local = edit(kind, 'second');
      await client.save(base, local, base.selection);
      await client.whenIdle();
      const code = issue === 'wrong' ? 'acknowledgement' : issue;
      expect(statuses).toContainEqual({ kind: 'saving' });
      expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code });
      expect(statuses).not.toContainEqual({ kind: 'saved' });
      client.close();
      const restored = await client.open('A');
      expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code });
      checkExport(restored, local);
      expect(restored.pending).toMatchObject([{ id: 'tab-2', error: code }]);
      await client.retry();
      expect((await read()).pending).toEqual([]);
      expect(statuses.at(-1)).toEqual({ kind: 'saved' });
    });
});

it('refuses deletion over damage until recovery and never sends the damaged payload', async () => {
  const { client, remote, base, edit, statuses, read } = await startAccount();
  const key = recordKey('card', 'route', '90001');
  const locked = await client.save(base, { ...base.records, [key]: ' {' }, base.selection);
  await client.whenIdle();
  const removed = edit('deletion', 'second');
  const before = await read();
  const refused = await client.save(locked, removed, locked.selection);
  await client.whenIdle();
  expect(refused.refusal?.code).toBe('deletion-pending');
  expect(await read()).toEqual(before);
  expect(await client.listConflicts()).toEqual([]);
  client.close();
  await client.open('A');
  await client.retry();
  vi.spyOn(remote, 'read').mockRejectedValueOnce(Error('offline'));
  expect((await client.loadWinner()).kind).toBe('failed');
  expect(await read()).toEqual(before);
  expect(await client.listConflicts()).toEqual([]);
  const loaded = await client.loadWinner();
  if (loaded.kind !== 'loaded') throw Error(loaded.code);
  expect(loaded.archivedChangeIds).toEqual(['tab-2']);
  expect(loaded.snapshot.pending).toEqual([]);
  checkExport(loaded.snapshot, base.records);
  checkExport({ ...loaded.snapshot, records: loaded.copies[0].records }, locked.records);
  expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1']);
  await client.save(loaded.snapshot, removed, loaded.snapshot.selection);
  await client.whenIdle();
  expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'tab-4']);
  const latest = await read();
  expect(latest.records).toEqual(removed);
  expect(latest.pending).toEqual([]);
  expect(await client.listConflicts()).toMatchObject([{ id: 'tab-2', records: locked.records }]);
  expect(statuses.at(-1)).toEqual({ kind: 'saved' });
});

it('suspends publication of a damaged route without blocking a separate deck edit', async () => {
  const { client, remote, base, edit, statuses, read } = await startAccount();
  const key = recordKey('card', 'route', '90001');
  const damaged = { ...base.records, [key]: ' {' };
  const locked = await client.save(base, damaged, base.selection);
  await client.whenIdle();
  expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'damaged' });
  const next = { ...edit('deck', 'changed'), [key]: ' {' };
  await client.save(locked, next, locked.selection);
  await client.whenIdle();
  await client.retry();
  expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'tab-3']);
  const latest = await read();
  checkExport(latest, next);
  expect(latest.pending).toMatchObject([{ id: 'tab-2' }]);
  expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'damaged' });
});

describe.each(['deck', 'environment'] as const)('pending %s', parent => {
  it.each(['offline', 'conflict'] as const)('keeps dependents behind a parent with %s', async issue => {
    const { client, remote, read, statuses } = setupClient();
    const library = readLibrary(makeRecords().records);
    const key = recordKey(parent, parent === 'deck' ? 'small' : 'environment');
    const decks = library.decks.map(deck => ({ ...deck, warnings: { ...deck.warnings,
      environmentId: parent === 'environment' ? 'environment' : null } }));
    const records = valueOf(encodeLibrary({ ...library, decks,
      environments: parent === 'environment' ? library.environments : [] }));
    await client.open('A');
    const empty = await client.consent(true);
    if (issue === 'conflict') remote.revisions.set(JSON.stringify(['A', key]), 'other');
    else remote.next = issue;
    let saved = await client.save(empty, { [key]: records[key] }, empty.selection);
    await client.whenIdle();
    if (parent === 'environment') {
      const deck = recordKey('deck', 'small');
      saved = await client.save(saved, { ...saved.records, [deck]: records[deck] }, empty.selection);
      await client.whenIdle();
    }
    await client.save(saved, records, empty.selection);
    await client.whenIdle();
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1']);
    expect(remote.records.size).toBe(0);
    const pending = (await read()).pending;
    expect(pending.length).toBe(parent === 'environment' ? 3 : 2);
    await client.retry();
    if (issue === 'conflict') {
      expect(remote.requests).toHaveLength(1);
      expect(statuses.at(-1)?.kind).toBe('conflict');
      return;
    }
    expect(remote.requests.slice(1).map(row => row.change.id)).toEqual(pending.map(row => row.id));
    expect(statuses.at(-1)?.kind).toBe('saved');
    for (const [address, value] of Object.entries(records)) {
      expect(remote.records.get(JSON.stringify(['A', address]))).toBe(value);
    }
  });
});

