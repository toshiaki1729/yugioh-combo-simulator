import { editorMessages } from '../editorMessages';

/** デッキとルートの選択、作成、名前の変更に使う文言。 */
export const libraryScreenMessages = {
  heading: 'ライブラリ',
  newDeck: '新しいデッキを作る',
  created: '新しいデッキを作りました',
  newRoute: '新しいルートを作る',
  deck: {
    rename: 'デッキの名前を変える',
    field: 'デッキの名前',
    renamed: 'デッキの名前を変えました',
  },
  route: {
    rename: 'ルートの名前を変える',
    field: 'ルートの名前',
    renamed: 'ルートの名前を変えました',
  },
  openRoute: (name: string) => `ルートを開く（${name}）`,
  hand: (names: string[]) => `初手: ${names.join('・')}`,
  reserved: (name: string) => `${name}（使わない）`,
  baseline: (result: string) => `無誘発ルート: ${result}`,
  locked: '読み取り専用（記録の一部を読み取れません）',
};

/** 同名の記録があれば、番号を添えて区別する。 */
export function distinguishNames(names: readonly string[]) {
  return names.map((name, index) => names.indexOf(name) === names.lastIndexOf(name)
    ? name : editorMessages.numbered(name, index));
}
