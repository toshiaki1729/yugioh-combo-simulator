import { matchesRecord } from '../core';
import { getLocalFailure, installWorking, installCopies } from './localFailure';
import { readPartitionView } from './partitionViews';
import { getCopies, getPendingCopies } from './reconcile';
import { selectSnapshot } from './selection';
import type { GuardedStore } from './storageGuard';
import type {
  CopyList, LibrarySelection, StoreOwner, StorePartition, StoreSnapshot,
} from './store';

interface History {
  clock: number;
  checkpoint?: StorePartition;
  working?: { version: number; view: StoreSnapshot };
  selection?: { order: number; value: LibrarySelection };
}

// 同じページでクライアントを作り直しても、利用者ごとの未確定分を引き継ぐ。
const histories = Symbol();
type Buffer = Map<StoreOwner, StoreSnapshot> & { [histories]?: Map<StoreOwner, History> };

function historyFor(owner: StoreOwner, buffer: Buffer) {
  const logs = buffer[histories] ??= new Map<StoreOwner, History>();
  let history = logs.get(owner);
  if (!history) {
    history = { clock: 0 };
    logs.set(owner, history);
  }
  return history;
}

/** 保存先から得た確定版と、画面での選択順を別々に管理する。 */
export function createOwnerJournal(owner: StoreOwner, buffer: Buffer, store: GuardedStore,
  clientId: string) {
  const history = historyFor(owner, buffer);
  const begin = () => ++history.clock;

  function record(result: StoreSnapshot | CopyList) {
    const saved = store.partitionOf?.(result);
    if (!saved || saved.current.owner !== owner) return;
    if (!history.checkpoint || (saved.version ?? 0) > (history.checkpoint.version ?? 0)) {
      history.checkpoint = saved;
    }
  }

  // 版情報のない保存先でも、最後に読み直した送信待ちと照合できるようにする。
  let observed: StoreSnapshot | undefined;

  function choose(order: number, value: LibrarySelection) {
    if (history.selection && history.selection.order > order) return;
    history.selection = { order, value };
  }

  function select(view: StoreSnapshot) {
    const choice = history.selection;
    if (!choice || matchesRecord(view.selection, choice.value)) return view;
    const resolved = selectSnapshot(view, choice.value);
    if (resolved.selectionProblem) choice.value = resolved.selection;
    return resolved;
  }

  // 他のタブの更新を通知で知っただけでは、入力の起点になる表示版は進めない。
  function remember(view: StoreSnapshot, version = store.versionOf?.(view) ?? 0) {
    if (!history.working || history.working.version <= version) history.working = { view, version };
  }

  function accept(order: number, result: StoreSnapshot) {
    record(result);
    if (!result.refusal) {
      choose(order, result.selection);
      remember(result);
    }
  }

  function adopt(result: StoreSnapshot, changeId?: string) {
    const saved = history.checkpoint;
    let view = saved ? readPartitionView(saved, clientId) : observed ?? result;
    const change = result.pending.find(row => row.id === changeId);
    // 他のタブが同じ内容を確定しても、次の入力に未確認の版を使わせない。
    const prior = history.working;
    const superseded = prior && prior.version > (store.versionOf?.(result) ?? 0);
    if (change && superseded) view = prior.view;
    else if (change && (result.recoveryVersion !== view.recoveryVersion
      || change.entries.some(({ key }) => result.revisions[key] !== view.revisions[key]))) {
      view = { ...result, shared: saved?.current ?? view };
    }
    view = select(view);
    remember(view, saved?.version);
    if (result.refusal) return { ...view, refusal: result.refusal };
    return view;
  }

  async function readShared() {
    const result = await store.readShared(owner);
    record(result);
    return history.checkpoint?.current ?? result;
  }

  async function read() {
    const result = await store.read(owner, clientId);
    record(result);
    return result;
  }

  async function refresh() {
    const result = await store.observe(owner, clientId);
    record(result);
    observed = result;
    return result;
  }

  function copies(includePending: boolean): CopyList | undefined {
    const saved = history.checkpoint;
    if (!saved) return;
    return { copies: getCopies(saved), pending: includePending ? getPendingCopies(saved) : [],
      imagePendingIds: saved.current.imagePendingIds,
      unresolvedIds: saved.current.unresolvedIds ?? [] };
  }

  async function readCopies(includePending: boolean) {
    if (!store.readCopies) {
      const rows = await store.listConflicts(owner);
      const pending = includePending ? await store.listPendingChanges?.(owner) ?? [] : [];
      return { copies: rows, pending, unresolvedIds: history.working?.view.unresolvedIds ?? [] };
    }
    const result = await store.readCopies(owner, includePending);
    record(result);
    await refresh();
    const latest = store.partitionOf?.(result) === history.checkpoint;
    if (latest) return result;
    return copies(includePending) ?? result;
  }

  return {
    begin, record, accept, adopt, select, read, refresh, readCopies, copies, readShared, remember,
    partition: () => history.checkpoint,
    observed: () => observed,
    failed: () => !!getLocalFailure(buffer, owner),
    install: (view: StoreSnapshot) => installWorking(buffer, owner, view.records, view.revisions),
    offer(list: Pick<CopyList, 'copies' | 'pending'>) {
      const shared = history.checkpoint?.current ?? observed?.shared ?? observed;
      installCopies(buffer, owner, list, shared?.pending.map(row => row.id) ?? []);
    },
  };
}

/** 所有者を切り替えた後の応答も、開始時の履歴にだけ反映する。 */
export type OwnerJournal = ReturnType<typeof createOwnerJournal>;
