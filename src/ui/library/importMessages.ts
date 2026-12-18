/** 書き出したファイルの確認と取り込み結果。 */
export const importMessages = {
  file: 'ファイルから読み込む',
  preview: (name: string) => `「${name}」から読み込む記録`,
  kinds: { deck: 'デッキ', route: 'ルート', environment: '環境', unknown: '記録' },
  item: (kind: string, name: string) => `${kind}「${name}」`,
  conflict: (name: string) => `保存済みの「${name}」と内容または参照先が異なります。`,
  choice: (action: string, item: string) => `${action}（${item}）`,
  add: '新規',
  skipChild: '参照先を読み込まないため、この記録も読み込みません。',
  confirm: '読み込む',
  imported: 'ファイルを読み込みました',
  unchanged: '追加する記録はありません',
  stale: 'ライブラリが変更されました。ファイルを選び直してください。',
  failed: 'ファイルを開けませんでした。ファイルを選び直してください。',
};
