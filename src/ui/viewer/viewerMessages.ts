/** 閲覧画面（スマートフォン向けの読むだけの画面）に出す文言。 */
export const viewerMessages = {
  /** ヘッダーの切り替え。 */
  openViewer: '閲覧',
  openEditor: '編集画面を開く',
  /** 各段の見出しと、一つ上の段へ戻るボタン。 */
  deckListHeading: 'デッキの一覧',
  routesHeading: 'ルート',
  toDecks: 'デッキの一覧へ',
  toRoutes: 'ルートの一覧へ',
  toBranches: '枝の一覧へ',
  openDeckLabel: (name: string) => `デッキを開く（${name}）`,
  noDecks: 'まだデッキはありません',
  noRoutes: 'このデッキにはまだルートはありません',
  /** 読んだデータの出どころ。 */
  server: 'サーバーに保存したデータを表示しています',
  local: 'このブラウザに保存したデータを表示しています',
  serverFailed: (reason: string) =>
    `サーバーのデータを読み込めませんでした。${reason}このブラウザのデータを表示しています。`,
  localPending: 'このブラウザには、サーバーにまだ保存していない変更があります。この画面には表示されていません。',
  missingDeck: 'このデッキを読み取れません。',
  missingRoute: 'このルートを読み取れません。',
  /** 枝の段。 */
  status: (status: string) => `状態: ${status}`,
  compareHeading: '比較',
  /** 今の判定で確かめ直した結果。記録した判定とは分けて出す。 */
  rejudgeHeading: '今の判定で変わる手',
  rejudge: '今の判定で確認する',
  rejudgeNote: '記録した手順と判定は変わりません。',
  rejudgeFailed: (reason: string) => `今の判定で確認できませんでした。${reason}`,
  noChanges: '今の判定で変わる手はありません',
  move: (position: number, summary: string) => `${position} 手目「${summary}」`,
  unknownMove: '表示内容を読み取れない手',
  /** 何手目かは分かるが、表示内容を読み取れない手。 */
  unknownMoveAt: (position: number) => `${position} 手目（表示内容を読み取れない手）`,
  changed: (move: string, before: string, after: string) =>
    `${move}: 記録した判定は「${before}」、今の判定は「${after}」です。`,
  changedOperations: (move: string, status: string) =>
    `${move}: 判定は「${status}」のままですが、今の判定では処理の結果が変わります。`,
  wordingOnly: (move: string) => `${move}: 判定理由の文言だけが変わりました。`,
  awaiting: (move: string) => `${move}: 前の手が今の判定で成立しないため、確認できません。`,
  manualVerifiable: (move: string) =>
    `${move}: 手動処理で記録した手ですが、現在の定義では自動で確認できます。`,
  blockedAt: (reason: string) => `今の判定では、この枝を最後まで再生できません。${reason}`,
  cardChanges: {
    added: (names: string) => `現在のカードデータで追加されたカード: ${names}`,
    removed: (names: string) => `現在のカードデータにないカード: ${names}`,
    changed: (names: string) => `現在のカードデータで情報が変わったカード: ${names}`,
  },
  cardId: (konamiId: number) => `CID ${konamiId}`,
};
