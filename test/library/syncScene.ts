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
  records = new Map<string, string>();
  next?: 'offline' | 'expired' | 'quota' | 'lost' | 'wrong';
  wait?: Promise<void>;

  async publish(owner: string, change: PendingChange): Promise<PublishResult> {
    this.requests.push({ owner, change });
    await this.wait;
    const issue = this.next;
    this.next = undefined;
    if (issue === 'wrong') return { kind: 'acknowledged', changeId: 'different' };
    if (issue && issue !== 'lost') return { kind: 'failed', code: issue };
    if (this.accepted.get(change.id) !== owner) {
      const address = (key: string) => JSON.stringify([owner, key]);
      for (const { key, baseRevision } of change.entries) {
        if ((this.revisions.get(address(key)) ?? null) !== baseRevision) {
          return { kind: 'conflict' };
        }
      }
      this.accepted.set(change.id, owner);
      for (const { key, value } of change.entries) {
        this.revisions.set(address(key), change.id);
        if (value === null) this.records.delete(address(key));
        else this.records.set(address(key), value);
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
  const client = createLibraryClient({ store, remote, clientId,
    createChangeId: () => `${clientId}-${++id}`, onStatus: status => statuses.push(status) });
  const read = (owner: string | null = 'A') => store.read(owner, clientId);
  return { client, store, remote, statuses, read };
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
