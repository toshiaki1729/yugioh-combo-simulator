import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  addLibraryRoute, advanceStoreSnapshot, encodeLibrary, readLibrary, recordKey,
} from '../../src/library';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { valueOf } from '../core/helpers/branchRoute';
import { checkExport, makeRecords, setupClient, startAccount } from './syncScene';
import { getEnvironmentRace } from './parentOrder';

const deck = recordKey('deck', 'small');
const environment = recordKey('environment', 'environment');
const owner = 'A';

it.each([true, false])('C51: stale environment assignment versus deletion, delete first %s',
  async deleteFirst => {
    const { remote, base } = await startAccount();
    const { assignment, deletion } = getEnvironmentRace(base);
    const [first, second] = deleteFirst ? [deletion, assignment] : [assignment, deletion];
    expect((await remote.publish(owner, first.change)).kind).toBe('acknowledged');
    expect((await remote.publish(owner, second.change)).kind).toBe('conflict');
    const fresh = (await remote.read(owner)).image;
    expect(fresh.records).toEqual(first.records);
    expect(readLibrary(fresh.records).problems).toEqual([]);
  });

it.each([true, false])('C52: skips a newly damaged creation without blocking siblings (new pin %s)', async newPin => {
  const { client, remote, base, edit, read } = await startAccount();
  const source = readLibrary(base.records);
  const book = newPin ? fromSession(scene(undefined, [90004, 90003])).book : source.routes[0].book;
  const route = { ...source.routes[0], book };
  const held = valueOf(addLibraryRoute(source, { ...route, id: 'held' }));
  const card = recordKey('card', 'held', '90001');
  const broken = { ...valueOf(encodeLibrary(held)), [card]: ' {' };
  await client.consent(false);
  let local = await client.save(base, valueOf(encodeLibrary(held)), base.selection);
  local = await client.save(local, broken, base.selection);
  const header = recordKey('route', 'route');
  const renamed = { ...broken, [header]: edit('route', 'good')[header] };
  local = await client.save(local, renamed, base.selection);
  const created = valueOf(addLibraryRoute(readLibrary(renamed), { ...route, id: 'new' }));
  const final = valueOf(encodeLibrary(created));
  await client.save(local, final, base.selection);
  await client.consent(true);
  await client.whenIdle();
  await client.retry();
  expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'tab-4', 'tab-5']);
  const downloaded = (await remote.read(owner)).image.records;
  expect(readLibrary(downloaded).routes.map(row => row.id)).toEqual(['route', 'new']);
  expect(downloaded[header]).toEqual(renamed[header]);
  expect(Object.keys(downloaded).some(key => JSON.parse(key)[1] === 'held')).toBe(false);
  expect(readLibrary(downloaded).problems).toEqual([]);
  expect(readLibrary(downloaded).routes[1].book.deck).toEqual(book.deck);
  checkExport(await read(), final);
});

it.each(['deck', 'environment'] as const)(
  'keeps incompatible pending %s X and its successor Y exportable, sends only Z after reload',
  async kind => {
    const factory = new IDBFactory();
    const connect = () => createIndexedDbStore('invalid', factory);
    const { records, edit } = makeRecords();
    const [key, separate] = kind === 'deck' ? [deck, environment] : [environment, deck];
    const raw = JSON.stringify({ ...JSON.parse(records[key]), recordVersion: 'future' });
    const store = connect();
    const before = setupClient(store);
    const initial = await before.client.open(owner);
    let local = await before.client.save(initial, { [key]: raw }, initial.selection);
    const valid = { [key]: edit(kind, 'Y')[key] };
    local = await before.client.save(local, valid, initial.selection);
    const final = { ...valid, [separate]: records[separate] };
    await before.client.save(local, final, initial.selection);
    before.client.close();
    await store.close();
    const reopened = connect();
    const { client, read, statuses, remote } = setupClient(reopened);
    await client.open(owner);
    await client.consent(true);
    await client.whenIdle();
    await client.retry();
    expect(statuses.at(-1)).toEqual({ kind: 'unsaved', code: 'damaged' });
    expect(remote.requests.map(row => row.change.id)).toEqual(['tab-3']);
    expect((await remote.read(owner)).image.records).toEqual({ [separate]: records[separate] });
    const latest = await read();
    expect(latest.pending.map(row => row.id)).toEqual(['tab-1', 'tab-2']);
    checkExport(latest, final);
    const [copy] = await client.listHeldChanges();
    checkExport({ ...latest, records: copy.records }, { [key]: raw });
    await client.open('B');
    expect(await client.listHeldChanges()).toEqual([]);
    await reopened.close();
  });

it('refuses deletion before consent and publishes the creation before a new deletion', async () => {
  const { client, remote, read } = setupClient();
  const base = await client.open(owner);
  const created = await client.save(base, makeRecords().records, base.selection);
  const refused = await client.save(created, {}, base.selection);
  expect(refused.refusal?.code).toBe('deletion-pending');
  expect(await read()).toEqual(created);
  expect(await client.listConflicts()).toEqual([]);
  expect(remote.requests).toEqual([]);
  await client.consent(true);
  await client.whenIdle();
  const acknowledged = await read();
  expect(acknowledged.pending).toEqual([]);
  expect((await remote.read(owner)).image.records).toEqual(created.records);
  await client.save(acknowledged, {}, acknowledged.selection);
  await client.whenIdle();
  expect(remote.requests.map(row => row.change.id)).toEqual(['tab-1', 'tab-3']);
  expect((await remote.read(owner)).image.records).toEqual({});
});

it.each(['route', 'deletion'] as const)('X retries after intervening %s Y only by receipt', async kind => {
  const { base, remote, edit, client } = await startAccount();
  remote.next = 'lost';
  const first = await client.save(base, edit('route', 'X'), base.selection);
  await client.whenIdle();
  const records = edit(kind, 'second');
  const otherDevice = { ...base, ...(await remote.read(owner)).image };
  const second = advanceStoreSnapshot(otherDevice, records, base.selection, 'Y').pending.at(-1)!;
  expect((await remote.publish(owner, second)).kind).toBe('acknowledged');
  await client.retry();
  expect((await remote.read(owner)).image.records).toEqual(records);
  expect((await remote.publish(owner, { ...first.pending[0], id: 'never' })).kind).toBe('conflict');
});
