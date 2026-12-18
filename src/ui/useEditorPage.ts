import { useLayoutEffect, useRef, useState } from 'react';
import { matchesRecord, type DecodeResult } from '../core';
import { encodeLibrary, type createLibraryClient, type LibraryItem, type LibraryRecords,
  type SaveStatus, type StoreSnapshot } from '../library';
import { isItemRemoval } from '../library/deletion';
import { checkLibrarySize } from '../library/storeChanges';
import type { FirebaseAccess } from '../storage/firebaseAccess';
import type { CardDb } from './cards/useCardDb';
import { editorMessages as words } from './editorMessages';
import { restoreEditorPage, type EditorPage } from './editorPage';
import { useEditorCopies } from './save/useEditorCopies';

/** 画面を閉じたら新たな操作は受け付けず、すでに受け付けた変更だけ保存する。 */
export interface EditorQueue {
  isActive: boolean;
  current: Promise<void>;
}

interface Inputs {
  snapshot: { current: StoreSnapshot };
  client: ReturnType<typeof createLibraryClient>;
  status: SaveStatus;
  queue: EditorQueue;
  createDeckId: () => string;
  cardDb?: CardDb;
  auth?: FirebaseAccess;
}

// 別のタブが変えた記録を、このタブが古い内容に戻す変更として送らない。
// 待機中の入力は自分の直前の変更だけを反映した版から保存し、最後に両方の結果を開く。
function getVisibleBase(base: StoreSnapshot, records: LibraryRecords, saved: StoreSnapshot) {
  const keys = new Set([...Object.keys(records), ...Object.keys(saved.records)]);
  if (![...keys].some(key => records[key] !== saved.records[key])) return saved;
  const revisions = { ...base.revisions };
  for (const key of new Set([...Object.keys(base.records), ...Object.keys(records)])) {
    if (records[key] !== base.records[key]) revisions[key] = saved.revisions[key];
  }
  return { ...saved, records, revisions };
}

// 別のタブの変更を読み直すときも、この操作で確定した結果だけは操作した欄に残す。
function keepOutcome(before: EditorPage, next: EditorPage, restored: EditorPage) {
  const { state } = restored;
  if (!state || !next.state || restored.selection.deckId !== next.selection.deckId) {
    return restored;
  }
  const accepted = next.state;
  const announcement = before.state?.draft !== accepted.draft ? accepted.announcement : '';
  let { opening, route } = state;
  if (restored.selection.routeId === next.selection.routeId) {
    if (before.state?.opening !== accepted.opening) {
      opening = { ...opening, notice: accepted.opening.notice };
    }
    if (route && accepted.route && before.state?.route !== accepted.route
      && restored.selection.branchId === next.selection.branchId) {
      const { notice, serial, focus, focusKey } = accepted.route;
      route = { ...route, notice, serial, focus, focusKey };
      if (route.book && accepted.route.book) {
        const previous = before.state?.route?.book;
        const { editResult, goalNotice } = accepted.route.book;
        const book = { ...route.book,
          editResult: previous?.editResult === editResult ? undefined : editResult,
          goalNotice: previous?.goalNotice === goalNotice ? undefined : goalNotice };
        route = { ...route, book };
      }
    }
  }
  return { ...restored, state: { ...state, announcement, opening, route } };
}

