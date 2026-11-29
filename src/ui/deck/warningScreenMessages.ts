/** 警戒する誘発の設定（デッキの登録の中）に出す文言。 */
export const warningScreenMessages = {
  heading: '警戒する誘発',
  environment: '環境',
  noEnvironment: '環境なし',
  createEnvironment: '環境を作る',
  environmentName: '環境の名前',
  create: '作る',
  cancel: 'やめる',
  renameEnvironment: '環境の名前を変える',
  applyName: 'この名前にする',
  deleteEnvironment: '環境を削除する',
  confirmDelete: '削除する',
  /** 環境の削除の確認。ほかのデッキの選択も「環境なし」に戻ることを伝える。 */
  deleteWarning: (name: string) =>
    `環境「${name}」を削除します。この環境を選んでいるデッキは「環境なし」になります。元に戻せません。`,
  blankName: '環境の名前を入力してください。',
  noCards: '警戒する誘発はありません',
  /** このデッキでの変更の印。 */
  marks: { removed: 'このデッキでは外す', added: 'このデッキだけ追加' },
  removeForDeck: 'このデッキでは外す',
  removeFromEnvironment: '環境から外す',
  undoRemoval: '外すのをやめる',
  undoAddition: '追加をやめる',
  addCards: '誘発を追加する',
  addToEnvironment: '環境に追加する',
  addToDeck: 'このデッキだけに追加する',
  /** 同じボタンが行ごとに並ぶため、どのカード・環境の操作かを名前に添える。 */
  withTarget: (action: string, target: string) => `${action}（${target}）`,
  unknownCard: (konamiId: number) => `CID ${konamiId}`,
  created: (name: string) => `環境「${name}」を作りました`,
  renamed: (name: string) => `環境の名前を「${name}」に変えました`,
  deleted: (name: string) => `環境「${name}」を削除しました`,
  addedToEnvironment: (card: string, environment: string) =>
    `${card}を環境「${environment}」に追加しました`,
  removedFromEnvironment: (card: string, environment: string) =>
    `${card}を環境「${environment}」から外しました`,
  warnedForDeck: (card: string) => `${card}をこのデッキで警戒します`,
  removedForDeck: (card: string) => `${card}をこのデッキでは外しました`,
  additionUndone: (card: string) => `${card}の追加をやめました`,
  removalUndone: (card: string) => `${card}を外すのをやめました`,
};
