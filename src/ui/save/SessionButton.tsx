import { useLayoutEffect, useRef, useState } from 'react';
import type { LibraryStore, StoreSnapshot } from '../../library';
import type { FirebaseAccess } from '../../storage/firebaseAccess';
import { branchScreenMessages } from '../route/branchScreenMessages';
import { accountMessages as words } from './accountMessages';

interface Props {
  auth: FirebaseAccess;
  store: LibraryStore;
  snapshot: { current: StoreSnapshot };
  isMemoryOnly: boolean;
  disabled?: boolean;
}

/** 表示中のステータスだけでは別のタブの送信待ちや端末への書き込み失敗を判別できない。 */
export function SessionButton({ auth, store, snapshot, isMemoryOnly, disabled }: Props) {
  const [confirm, ask] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, report] = useState('');
  const first = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const shouldReturn = useRef(false);
  const owner = snapshot.current.owner;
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
        const current = await store.readShared(owner).catch(() => undefined);
        if (isMemoryOnly || !current || current.pending.length || current.unresolvedIds?.length
          || snapshot.current.conflict) return ask(true);
      }
      const result = owner
        ? await auth.signOut(store, snapshot.current, confirm)
        : await auth.signIn();
      if (result === 'confirmation-required') ask(true);
      if (result === 'failed') report(owner ? words.signOutFailed : words.signInFailed);
    } finally {
      setBusy(false);
    }
  }
  function cancel() {
    ask(false);
    report('');
  }
  return (
    <>
      <button type="button" ref={trigger} disabled={disabled || busy} hidden={confirm}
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
      {problem && <p role="alert">{problem}</p>}
    </>
  );
}
