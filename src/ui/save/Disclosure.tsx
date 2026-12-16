import { useLayoutEffect, useRef, useState } from 'react';
import type { StoreSnapshot } from '../../library';
import type { useEditorPage } from '../useEditorPage';
import type { AccountLibrary } from './accountLibrary';
import { accountMessages as words } from './accountMessages';

interface Props {
  editor: ReturnType<typeof useEditorPage>;
  account: AccountLibrary;
  initialGuest?: StoreSnapshot;
  initialProblem?: string;
}

/** サーバーへの保存と未ログイン時のデータの移行は別々に確認する。 */
export function Disclosure({ editor, account, initialGuest, initialProblem }: Props) {
  const { snapshot, isLocked, writing } = editor;
  const [declined, decline] = useState(false);
  const [guest, offer] = useState(initialGuest);
  const [problem, report] = useState(initialProblem);
  const [outcome, announce] = useState<{ saved: StoreSnapshot; text: string }>();
  const notice = outcome?.saved === snapshot.current ? outcome.text : undefined;
  const first = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const disabled = isLocked || writing;
  const consent = snapshot.current.consent;
  useLayoutEffect(() => {
    if (problem || notice) result.current?.focus();
    else first.current?.focus();
  }, [consent, declined, guest, problem, notice]);

  async function start() {
    const saved = await editor.refresh(async () => {
      const base = consent ? snapshot.current : await account.consent();
      if (!base.consent) return base;
      const loaded = await account.prepare(base);
      report(loaded.problem);
      offer(loaded.guest);
      return loaded.snapshot;
    });
    if (saved && !saved.consent) decline(true);
  }

  async function move() {
    if (!guest) return;
    await editor.refresh(async () => {
      const moved = await account.move(snapshot.current, guest);
      report(moved.problem);
      if (moved.notice && moved.snapshot) announce({ saved: moved.snapshot, text: moved.notice });
      if (moved.snapshot || !account.canInspectSource()) offer(undefined);
      return moved.snapshot;
    });
  }

  function leave() {
    offer(undefined);
    report(undefined);
    announce({ saved: snapshot.current, text: words.left });
  }

  return (
    <>
      {!consent && !declined && (
        <div role="group" aria-label={words.disclosure}>
          <p>{words.disclosure}</p>
          <button type="button" disabled={disabled} ref={first} onClick={start}>
            {words.start}
          </button>
          <button type="button" disabled={disabled} onClick={() => decline(true)}>
            {words.decline}
          </button>
        </div>
      )}
      {!consent && declined && (
        <button type="button" disabled={disabled} ref={first} onClick={() => decline(false)}>
          {words.reopen}
        </button>
      )}
      {consent && guest && (
        <div role="group" aria-label={words.moveQuestion}>
          <p>{words.moveQuestion}</p>
          <button type="button" ref={first} disabled={disabled} onClick={move}>{words.move}</button>
          <button type="button" disabled={disabled} onClick={leave}>
            {words.leave}
          </button>
        </div>
      )}
      {problem && <p ref={result} tabIndex={-1} role="alert">{problem}</p>}
      {problem && !guest && account.canInspectSource() && (
        <button type="button" disabled={disabled} onClick={start}>{words.retryRead}</button>
      )}
      {notice && <p ref={result} tabIndex={-1}>{notice}</p>}
    </>
  );
}
