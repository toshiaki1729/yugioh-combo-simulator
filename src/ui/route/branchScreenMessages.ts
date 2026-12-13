/** 枝の状態。着地点を記録した枝・止めた枝・入力を続けている枝。 */
export type BranchStatus = 'editing' | 'landing' | 'stopped';

/** 枝の一覧・応答できる時点・相手の発動・選択の分岐の画面に出す文言。 */
export const branchScreenMessages = {
  treeHeading: '枝',
  statuses: { editing: '入力中', landing: '着地点', stopped: '停止' } satisfies
    Record<BranchStatus, string>,
  open: '開く',
  isOpen: '開いています',
  rename: '名前を変える',
  nameField: '枝の名前',
  nameHint: '空にすると、元の名前に戻ります',
  applyName: 'この名前にする',
  remove: 'この枝を削除する',
  confirmRemove: '削除する',
  cancel: 'やめる',
  /** 削除の確認。forks は、この枝から分かれて一緒に消える枝の数。 */
  removeWarning: (forks: number) => (forks > 0
    ? `この枝と、ここから分かれた ${forks} 本の枝を削除します。元に戻せません。`
    : 'この枝を削除します。元に戻せません。'),
  /** 同じボタンが並ぶため、どの枝の操作かを名前に添える。 */
  openLabel: (name: string) => `開く（${name}）`,
  renameLabel: (name: string) => `名前を変える（${name}）`,
  removeLabel: (name: string) => `この枝を削除する（${name}）`,
  /** 相手の応答で分岐する。自分の選択・操作で分岐するボタンと見分けるため、作る枝を名前にする。 */
  fork: '相手の手札誘発を受ける枝を作る',
  forkLabel: (point: string) => `相手の手札誘発を受ける枝を作る（${point}）`,
  able: (names: readonly string[]) => `この時点で撃てる誘発: ${names.join('・')}`,
  undecidable: '確かめられない誘発',
  undecidableCard: (name: string, reason: string) => `${name}: ${reason}`,
  forkPoint: (point: string) => `分岐する時点: ${point}`,
  choiceFork: '解決時に別の選択をする枝を作る',
  /** 同じ処理の名前が別の手にも出るため、何手目の選択かを添える。 */
  choiceForkLabel: (position: number, choice: string) =>
    `解決時に別の選択をする枝を作る（${position} 手目: ${choice}）`,
  /** 手の下に出す、記録した選択の説明（節の本文か処理の種類）。 */
  choicePoint: (choice: string) => `選んだ処理: ${choice}`,
  forkChoice: (choice: string) => `分岐する選択: ${choice}`,
  /** 自分の別の操作で分岐する。同じボタンが手ごとに並ぶため、何手目のどの操作かを名前に添える。 */
  decisionFork: '自分が別の操作をする枝を作る',
  decisionForkLabel: (position: number, summary: string) =>
    `自分が別の操作をする枝を作る（${position} 手目: ${summary}）`,
  decisionPoint: (position: number, summary: string) =>
    `分岐する時点: ${position} 手目「${summary}」（代わりの操作を入力）`,
  /** 同時に発動する自分の誘発効果の発動順を変えた枝を作る。 */
  orderFork: '誘発効果の発動順を変えた枝を作る',
  orderForkLabel: (position: number, summary: string) =>
    `誘発効果の発動順を変えた枝を作る（${position} 手目: ${summary}）`,
  orderHeading: (position: number) => `${position} 手目の後に発動する誘発効果の順序`,
  orderHint: '上から順に発動し、チェーン 1、チェーン 2 と積みます。入れ替えられるのは自分の誘発効果だけです。',
  orderLink: (number: number, name: string) => `チェーン ${number}: ${name}`,
  opponentTrigger: (name: string) => `${name}（相手）`,
  moveEarlier: '前へ',
  moveLater: '後へ',
  moveEarlierLabel: (name: string) => `${name}を前へ`,
  moveLaterLabel: (name: string) => `${name}を後へ`,
  commitOrder: 'この順で枝を作る',
  choose: '選ぶ',
  chooseLabel: (name: string) => `選ぶ（${name}）`,
  branchCreated: '枝を作りました',
  renamed: '枝の名前を変えました',
  removed: '枝を削除しました',
  unreplayable: 'この枝は再生できないため、記録した手順だけを表示しています。',
  unviewable: 'この枝は再生も表示もできません。',
  pointsProblem: (reason: string) => `相手が応答できる時点を調べられませんでした。${reason}`,
};