/** 連続した入力は順番に保存する。手順を記録した後の画面は、端末への保存結果を待って開く。 */
export function useEditorPage({ snapshot, client, status, queue, createDeckId, cardDb,
  auth }: Inputs) {
  const [page, display] = useState(() => restoreEditorPage(snapshot.current, createDeckId, cardDb));
  const [problem, report] = useState(page.selectionProblem?.reason ?? '');
  const [notice, announce] = useState('');
  const [writing, setWriting] = useState(false);
  const current = useRef(page);
  const waiting = useRef(false);
  const releaseDraft = useRef<() => void>();
  const generation = useRef(0);
  const [recovering, setRecovering] = useState(false);
  const locked = useRef(false);
  const copies = useEditorCopies(client, snapshot.current, status, report);
  const epoch = useRef(0);
  const ticket = epoch.current;
  // ファイルの読み込みなど、復旧前に開始した処理の結果は復旧後も反映しない。
  function isCurrent() {
    return auth?.getSnapshot().redirect !== 'preparing'
      && queue.isActive && !client.failed() && !locked.current && !copies.resuming.current
      && ticket === epoch.current;
  }
  function show(next: EditorPage) {
    current.current = next;
    display(next);
  }

  // 控えに移した後に届く受領も、受け付け済みの操作が終わってから同じ版にだけ反映する。
  useLayoutEffect(() => client.subscribe((saved, _status, previous) => {
    function receive() {
      if (!queue.isActive || client.failed() || snapshot.current !== previous) return;
      snapshot.current = saved;
      // 受領待ちの一覧だけが変わっても、入力中の初手や手順はそのまま残す。
      if (matchesRecord(previous.records, saved.records)) return;
      const restored = restoreEditorPage(saved, createDeckId, cardDb);
      show(restored);
      report(restored.selectionProblem?.reason ?? '');
      announce('');
    }
    if (writing || snapshot.current !== previous) void queue.current.then(receive);
    else receive();
  }), [client, queue, writing, createDeckId, cardDb]);

  async function refresh(read: () => Promise<StoreSnapshot | undefined>) {
    if (!isCurrent() || writing || waiting.current) return;
    locked.current = true;
    epoch.current++;
    setRecovering(true);
    try {
      await queue.current;
      if (!queue.isActive || client.failed()) return;
      const operation = read();
      // 移行中にログイン先が変わっても、元の利用者の書き込みが済んでから開き直す。
      queue.current = operation.then(() => undefined, () => undefined);
      const saved = await operation;
      if (!queue.isActive || client.failed() || !saved || saved.owner !== snapshot.current.owner) {
        return;
      }
      snapshot.current = saved;
      const restored = restoreEditorPage(saved, createDeckId, cardDb);
      show(restored);
      report(saved.refusal?.reason ?? restored.selectionProblem?.reason ?? '');
      announce('');
      return saved;
    } catch (error) {
      if (!client.failed()) throw error;
    } finally {
      locked.current = false;
      setRecovering(false);
    }
  }

  function persist(next: EditorPage, records: LibraryRecords | undefined, message: string,
    shouldWait: boolean, deletion?: LibraryItem) {
    // 送信を待つ入力も、保存に失敗した時点で書き出せるようにする。
    const release = records && !isItemRemoval(snapshot.current, records, deletion)
      ? client.capture(records) : undefined;
    if (!shouldWait && release) {
      releaseDraft.current?.();
      releaseDraft.current = release;
    }
    waiting.current = shouldWait;
    const before = current.current;
    if (!shouldWait) show(next);
    setWriting(true);
    const ticket = generation.current;
    const outcome = queue.current.then(async () => {
      if (client.failed() || generation.current !== ticket) return words.stale;
      const base = snapshot.current;
      const { snapshot: saved, isConflict } = records
        ? await client.saveWithOutcome(base, records, next.selection, deletion)
        : { snapshot: await client.select(next.selection), isConflict: false };
      if (client.failed()) return words.stale;
      const visible = getVisibleBase(base, records ?? base.records, saved);
      snapshot.current = saved;
      if (saved.refusal) {
        generation.current++;
        show(restoreEditorPage(saved, createDeckId, cardDb));
        return refuse(saved.refusal.reason);
      }
      const reason = isConflict ? words.conflict : undefined;
      if (queue.current !== task) {
        snapshot.current = visible;
        return reason;
      }
      if (visible !== saved || !next.state || saved.selectionProblem || isConflict) {
        const restored = restoreEditorPage(saved, createDeckId, cardDb);
        show(isConflict ? restored : keepOutcome(before, next, restored));
        if (restored.selectionProblem) report(restored.selectionProblem.reason);
      } else if (shouldWait) {
        show(next);
      }
      if (!isConflict) announce(message);
      return reason;
    }).catch(error => {
      if (!client.failed()) throw error;
      return words.readFailed;
    });
    const task = outcome.then(() => {
      release?.();
      if (releaseDraft.current === release) releaseDraft.current = undefined;
      if (queue.current !== task) return;
      waiting.current = false;
      setWriting(false);
    });
    queue.current = task;
    return outcome;
  }

  function refuse(reason: string) {
    report(reason);
    return reason;
  }

  function submit(result: DecodeResult<EditorPage>, message = '', raw?: LibraryRecords,
    deletion?: LibraryItem) {
    if (!isCurrent()) return words.stale;
    if (waiting.current) return refuse(words.busy);
    announce('');
    if (!result.ok) return refuse(result.diagnostic.reason);
    const next = result.value;
    const before = current.current;
    if (before.selected !== page.selected || before.selection.routeId !== page.selection.routeId) {
      return refuse(words.stale);
    }
    const changed = before.library !== next.library;
    const selected = before.selection.branchId !== next.selection.branchId
      || before.selection.routeId !== next.selection.routeId
      || before.selection.deckId !== next.selection.deckId;
    if (!changed && !selected) {
      show(next);
      return;
    }
    let records = raw;
    if (changed && !records) {
      const encoded = encodeLibrary(next.library);
      if (!encoded.ok) return refuse(encoded.diagnostic.reason);
      records = encoded.value;
    }
    const invalidSize = records && checkLibrarySize(records);
    if (invalidSize) return refuse(invalidSize.reason);
    report('');
    // 連続して入力する下書き以外は、受け付けたことを確認するまで画面を切り替えない。
    const isDraft = before.state?.draft !== next.state?.draft;
    const canContinueTyping = isDraft && !next.state?.announcement && !selected && !message;
    return persist(next, records, message, !canContinueTyping, deletion);
  }
  const isRedirecting = auth?.getSnapshot().redirect === 'preparing';
  return { page, current, submit, refresh, problem, notice, writing, report, snapshot,
    isLocked: recovering || copies.isResuming || isRedirecting, isRedirecting, copies, isCurrent };
}
