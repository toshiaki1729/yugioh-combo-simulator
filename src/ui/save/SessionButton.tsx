import { useLayoutEffect, useRef, useState } from 'react';
import type { LibraryStore, StoreSnapshot } from '../../library';
import type { FirebaseAccess } from '../../storage/firebaseAccess';
import { branchScreenMessages } from '../route/branchScreenMessages';
import { accountMessages as words } from './accountMessages';
import { getLocalFailure, shouldKeepPage } from '../../library/localFailure';

/** ログアウト時の確認中に読み取りが失敗しても、確認を続けられるようにする。 */
export interface AccountTab {
  owner: string | null;
  isCheckingSignOut: boolean;
  memoryOnly: Map<string | null, StoreSnapshot>;
}

interface Props {
  auth: FirebaseAccess;
  store: LibraryStore;
  snapshot?: { current: StoreSnapshot };
  tab: AccountTab;
  disabled?: boolean;
}

/** 表示中のステータスだけでは別のタブの送信待ちや端末への書き込み失敗を判別できない。 */
export function SessionButton({ auth, store, snapshot, tab, disabled }: Props) {
  const [confirm, ask] = useState(!snapshot && tab.isCheckingSignOut);
  const [busy, setBusy] = useState(false);
  const [problem, report] = useState('');
  const first = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const shouldReturn = useRef(false);
  const { owner, memoryOnly } = tab;
  const { redirect } = auth.getSnapshot();
  const error = redirect === 'failed' ? words.signInFailed : problem;
  useLayoutEffect(() => {
    if (confirm) first.current?.focus();
    else if (shouldReturn.current) trigger.current?.focus();
    shouldReturn.current = confirm;
  }, [confirm]);

  async function change() {
    if (busy || disabled || auth.getSnapshot().owner !== owner) return;
    report('');
    setBusy(true);
    try {
      if (owner && !confirm) {
        if (!snapshot) return ask(true);
        tab.isCheckingSignOut = true;
        const current = await store.readShared(owner).catch(() => undefined);
        if (!current || current.pending.length || current.unresolvedIds?.length
          || snapshot.current.conflict) return ask(true);
      }
      if (auth.getSnapshot().owner !== owner) return;
      if (snapshot && getLocalFailure(memoryOnly, owner)) return;
      const result = owner
        ? await auth.signOut(store, snapshot?.current ?? { owner }, confirm)
        : await auth.signIn(undefined, () => shouldKeepPage(memoryOnly));
      if (result === 'confirmation-required') ask(true);
      if (result === 'failed') report(owner ? words.signOutFailed : words.signInFailed);
    } finally {
      if (!getLocalFailure(memoryOnly, owner)) tab.isCheckingSignOut = false;
      setBusy(false);
    }
  }
  function cancel() {
    ask(false);
    report('');
  }
  return (
    <>
      <button type="button" ref={trigger} disabled={disabled || busy || redirect === 'preparing'}
        hidden={confirm}
        onClick={change}>
        {owner ? words.signOut : words.signIn}
      </button>
      {confirm && (
        <div role="group" aria-label={words.pending}>
          <p>{words.pending}</p>
          <button type="button" disabled={disabled || busy} ref={first} onClick={cancel}>
            {branchScreenMessages.cancel}
          </button>
          <button type="button" disabled={disabled || busy} onClick={change}>
            {words.signOut}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
