import { matchesRecord } from '../../core';
import {
  importLibraryRecords, previewLibraryImport, type createLibraryClient, type LibraryRemote,
  type LibraryStore, type StoreSnapshot,
} from '../../library';
import { editorMessages } from '../editorMessages';
import { accountMessages as words } from './accountMessages';

interface Inputs {
  client: ReturnType<typeof createLibraryClient>;
  store: LibraryStore;
  remote: LibraryRemote;
  clientId: string;
  isActive: () => boolean;
  pending: Map<string | null, Promise<void>>;
  memoryOnly: Map<string | null, StoreSnapshot>;
}

/** ログイン時の読み込みで、ほかのタブの送信待ちを控えに移さない。 */
export function createAccountLibrary(inputs: Inputs) {
  const { store, client, clientId, remote, pending, memoryOnly, isActive } = inputs;

  async function load(base: StoreSnapshot) {
    const { owner } = base;
    if (!owner || !base.consent || memoryOnly.has(owner) || base.pending.length
      || base.conflict || base.unresolvedIds?.length || !remote.read || !store.reconcile) {
      return { snapshot: base };
    }
    const failure = { snapshot: base, problem: words.readFailed };
    try {
      const result = await remote.read(owner);
      if (!isActive()) return failure;
      if (result.kind === 'failed') {
        return { ...failure, problem: words.readFailed + editorMessages.reasons[result.code] };
      }
      const { image } = result;
      if (matchesRecord(base.revisions, image.revisions)
        && matchesRecord(base.records, image.records)
        && matchesRecord(base.missing ?? [], image.missing)) return { snapshot: base };
      // 共有区画の送信待ちに出ない、別のタブの競合中の表示も自動では切り替えない。
      const copies = await store.listConflicts(owner);
      for (const tab of new Set(copies.map(copy => copy.clientId))) {
        if ((await store.read(owner, tab)).isLocalConflict) return failure;
      }
      // 読み始めた時点の版を渡す。途中で別のタブが書き込めば取り込みは成立しない。
      const saved = await store.reconcile(owner, clientId, base, image, isActive);
      if (!isActive()) return failure;
      const snapshot = await client.open(owner);
      return { snapshot, problem: saved ? undefined : words.readFailed };
    } catch {
      return failure;
    }
  }

  async function prepare(base: StoreSnapshot): Promise<{
    snapshot: StoreSnapshot; problem?: string; guest?: StoreSnapshot;
  }> {
    const loaded = await load(base);
    if (loaded.problem || !isActive() || !base.consent) return loaded;
    try {
      await pending.get(null);
      const guest = memoryOnly.get(null) ?? await store.read(null, clientId);
      return Object.keys(guest.records).length ? { ...loaded, guest } : loaded;
    } catch {
      return { ...loaded, problem: words.moveFailed };
    }
  }

  async function move(base: StoreSnapshot, guest: StoreSnapshot) {
    const latest = memoryOnly.get(null) ?? await store.read(null, clientId).catch(() => undefined);
    if (!latest || !isActive() || !matchesRecord(guest.records, latest.records)
      || !matchesRecord(guest.revisions, latest.revisions)) {
      return { problem: words.guestChanged };
    }
    const rows = previewLibraryImport(base.records, guest.records);
    const choices = Object.fromEntries(rows.map(row => [row.key, 'copy' as const]));
    const merged = importLibraryRecords(base.records, guest.records, choices);
    if (!merged.ok) return { problem: merged.diagnostic.reason };
    const selection = Object.keys(base.records).length ? base.selection : guest.selection;
    const { snapshot, isConflict } = await client.saveWithOutcome(base, merged.value, selection);
    if (snapshot.refusal || isConflict || memoryOnly.has(base.owner) || !isActive()) {
      return { snapshot, problem: snapshot.refusal?.reason ?? words.moveFailed };
    }
    // 同一と判定されて書き込みを省いた記録も、別のタブが変更していないか確かめる。
    const changed = rows.some(row => row.status === 'present'
      && row.recordKeys.some(key => snapshot.records[key] !== base.records[key]));
    if (changed) return { snapshot, problem: words.moveFailed };
    // 移行先への書き込みが端末で確定してから、確認した未ログイン時の原文だけを外す。
    if (guest.conflict || memoryOnly.has(null)) return { snapshot, notice: words.retained };
    const empty = { deckId: null, routeId: null, branchId: null };
    const cleared = await store.commit(null, clientId, guest, {}, empty, crypto.randomUUID())
      .catch(() => undefined);
    const retained = !cleared || cleared.refusal || cleared.conflict;
    return { snapshot, notice: retained ? words.retained : words.moved };
  }

  return { prepare, move, consent: () => client.consent(true) };
}

/** ログイン中の保存先に限って使える操作。 */
export type AccountLibrary = ReturnType<typeof createAccountLibrary>;
