import { deckMessages, type DeckDraft, type DeckSection, type SlotKind } from '../../deck';

const { sections } = deckMessages;
const addButtons: Record<DeckSection, string> = {
  main: 'メインに追加', extra: 'EX に追加', side: 'サイドに追加',
};

/** デッキの登録画面に出す文言。問題の理由は src/deck の文言をそのまま使う。 */
export const deckScreenMessages = {
  heading: 'デッキの登録',
  formatLegend: 'ルール',
  formats: { MD: 'マスターデュエル', OCG: '紙の OCG' } satisfies Record<DeckDraft['format'], string>,
  registrationLegend: '登録方法',
  registrations: {
    full: 'すべてのカードを登録する', partial: '一部のカードだけ登録する',
  } satisfies Record<DeckDraft['registration'], string>,
  partialMainSize: 'メインデッキの枚数',
  addButtons,
  addLabels: {
    main: (card: string) => `${card}をメインに追加`,
    extra: (card: string) => `${card}を EX に追加`,
    side: (card: string) => `${card}をサイドに追加`,
  } satisfies Record<DeckSection, (card: string) => string>,
  added: (card: string, section: DeckSection, copies: number) =>
    `${card}を${sections[section]}に追加しました（現在 ${copies} 枚）`,
  sectionHeading: (section: DeckSection, copies: number) => `${sections[section]}（${copies} 枚）`,
  partialSummary: (size: number, registered: number, other: number) =>
    `メインデッキ ${size} 枚・登録 ${registered} 枚・その他 ${other} 枚`,
  registeredOnly: (registered: number) => `登録 ${registered} 枚`,
  copies: (copies: number) => `${copies} 枚`,
  cardWithId: (name: string, konamiId: number) => `${name}（CID ${konamiId}）`,
  cardWithSection: (name: string, section: string) => `${name}（${section}）`,
  cardWithIdAndSection: (name: string, konamiId: number, section: string) =>
    `${name}（CID ${konamiId}・${section}）`,
  decreaseButton: '−',
  increaseButton: '＋',
  removeButton: '外す',
  decrease: (target: string) => `${target}を 1 枚減らす`,
  increase: (target: string) => `${target}を 1 枚増やす`,
  remove: (target: string) => `${target}を外す`,
  addSlot: '種類だけの枠を追加',
  slotKinds: {
    monster: 'モンスター', spell: '魔法', trap: '罠', spellTrap: '魔法・罠',
  } satisfies Record<SlotKind, string>,
  slot: (kind: string) => `${kind}の枠`,
  numberedSlot: (position: number, kind: string) => `${position} 番目の枠（${kind}）`,
  slotKindLabel: (position: number) => `${position} 番目の枠の種類`,
  ready: 'このデッキで初手を作れます',
};
