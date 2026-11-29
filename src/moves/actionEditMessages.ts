/** 訂正の操作名、確認が必要な状態、確定結果を画面で共用する。 */
export const actionEditMessages = {
  'edit-preview-stale': '確認中にルートが変わりました。操作を選び直してください。',
  'edit-fork-lost': 'この枝の分岐点を保ったまま、入力した操作をすべて記録することはできません。',
  review: '確かめ直しが必要',
  replace: 'この操作を直す',
  insertBefore: 'この前に操作を入れる',
  result: (count: number) => `${count} 本の枝を直しました。`,
};
