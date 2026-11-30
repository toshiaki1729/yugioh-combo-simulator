import { actionEditMessages } from '../../moves';

/** 訂正・挿入の種類。src/moves の startActionEdit に渡す値と同じ。 */
export type EditKind = 'replace' | 'insertBefore';

/** 操作の訂正・挿入、版の一覧と復元、確かめ直しが必要な枝の画面に出す文言。 */
export const editScreenMessages = {
  /** 「この操作を直す」「この前に操作を入れる」。文言は src/moves と共用する。 */
  buttons: {
    replace: actionEditMessages.replace, insertBefore: actionEditMessages.insertBefore,
  } satisfies Record<EditKind, string>,
  /** 同じボタンが手ごとに並ぶため、何手目のどの操作かを名前に添える。 */
  buttonLabel: (kind: EditKind, position: number, summary: string) =>
    `${actionEditMessages[kind]}（${position} 手目: ${summary}）`,
  /** 入力欄の上に出す、直す操作か、操作を入れる位置。 */
  headings: {
    replace: (position: number, summary: string) => `直す操作: ${position} 手目「${summary}」`,
    insertBefore: (position: number, summary: string) =>
      `操作を入れる位置: ${position} 手目「${summary}」の前`,
  } satisfies Record<EditKind, (position: number, summary: string) => string>,
  /** 入力している間、手順の一覧のその手に添える印。 */
  editing: {
    replace: 'この操作を直しています', insertBefore: 'この前に操作を入れています',
  } satisfies Record<EditKind, string>,
  revisedHeading: (count: number) => `直す枝（${count} 本）`,
  /** 記録する前の一覧で、直すと名前が変わる枝。今の名前（枝の一覧と同じ）を先に書く。 */
  renamedByEdit: (current: string, next: string) => `${current}（直した後: ${next}）`,
  retainedHeading: (count: number) => `直さずに残す枝（${count} 本）`,
  retainedHint: '分かれた時点がなくなるため、今の版のまま残し、「確かめ直しが必要」と表示します。',
  openRetained: (name: string) =>
    `開いている枝「${name}」は直されず、今の版のまま残ります。確かめ直しが必要です。`,
  result: actionEditMessages.result,
  resultRevised: '直した枝',
  resultRetained: '直さずに残した枝',
  review: actionEditMessages.review,
  forkReview: '分岐元の枝を直したため、この枝が分かれた時点はなくなりました。この枝は前の内容のまま残しています。',
  repair: (position: number) => `${position} 手目以降の手順は、確かめ直しが必要です。`,
  /** 分岐点より後で止まった枝だけに添える。分岐点までが止まった枝は新しい操作を受け付けない。 */
  repairContinue: 'その前から入力を続けられます。',
  repairHint: '新しい操作を記録すると、確かめ直しが必要な手順は、この枝の前の版に残ります。',
  repairForkWays: 'この枝の手順にある「この操作を直す」で分岐元の操作を直すか、「前の版を見る」から前の版に戻してください。',
  /** 分岐点までの手が止まった枝で、取り消しを断ったときの文。上の案内と同じ抜け方を示す。 */
  undoBeforeFork: '分岐点までの操作は、この枝では取り消せません。この枝の手順にある「この操作を直す」で分岐元の操作を直すか、「前の版を見る」から前の版に戻してください。',
  suffixHeading: '確かめ直しが必要な手順',
  history: actionEditMessages.history,
  closeHistory: '前の版を閉じる',
  historyHeading: (name: string) => `${name}の版一覧`,
  revisionName: (number: number) => `版 ${number}`,
  currentRevision: '現在の版',
  /** 版の一覧の 1 行。版の番号・何をした版か・作った日時。 */
  revisionRow: (name: string, description: string, time: string) =>
    `${name}: ${description}（${time}）`,
  restoredFrom: (number: number) => `版 ${number} を復元`,
  viewRevision: '見る',
  viewRevisionLabel: (row: string) => `見る（${row}）`,
  viewedHeading: (row: string) => `見ている版: ${row}`,
  viewedNote: 'この版は読むだけです。編集を続けるときは、この版に戻すか、前の版を閉じてください。',
  restore: actionEditMessages.restore,
  restoreLabel: (number: number) => `この版に戻す（版 ${number}）`,
  restored: (number: number) => `版 ${number} に戻しました`,
  unviewable: (reason: string) => `この版は表示できません。${reason}`,
  historyProblem: (reason: string) => `版の一覧を読み込めませんでした。${reason}`,
  /** 同じ名前の枝が並ぶとき、作った順の番号を添えて見分ける。 */
  sameName: (name: string, number: number) => `${name}（${number} 本目）`,
  /** 中身の分からない相手のカード（相手が引いたカードなど）。 */
  unknownCard: '不明なカード',
  opponentDrawHeading: '相手に与えたドロー',
  opponentDrawCount: (count: number) => `${count} 枚`,
};
