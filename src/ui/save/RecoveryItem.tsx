import { useId, type ReactNode } from 'react';
import { decodeRecord, readRecordKey, type ConflictCopy, type LibraryRecords } from '../../library';
import { editorMessages as words } from '../editorMessages';

interface Props {
  copy: ConflictCopy;
  records: LibraryRecords;
  isDeletionBlocker: boolean;
  disabled: boolean;
  label: string;
  onExport: () => void;
  children?: ReactNode;
}

function describeItem(copy: ConflictCopy, records: LibraryRecords,
  { key, operation }: ConflictCopy['items'][number]) {
  const action = words.operation[operation];
  const address = readRecordKey(key);
  if (!address || address.kind === 'branch' || address.kind === 'node' || address.kind === 'card') {
    return words.item(words.record, words.itemId(key), action);
  }
  // 削除後の控えに本文はない。読み込み先にも同じ項目がない場合は ID で区別する。
  const raw = operation === 'delete' ? records[key] : copy.records[key];
  const result = raw && decodeRecord(key, raw);
  if (result && result.ok) {
    const row = result.value;
    if (row.kind === 'environment' || row.kind === 'deck') {
      return words.item(words[row.kind], row.value.name, action);
    }
    if (row.kind === 'route') return words.item(words.route, row.value.title, action);
  }
  return words.item(words[address.kind], words.itemId(address.id), action);
}

/** 控えごとに対象と操作を示し、書き出すボタンからも内容をたどれるようにする。 */
export function RecoveryItem({ copy, records, isDeletionBlocker, disabled, label,
  onExport, children }: Props) {
  const description = useId();
  return (
    <div>
      <div id={description}>
        {copy.items.map(item => <p key={item.key}>{describeItem(copy, records, item)}</p>)}
        <span>{words.outcome[copy.outcome]}</span>
        {isDeletionBlocker && <span>{words.changeId(copy.id)}</span>}
      </div>
      <button type="button" disabled={disabled} onClick={onExport}
        aria-describedby={description}>{label}</button>
      {children}
    </div>
  );
}
