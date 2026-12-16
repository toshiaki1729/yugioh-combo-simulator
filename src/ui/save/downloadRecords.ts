import { exportLibrary, type LibraryRecords } from '../../library';
import { editorMessages as words } from '../editorMessages';

/** 読み取れない記録も含めて、表示中の利用者の原文を書き出す。 */
export function downloadRecords(records: LibraryRecords, filename = 'combo-simulator.json') {
  const result = exportLibrary(records,
    { exportedAt: new Date().toISOString(), appVersion: import.meta.env.VITE_APP_VERSION ?? '' });
  if (!result.ok) return result.diagnostic.reason;
  const link = document.createElement('a');
  try {
    link.download = filename;
    link.href = URL.createObjectURL(new Blob([result.value], { type: 'application/json' }));
    link.click();
  } catch {
    return words.exportFailed;
  } finally {
    if (link.href) URL.revokeObjectURL(link.href);
  }
}
