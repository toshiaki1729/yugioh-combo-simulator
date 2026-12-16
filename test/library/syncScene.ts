import { checkPublication, getDependencies, type RemoteImage } from '../../src/library/publication';
import { getScope } from '../../src/library/records';
import { expect } from 'vitest';
import {
  deleteLibraryRoute, encodeLibrary, exportLibrary, parseLibraryExport, readLibrary,
  recordKey, renameLibraryRoute, type LibraryRecords,
} from '../../src/library';
import { createMemoryStore, type LibraryStore, type PendingChange, type StoreSnapshot }
  from '../../src/library/store';
import { createLibraryClient, type LibraryRemote, type PublishResult, type SaveStatus }
  from '../../src/library/sync';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { roundTrip } from './roundTrip';

export class FakeRemote implements LibraryRemote {
  requests: { owner: string; change: PendingChange }[] = [];
  accepted = new Map<string, string>();
  revisions = new Map<string, string>();
  editRevisions = new Map<string, string>();
  records = new Map<string, string>();
  live = new Set<string>();
  parents = new Map<string, string[]>();
  next?: 'offline' | 'expired' | 'quota' | 'lost' | 'wrong';
  wait?: Promise<void>;

  async isAcknowledged(owner: string, id: string) {
    return this.accepted.get(id) === owner;
  }

  async read(owner: string) {
    const getRows = <Value>(values: Map<string, Value>): Record<string, Value> => Object.fromEntries(
      [...values].flatMap(([address, value]) => {
        const [uid, key] = JSON.parse(address);
        return owner === uid ? [[key, value] as const] : [];
      }));
    const records = getRows(this.records);
    const revisions = getRows(this.revisions);
    const missing = Object.keys(revisions).filter(key =>
      this.live.has(JSON.stringify([owner, key])) && !Object.hasOwn(records, key));
    const image: RemoteImage = { records, revisions, missing, parents: getRows(this.parents),
      editRevisions: getRows(this.editRevisions) };
    return { kind: 'loaded' as const, image };
  }

  async publish(owner: string, change: PendingChange): Promise<PublishResult> {
    this.requests.push({ owner, change });
    await this.wait;
    const issue = this.next;
    this.next = undefined;
    if (issue === 'wrong') return { kind: 'acknowledged', changeId: 'different' };
    if (issue === 'offline') return { kind: 'failed', code: issue };
    if (issue === 'quota' || issue === 'expired') {
      return { kind: 'failed', code: issue, definitive: true };
    }
    if (this.accepted.get(change.id) !== owner) {
      const address = (key: string) => JSON.stringify([owner, key]);
      const result = checkPublication((await this.read(owner)).image, change);
      if (result === 'conflict') return { kind: 'conflict' };
      if (result !== 'ok') return { kind: 'failed', code: result, definitive: true };
      this.accepted.set(change.id, owner);
      for (const { key, value } of change.entries) {
        const id = address(key);
        if (change.guards?.includes(key) && this.revisions.has(id)) {
          this.editRevisions.set(id, this.editRevisions.get(id) ?? this.revisions.get(id)!);
        } else this.editRevisions.delete(id);
        this.revisions.set(id, change.id);
        if (value === null) {
          this.records.delete(id);
          this.live.delete(id);
          this.parents.delete(id);
        } else {
          this.records.set(id, value);
          this.live.add(id);
          if (key === getScope(key)) this.parents.set(id, getDependencies(key, { [key]: value }));
        }
      }
    }
    if (issue === 'lost') return { kind: 'failed', code: 'offline' };
    return { kind: 'acknowledged', changeId: change.id };
  }
}

export function setupClient(store: LibraryStore = createMemoryStore(), remote = new FakeRemote(),
  clientId = 'tab') {
  let id = 0;
  const statuses: SaveStatus[] = [];
  const memoryOnly = new Map<string | null, StoreSnapshot>();
  const client = createLibraryClient({ store, remote, clientId, memoryOnly,
    createChangeId: () => `${clientId}-${++id}`, onStatus: status => statuses.push(status) });
  const read = (owner: string | null = 'A') => store.read(owner, clientId);
  return { client, store, remote, statuses, read, memoryOnly };
}

export function checkExport(snapshot: StoreSnapshot, records: LibraryRecords) {
  const text = valueOf(exportLibrary(snapshot.records, { appVersion: 'test', exportedAt: 'now' }));
  expect(valueOf(parseLibraryExport(text)).records).toEqual(records);
}

export const cases = [
  { kind: 'route', key: recordKey('route', 'route') },
  { kind: 'deck', key: recordKey('deck', 'small') },
  { kind: 'environment', key: recordKey('environment', 'environment') },
  { kind: 'deletion', key: recordKey('route', 'route') },
] as const;

export function makeRecords() {
  const editor = fromSession(scene());
  const saved = roundTrip(editor.book, editor.session.catalog);
  const initial = { ...readLibrary(saved.records),
    environments: [{ id: 'environment', name: '環境', cardIds: [], revision: 1 }] };
  const records = valueOf(encodeLibrary(initial));
  function edit(kind: typeof cases[number]['kind'], name: string) {
    let changed = initial;
    if (kind === 'deletion' && name === 'second') {
      return valueOf(encodeLibrary(deleteLibraryRoute(initial, saved.id)));
    }
    if (kind === 'deck') {
      changed = { ...initial, decks: [{ ...initial.decks[0], name, revision: '2' }] };
    } else if (kind === 'environment') {
      changed = { ...initial, environments: [{ ...initial.environments[0], name, revision: 2 }] };
    } else {
      changed = { ...initial, routes: [valueOf(renameLibraryRoute(initial.routes[0], name))] };
    }
    return valueOf(encodeLibrary(changed));
  }
  return { records, edit };
}

export async function startAccount() {
  const setup = setupClient();
  const { client, read } = setup;
  const { records, edit } = makeRecords();
  await client.open('A');
  const empty = await client.consent(true);
  await client.save(empty, records, empty.selection);
  await client.whenIdle();
  const base = await read();
  expect(base.pending).toEqual([]);
  setup.statuses.length = 0;
  return { ...setup, base, edit };
}
