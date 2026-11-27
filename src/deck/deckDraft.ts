import type { CardData } from '../carddb';
import type { DeckVersion, RulesContext } from '../core';
import { deckLimits, type DeckSection } from './deckRules';

/** 部分登録で種類だけが分かっている枠。 */
export type SlotKind = CardData['kinds'][0] | 'spellTrap';

/** 編集時は種類を一つ選び、変換時にコアの候補一覧にする。 */
export interface KindSlot {
  readonly kind: SlotKind;
  readonly copies: number;
}

/** カード名や分類は複製せず、検証時に CID で引く。 */
export interface NamedEntry {
  readonly konamiId: number;
  readonly copies: number;
}

/** 同じ版での編集前後を区別できるよう、変更した部分だけを作り直す。 */
export interface DeckDraft {
  readonly deckId: string;
  readonly revision: number;
  readonly format: RulesContext['format'];
  readonly registration: DeckVersion['registration'];
  readonly partialMainSize: number;
  readonly entries: Readonly<Record<DeckSection, readonly NamedEntry[]>>;
  readonly kindSlots: readonly KindSlot[];
}

const INITIAL_REVISION = 1;
const INITIAL_COPIES = 1;

/** 識別子は呼び出し元が用意する。 */
export function createDeckDraft(deckId: string): DeckDraft {
  return {
    deckId, revision: INITIAL_REVISION, format: 'MD', registration: 'full',
    partialMainSize: deckLimits.minimumMain, entries: { main: [], extra: [], side: [] },
    kindSlots: [],
  };
}

function replaceSection(draft: DeckDraft, section: DeckSection, entries: readonly NamedEntry[]) {
  const updated = { ...draft.entries, [section]: entries };
  return { ...draft, revision: draft.revision + 1, entries: updated };
}

/** 同じ区分の同じ CID は最初に追加した位置で増やす。 */
export function addCard(draft: DeckDraft, section: DeckSection, card: CardData): DeckDraft {
  const entries = draft.entries[section];
  const entry = entries.find(entry => entry.konamiId === card.konamiId);
  if (entry) return setCardCount(draft, section, card.konamiId, entry.copies + 1);
  const added = { konamiId: card.konamiId, copies: INITIAL_COPIES };
  return replaceSection(draft, section, [...entries, added]);
}

/** 0 枚で外す。それ以外の不正な値は検証で理由を返し、訂正できるよう残す。 */
export function setCardCount(
  draft: DeckDraft, section: DeckSection, konamiId: number, copies: number,
): DeckDraft {
  const entries = draft.entries[section];
  const index = entries.findIndex(entry => entry.konamiId === konamiId);
  if (index < 0) return draft;
  if (copies === 0) return replaceSection(draft, section, entries.filter((_, i) => i !== index));
  if (Object.is(entries[index].copies, copies)) return draft;
  const updated = [...entries];
  updated[index] = { konamiId, copies };
  return replaceSection(draft, section, updated);
}

/** 指定した区分だけから外す。 */
export function removeCard(draft: DeckDraft, section: DeckSection, konamiId: number): DeckDraft {
  return setCardCount(draft, section, konamiId, 0);
}

/** 同じ種類でも、個別に指定できる枠として末尾に追加する。 */
export function addKindSlot(draft: DeckDraft, kind: SlotKind, copies = INITIAL_COPIES): DeckDraft {
  if (copies === 0) return draft;
  const kindSlots = [...draft.kindSlots, { kind, copies }];
  return { ...draft, revision: draft.revision + 1, kindSlots };
}

/** 枠を外すと、以降の枠の位置が一つずつ繰り上がる。 */
export function removeKindSlot(draft: DeckDraft, slotIndex: number): DeckDraft {
  if (!draft.kindSlots[slotIndex]) return draft;
  const kindSlots = draft.kindSlots.filter((_, index) => index !== slotIndex);
  return { ...draft, revision: draft.revision + 1, kindSlots };
}

/** 種類と枚数を同じ版で更新する。 */
export function setKindSlot(
  draft: DeckDraft, slotIndex: number, kind: SlotKind, copies: number,
): DeckDraft {
  if (copies === 0) return removeKindSlot(draft, slotIndex);
  const slot = draft.kindSlots[slotIndex];
  if (!slot || (slot.kind === kind && Object.is(slot.copies, copies))) return draft;
  const kindSlots = [...draft.kindSlots];
  kindSlots[slotIndex] = { kind, copies };
  return { ...draft, revision: draft.revision + 1, kindSlots };
}

/** 方式を切り替えても、入力済みの種類だけの枠とデッキ枚数を保つ。 */
export function setRegistration(
  draft: DeckDraft, registration: DeckDraft['registration'],
): DeckDraft {
  if (draft.registration === registration) return draft;
  return { ...draft, revision: draft.revision + 1, registration };
}

/** 部分登録のメインデッキ枚数を設定する。 */
export function setPartialMainSize(draft: DeckDraft, partialMainSize: number): DeckDraft {
  if (Object.is(draft.partialMainSize, partialMainSize)) return draft;
  return { ...draft, revision: draft.revision + 1, partialMainSize };
}

/** 形式を切り替えても、入力済みのサイドデッキを保つ。 */
export function setFormat(draft: DeckDraft, format: DeckDraft['format']): DeckDraft {
  if (draft.format === format) return draft;
  return { ...draft, revision: draft.revision + 1, format };
}
