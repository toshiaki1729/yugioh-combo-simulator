import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { LibraryStore } from '../../library';
import type { getLocalFailure } from '../../library/localFailure';
import type { FirebaseAccess } from '../../storage/firebaseAccess';
import { editorMessages as words } from '../editorMessages';
import { downloadRecords } from './downloadRecords';
import { SessionButton, type AccountTab } from './SessionButton';

type Failure = NonNullable<ReturnType<typeof getLocalFailure>>;
type RecoveryFile = Failure['files'][number];

interface Props {
  failure: Failure;
  store: LibraryStore;
  auth?: FirebaseAccess;
  tab: AccountTab;
}

function nameFile(file: RecoveryFile, number: number) {
  switch (file.kind) {
    case 'working': return words.exportWorking;
    case 'input': return words.exportInput(number);
    case 'copy': return words.exportCopy(number);
    case 'pending': return words.exportHeld(number);
  }
}

/** 再読み込みまでは、保存先やカードデータに触れずに手元の原文だけを書き出す。 */
export function StorageFailure({ failure, store, auth, tab }: Props) {
  const { files } = failure;
  const primary = files.find(file => file.kind === 'input')
    ?? files.find(file => file.kind === 'working');
  const description = useId();
  const status = useRef<HTMLDivElement>(null);
  const [outcome, setOutcome] = useState<{ filename: string; problem?: string }>();
  useLayoutEffect(() => {
    if (!tab.isCheckingSignOut) status.current?.focus();
  }, [tab]);
  function download(file: RecoveryFile, number: number) {
    const filename = `combo-simulator-${file.kind}-${number}.json`;
    setOutcome({ filename, problem: downloadRecords(file.records, filename) });
  }
  function offer(file: RecoveryFile, index: number) {
    const number = index + 1;
    return (
      <div key={number}>
        {file === primary && (
          <p id={description}>{file.kind === 'input' ? words.latestInput : words.workingView}</p>
        )}
        <button type="button" onClick={() => download(file, number)}
          aria-describedby={file === primary ? description : undefined}>
          {file === primary ? words.export : nameFile(file, number)}
        </button>
      </div>
    );
  }
  return (
    <div className="SaveNotice">
      <div role="status" ref={status} tabIndex={-1}>
        <p>{words.memoryOnly}</p>
        {files.length > 0 && <p>{words.keepFiles}</p>}
        {files.length > 0 && <p>{words.restoreFiles}</p>}
        {files.map(offer)}
      </div>
      {!files.length && <p role="alert">{words.readFailed}</p>}
      {outcome && (
        <p role={outcome.problem ? 'alert' : undefined} aria-live="polite">
          {outcome.problem
            ? <><span>{outcome.filename}</span>{' '}<span>{outcome.problem}</span></>
            : words.checkFile(outcome.filename)}
        </p>
      )}
      <button type="button" onClick={() => window.location.reload()}>{words.reload}</button>
      {auth && <SessionButton auth={auth} store={store} tab={tab} />}
    </div>
  );
}
