/** 複製元のタブの識別子を引き継ぐのは、再読み込みのときだけにする。 */
export function readClientId() {
  const key = 'combo-simulator-client';
  let previous: string | null;
  try {
    previous = sessionStorage.getItem(key);
  } catch {
    return crypto.randomUUID();
  }
  const navigation = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming;
  if (previous && navigation?.type === 'reload') return previous;
  const id = crypto.randomUUID();
  try {
    sessionStorage.setItem(key, id);
  } catch {
    // このページ内だけで識別子を使い、ライブラリの読み込みは続ける。
  }
  return id;
}
