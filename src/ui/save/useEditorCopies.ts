import { useLayoutEffect, useRef, useState } from 'react';
import { matchesRecord } from '../../core';
import type {
  ConflictCopy, CopyList, createLibraryClient, SaveStatus, StoreSnapshot,
} from '../../library';
import { editorMessages as words } from '../editorMessages';

type Client = ReturnType<typeof createLibraryClient>;
type CopyView = CopyList & { snapshot: StoreSnapshot; status?: SaveStatus; generation?: number };

// 再開が重なった場合は、最後の照合とその後の控えの取得がそろうまで入力を待つ。
function useResume(client: Client) {
  const generation = useRef(0);
  const resuming = useRef(false);
  const focusBeforeResume = useRef<HTMLElement | null>(null);
  const [isResuming, setResuming] = useState(false);
  const [ready, setReady] = useState(0);
  useLayoutEffect(() => {
    function resume() {
      if (document.hidden || client.failed()) return;
      if (!resuming.current) {
        const active = document.activeElement;
        focusBeforeResume.current = active instanceof HTMLElement ? active : null;
      }
      const request = ++generation.current;
      resuming.current = true;
      setResuming(true);
      void client.catchUp().then(success => {
        if (success && request === generation.current && !client.failed()) setReady(request);
      });
    }
    function revisit() {
      if (!document.hidden && !resuming.current && !client.failed()) void client.catchUp(true);
    }
    window.addEventListener('pageshow', resume);
    window.addEventListener('focus', revisit);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('focus', revisit);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [client]);
  return { generation, ready, resuming, isResuming, setResuming, focusBeforeResume };
}

/** 表示中の版の保存結果と、書き出せる控えを同じ再開操作に合わせる。 */
export function useEditorCopies(client: Client, snapshot: StoreSnapshot, status: SaveStatus,
  report: (reason: string) => void) {
  const [list, setList] = useState<CopyView>();
  const { generation, ready, resuming, isResuming, setResuming, focusBeforeResume } =
    useResume(client);
  useLayoutEffect(() => {
    if (ready !== generation.current || client.failed()) return;
    let active = true;
    const includePending = snapshot.owner !== null && (status.kind === 'conflict'
      || status.kind === 'unsaved' || !!snapshot.refusal);
    client.readCopies(includePending).then(rows => {
      if (!active || ready !== generation.current || client.failed()) return;
      setList({ snapshot, status, generation: ready, ...rows });
    }, () => {
      if (active && ready === generation.current && !client.failed()) report(words.copyReadFailed);
    });
    return () => { active = false; };
  }, [client, status, snapshot, report, ready, generation]);
  // 一覧の読み取り中に送信待ちが増えたら、新しい状態に合わせた一覧の表示も待つ。
  useLayoutEffect(() => {
    if (client.failed() || !resuming.current || list?.snapshot !== snapshot
      || list.status !== status || list.generation !== generation.current) return;
    resuming.current = false;
    setResuming(false);
  }, [client, generation, list, resuming, setResuming, snapshot, status]);
  function recovered(saved: StoreSnapshot, copies: ConflictCopy[]) {
    setList({ snapshot: saved, copies, pending: [], unresolvedIds: saved.unresolvedIds ?? [],
      imagePendingIds: saved.imagePendingIds });
  }
  // 保存状態が先に変わっても、前の送信待ちの一覧を同じ画面に出さない。
  const hasCurrentStatus = !list?.status || matchesRecord(list.status, status);
  const rows = list?.snapshot === snapshot && hasCurrentStatus ? list : undefined;
  return { rows, recovered, resuming, isResuming, focusBeforeResume };
}
