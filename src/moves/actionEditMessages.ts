/** 訂正の操作名、確認が必要な状態、確定結果を画面で共用する。 */
export const actionEditMessages = {
  'edit-preview-stale': '確認中にルートが変わりました。操作を選び直してください。',
  'edit-fork-lost': 'この枝の分岐点を保ったまま、入力した操作をすべて記録することはできません。',
  review: '確かめ直しが必要',
  replace: 'この操作を直す',
  insertBefore: 'この前に操作を入れる',
  history: '前の版を見る',
  restore: 'この版に戻す',
  'revision-already-current': 'この版はすでに現在の版です。',
  'repair-before-fork': '分岐点までの操作に確かめ直しが必要です。分岐元の操作を直すか、この枝を前の版に戻してください。',
  changes: {
    create: 'ルートを作成',
    fork: '枝を作成',
    revision: '版を追加',
    continue: '操作を追加',
    undo: '操作を取り消し',
    repair: '確かめ直しが必要な操作の前から再開',
    replace: (step: number) => `${step} 番目の操作を訂正`,
    insertBefore: (step: number) => `${step} 番目の操作の前に挿入`,
    restore: (revision: string) => `版「${revision}」を復元`,
  },
  result: (count: number) => `${count} 本の枝を直しました。`,
};
