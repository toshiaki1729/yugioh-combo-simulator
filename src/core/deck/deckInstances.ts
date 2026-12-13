import type { InstanceId } from '../identifiers';
import type { CardIdentity, CardInstance } from '../state/cards';
import type { DeckRegistration, DeckVersion } from './deck';

/** 登録の区分。メインデッキ・エクストラデッキ・サイドデッキの順に個体化する。 */
export const deckSections = ['main', 'extra', 'side'] as const;

/** 登録の区分の名前。 */
export type DeckSection = (typeof deckSections)[number];

/** 初手作成時にメインデッキの区分から発行した元個体か確かめる。 */
export function isMainDeckOriginal(id: InstanceId) {
  return /^instance:main-(?:cid-\d+|entry-\d+|unregistered)-\d+$/u.test(id);
}

/** メインデッキの登録枠ごとの個体と、登録されていない残りの枠の個体。 */
export interface MainDeckPools {
  byEntry: readonly (readonly CardInstance[])[];
  unregistered: readonly CardInstance[];
}

/** 構築の版から作った全個体。保存した初手からは作り直さない。 */
export interface DeckInstances {
  main: MainDeckPools;
  extra: readonly CardInstance[];
  side: readonly CardInstance[];
}

type Entry = DeckRegistration['entries']['main'][number];

function describeEntry(entry: Entry, entryNumber: number) {
  if ('konamiId' in entry) {
    const identity: CardIdentity = { kind: 'known', konamiId: entry.konamiId };
    return { identity, label: `cid-${entry.konamiId}` };
  }
  const identity: CardIdentity = { kind: 'anonymous', attributes: entry.attributes };
  return { identity, label: `entry-${entryNumber}` };
}

function createInstance(instanceId: InstanceId, identity: CardIdentity): CardInstance {
  return { instanceId, owner: 'self', identity };
}

// 識別子は区分・登録枠・何枚目かで決め、同じ構築からは同じ識別子になるようにする。
function createEntryInstances(section: DeckSection, entry: Entry, entryNumber: number) {
  const { identity, label } = describeEntry(entry, entryNumber);
  return Array.from({ length: entry.copies }, (_, index) =>
    createInstance(`instance:${section}-${label}-${index + 1}`, identity));
}

function createSectionInstances(deck: DeckVersion, section: DeckSection) {
  const entries: readonly Entry[] = deck.entries[section];
  return entries.map((entry, index) => createEntryInstances(section, entry, index + 1));
}

/** 区分だけでなく、開始時の登録枠とその枚数まで照合する。 */
export function isRegisteredExtraDeckOriginal(registration: DeckRegistration, id: InstanceId) {
  const match = /^instance:extra-(cid|entry)-([1-9]\d*)-([1-9]\d*)$/u.exec(id);
  if (!match) return false;
  const [, kind, number, copy] = match;
  const entries = registration.entries.extra;
  const entry = kind === 'cid'
    ? entries.find(row => 'konamiId' in row && row.konamiId === Number(number))
    : entries[Number(number) - 1];
  return !!entry && (kind === 'cid' || 'attributes' in entry) && Number(copy) <= entry.copies;
}

/** メインデッキに登録した枚数の合計。 */
export function sumMainEntries(deck: DeckVersion): number {
  const entries: readonly Entry[] = deck.entries.main;
  return entries.reduce((total, entry) => total + entry.copies, 0);
}

/** 部分登録の未登録の枠は、属性の分からない無名の個体にする。 */
export function createDeckInstances(deck: DeckVersion): DeckInstances {
  const unregisteredCount = deck.mainTotal - sumMainEntries(deck);
  const unknown: CardIdentity = { kind: 'anonymous', attributes: {} };
  const unregistered = Array.from({ length: Math.max(unregisteredCount, 0) }, (_, index) =>
    createInstance(`instance:main-unregistered-${index + 1}`, unknown));
  return {
    main: { byEntry: createSectionInstances(deck, 'main'), unregistered },
    extra: createSectionInstances(deck, 'extra').flat(),
    side: createSectionInstances(deck, 'side').flat(),
  };
}

/** 構築の版から、保存用の登録内容だけを取り出す。 */
export function snapshotRegistration(deck: DeckVersion): DeckRegistration {
  if (deck.registration === 'full') return { registration: 'full', entries: deck.entries };
  return { registration: 'partial', entries: deck.entries };
}
