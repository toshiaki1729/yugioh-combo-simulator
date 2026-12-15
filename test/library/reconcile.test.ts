import { expect, it, vi } from 'vitest';
import {
  addLibraryRoute, advanceStoreSnapshot, encodeLibrary, readLibrary, recordKey,
  renameLibraryRoute,
} from '../../src/library';
import { valueOf } from '../core/helpers/branchRoute';
import { commitBareProcedure, commitBookAction } from '../../src/moves';
import { monster, scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { checkExport, setupClient, startAccount } from './syncScene';

const owner = 'A';
const deck = recordKey('deck', 'small');
const header = recordKey('route', 'route');

it.each(['deck', 'environment'] as const)(
  'archives the queued %s edit on explicit recovery of an unreadable remote version', async kind => {
    const { client, base, remote, edit, read } = await startAccount();
    const key = kind === 'deck' ? deck : recordKey('environment', 'environment');
    const local = edit(kind, 'pending');
    remote.next = 'offline';
    await client.save(base, local, base.selection);
    await client.whenIdle();
    remote.records.set(JSON.stringify([owner, key]), ' {');
    expect((await client.loadWinner()).kind).toBe('loaded');
    const before = remote.requests.length;
    await client.open(owner);
    await client.retry();
    expect(remote.requests).toHaveLength(before);
    const reopened = await read();
    checkExport(reopened, { ...base.records, [key]: ' {' });
    expect(reopened.pending).toEqual([]);
    expect(await client.listHeldChanges()).toEqual([]);
    const copies = await client.listConflicts();
    expect(copies.map(copy => copy.id)).toEqual(['tab-2']);
    checkExport({ ...reopened, records: copies[0].records }, local);
  });

it('C53: resumes fourth until recovery, then reopens the winner with four ordered copies',
  async () => {
    const { base, store, remote, edit, client } = await startAccount();
    const first = await store.commit(owner, 'tab', base, edit('deck', 'first'), base.selection, 'a');
    const other = setupClient(store, remote, 'other').client;
    const second = await store.commit(owner, 'other', first, edit('deck', 'second'), base.selection, 'b');
    await store.commit(owner, 'tab', second, edit('deck', 'third'), base.selection, 'c');
    const fourth = edit('deck', 'fourth');
    await store.commit(owner, 'other', second, fourth, base.selection, 'd');
    const winner = edit('deck', 'winner');
    const change = advanceStoreSnapshot(base, winner, base.selection, 'device').pending[0];
    expect((await remote.publish(owner, change)).kind).toBe('acknowledged');
    await client.retry();
    checkExport(await other.open(owner), fourth);
    expect((await client.loadWinner()).kind).toBe('loaded');
    checkExport(await client.open(owner), winner);
    const reopened = await other.open(owner);
    checkExport(reopened, winner);
    expect(reopened.pending).toEqual([]);
    expect(reopened.conflict).toBe(false);
    const copies = await other.listConflicts();
    expect(copies.map(copy => copy.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(copies.map(copy => copy.clientId)).toEqual(['tab', 'other', 'tab', 'other']);
    ['first', 'second', 'third', 'fourth'].forEach((name, index) =>
      checkExport({ ...reopened, records: copies[index].records }, edit('deck', name)));
  });

it.each([true, false])(
  'archives a sibling rename and competing creation on the same deck guard (retry %s)',
  async retry => {
    const { base, store, remote, edit, client, read } = await startAccount();
    const source = readLibrary(base.records);
    const creation = (id: string) => valueOf(encodeLibrary(valueOf(addLibraryRoute(source,
      { ...source.routes[0], id }))));
    const winner = creation('winner');
    const change = advanceStoreSnapshot(base, winner, base.selection, 'device').pending[0];
    expect((await remote.publish(owner, change)).kind).toBe('acknowledged');
    const loser = creation('loser');
    await client.save(base, loser, base.selection);
    await client.whenIdle();
    expect((await read()).conflict).toBe(true);
    const title = edit('route', 'pending')[header];
    const renamed = { ...loser, [header]: title };
    const pendingId = retry ? 'tab-3' : 'rename';
    if (retry) {
      remote.next = 'offline';
      await client.save(await read(), renamed, base.selection);
      await client.whenIdle();
      expect(remote.requests.at(-1)?.change.id).toBe(pendingId);
    } else {
      await store.commit(owner, 'tab', await read(), renamed, base.selection, pendingId);
    }
    const result = await client.loadWinner();
    if (result.kind !== 'loaded') throw Error(result.code);
    expect(result.snapshot.pending).toEqual([]);
    checkExport(result.snapshot, winner);
    expect(result.archivedChangeIds).toEqual([pendingId]);
    const copies = await client.listConflicts();
    expect(copies.map(copy => copy.id)).toEqual(['tab-2', pendingId]);
    checkExport({ ...result.snapshot, records: copies[0].records }, loser);
    checkExport({ ...result.snapshot, records: copies[1].records }, renamed);
    const requests = remote.requests.length;
    await client.retry();
    expect(remote.requests).toHaveLength(requests);
    expect((await remote.read(owner)).image.records).toEqual(winner);
    expect((await read()).pending).toEqual([]);
  });

it('flags a deleted environment needed only by an earlier offline assignment and keeps both copies',
  async () => {
    const { base, remote, client, read, statuses } = await startAccount();
    const source = readLibrary(base.records);
    const other = { ...source.environments[0], id: 'other' };
    const rows = { ...source, environments: [...source.environments, other] };
    const previous = valueOf(encodeLibrary(rows));
    await client.save(base, previous, base.selection);
    await client.whenIdle();
    const initial = await read();
    const assigned = valueOf(encodeLibrary({ ...rows, decks: rows.decks.map(row => ({
      ...row, warnings: { ...row.warnings, environmentId: 'environment' },
    })) }));
    const cleared = valueOf(encodeLibrary({ ...rows, decks: rows.decks.map(row => ({
      ...row, name: 'local',
    })) }));
    remote.next = 'offline';
    const offline = await client.save(initial, assigned, base.selection);
    await client.whenIdle();
    const local = await client.save(offline, cleared, base.selection);
    await client.whenIdle();
    const winner = valueOf(encodeLibrary({ ...rows, environments: [{ ...other, name: 'winner' }] }));
    const change = advanceStoreSnapshot(initial, winner, base.selection, 'device').pending[0];
    expect((await remote.publish(owner, change)).kind).toBe('acknowledged');
    const conflict = valueOf(encodeLibrary({ ...readLibrary(cleared),
      environments: [rows.environments[0], { ...other, name: 'conflict' }] }));
    await client.save(local, conflict, base.selection);
    await client.whenIdle();
    expect((await read()).conflict).toBe(true);
    const result = await client.loadWinner();
    if (result.kind !== 'loaded') throw Error(result.code);
    await client.retry();
    expect(statuses.at(-1)).toEqual({ kind: 'saved' });
    checkExport(result.snapshot, winner);
    expect(result.snapshot.pending).toEqual([]);
    const copies = await client.listConflicts();
    expect(copies.map(copy => copy.id)).toEqual(['tab-3', 'tab-4', 'tab-5']);
    checkExport({ ...initial, records: copies[0].records }, assigned);
    checkExport({ ...initial, records: copies[1].records }, cleared);
    checkExport({ ...initial, records: copies[2].records }, conflict);
    expect((await client.loadWinner()).kind).toBe('loaded');
    checkExport(await read(), winner);
    expect((await read()).pending).toEqual([]);
    expect((await remote.read(owner)).image.records).toEqual(winner);
  });

it('keeps a damaged remote card read-only across reload and retry until a healthy read',
  async () => {
    const { base, remote, client, read, edit } = await startAccount();
    const card = recordKey('card', 'route', '90001');
    const address = JSON.stringify([owner, card]);
    const raw = ' {';
    remote.records.set(address, raw);
    const pending = edit('route', 'new title');
    await client.save(base, pending, base.selection);
    await client.whenIdle();
    expect((await read()).pending[0].error).toBe('damaged');
    expect(await client.listPendingChanges()).toMatchObject([
      { id: 'tab-2', outcome: 'rejected', awaitingReceipt: false },
    ]);
    const attempts = remote.requests.length;
    expect((await client.loadWinner()).kind).toBe('loaded');
    client.close();
    const reopened = await client.open(owner);
    expect(reopened.records[card]).toBe(raw);
    expect(reopened.revisions[card]).toBe(base.revisions[card]);
    const library = readLibrary(reopened.records);
    expect(library.lockedRoutes?.has('route')).toBe(true);
    expect(renameLibraryRoute(library.routes[0], 'again').ok).toBe(false);
    expect(reopened.pending).toEqual([]);
    const copies = await client.listConflicts();
    expect(copies.map(copy => copy.id)).toEqual(['tab-2']);
    expect(copies[0]).toMatchObject({
      outcome: 'rejected', rejectionReason: 'damaged', awaitingReceipt: false,
    });
    checkExport({ ...reopened, records: copies[0].records }, pending);
    await client.retry();
    await client.retry();
    expect(remote.requests).toHaveLength(attempts);
    remote.records.set(address, base.records[card]);
    expect((await client.loadWinner()).kind).toBe('loaded');
    checkExport(await read(), base.records);
    await client.retry();
    expect(remote.requests).toHaveLength(attempts);
    expect((await read()).pending).toEqual([]);
    expect((await remote.read(owner)).image.records).toEqual(base.records);
    expect(await client.listConflicts()).toEqual(copies);
  });

it('keeps the original route export when an unrelated winner read discovers its deletion',
  async () => {
    const { base, remote, client, edit } = await startAccount();
    const pending = edit('route', 'offline');
    remote.next = 'offline';
    await client.save(base, pending, base.selection);
    await client.whenIdle();
    const deleted = edit('deletion', 'second');
    const change = advanceStoreSnapshot(base, deleted, base.selection, 'device').pending[0];
    expect((await remote.publish(owner, change)).kind).toBe('acknowledged');
    const result = await client.loadWinner();
    if (result.kind !== 'loaded') throw Error(result.code);
    expect(result.snapshot.conflict).toBe(false);
    checkExport(result.snapshot, deleted);
    expect(readLibrary(result.snapshot.records).problems).toEqual([]);
    expect((await client.listConflicts())[0].records).toEqual(pending);
    expect((await client.loadWinner()).kind).toBe('loaded');
    checkExport(await client.open(owner), deleted);
  });

it.each([false, true])(
  'never combines a pending rename with newer remote moves on the same route (local damage %s)',
  async damaged => {
    const { base, remote, client, edit } = await startAccount();
    const pending = edit('route', 'offline');
    const card = recordKey('card', 'route', '90001');
    const local = damaged ? { ...pending, [card]: ' {' } : pending;
    remote.next = 'offline';
    await client.save(base, local, base.selection);
    await client.whenIdle();
    remote.next = undefined;
    const library = readLibrary(base.records);
    const editor = valueOf(commitBookAction(fromSession(scene()), session =>
      commitBareProcedure(session, { kind: 'normal', materials: [],
        card: session.opening.hand[0].card.instanceId, destination: monster(0) })));
    const updated = valueOf(encodeLibrary({ ...library,
      routes: [{ ...library.routes[0], book: editor.book }] }));
    const environment = recordKey('environment', 'environment');
    const newer = { ...updated, [environment]: base.records[environment] };
    const change = advanceStoreSnapshot(base, newer, base.selection, 'device').pending[0];
    expect((await remote.publish(owner, change)).kind).toBe('acknowledged');
    const result = await client.loadWinner();
    if (result.kind !== 'loaded') throw Error(result.code);
    expect(result.snapshot.conflict).toBe(false);
    checkExport(result.snapshot, newer);
    const [copy] = await client.listConflicts();
    checkExport({ ...result.snapshot, records: copy.records }, local);
    expect(!!readLibrary(copy.records).lockedRoutes?.has('route')).toBe(damaged);
    expect((await remote.read(owner)).image.records).toEqual(newer);
  });

it.each(['missing', 'malformed'])(
  'refuses a stale edit after loading a %s remote route header with another edit pending',
  async kind => {
    const { base, remote, client, read, edit } = await startAccount();
    const pending = edit('route', 'pending');
    remote.next = 'offline';
    const stale = await client.save(base, pending, base.selection);
    await client.whenIdle();
    const { image } = await remote.read(owner);
    const records = { ...image.records };
    if (kind === 'missing') delete records[header];
    else records[header] = ' {';
    const missing = kind === 'missing' ? [header] : [];
    vi.spyOn(remote, 'read').mockResolvedValueOnce({
      kind: 'loaded', image: { ...image, records, missing },
    });
    expect((await client.loadWinner()).kind).toBe('loaded');
    const before = await read();
    expect(before.records[header]).toBe(records[header]);
    expect(before.revisions[header]).toBe(base.revisions[header]);
    expect(before.missing).toEqual(missing);
    const editRecords = edit('route', 'newer');
    const staleEdit = await client.save(stale, editRecords, base.selection);
    expect(staleEdit.refusal?.code).toBe('invalid-record');
    const currentEdit = await client.save(before, editRecords, before.selection);
    expect(currentEdit.refusal?.code).toBe('invalid-record');
    expect(await read()).toEqual(before);
    const count = remote.requests.length;
    await client.retry();
    expect(remote.requests).toHaveLength(count);
    expect(before.pending).toEqual([]);
    const copies = await client.listConflicts();
    expect(copies.map(copy => copy.id)).toEqual(['tab-2']);
    checkExport({ ...before, records: copies[0].records }, pending);
  });
