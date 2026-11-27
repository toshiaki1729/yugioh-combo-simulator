import { OPENING_HAND_SIZE, type CardAttributes, type Diagnostic } from '../core';
import type { CardLookup } from '../deck';

/** 初手の候補・記録の表示と、指定中の操作を受け付けなかった理由。 */
export const openingMessages = {
  cardById: (konamiId: number) => `カード（CID ${konamiId}）`,
  slots: {
    monster: 'モンスター（名前なし）', spell: '魔法（名前なし）', trap: '罠（名前なし）',
    spellTrap: '魔法・罠（名前なし）',
  },
  other: 'その他',
  methods: { specified: '指定', sampled: 'ランダム' },
  problems: {
    'different-deck-version': 'デッキが変わったため、初手を選び直してください。',
    'hand-already-full': `初手は ${OPENING_HAND_SIZE} 枚までです。`,
    'not-main-candidate': 'メインデッキの候補からカードを選んでください。',
    'no-copies-left': (label: string) => `「${label}」はこれ以上選べません。`,
    'missing-hand-position': '指定した位置に手札がありません。',
  },
};

/** カードデータがない場合も CID で識別できるようにする。 */
export function getNamedLabel(konamiId: number, getCard: CardLookup) {
  return getCard(konamiId)?.name ?? openingMessages.cardById(konamiId);
}

/** 部分登録の種類だけの枠と、種類も分からない残りの枠を区別する。 */
export function getAnonymousLabel({ kinds }: CardAttributes) {
  if (!kinds?.length) return openingMessages.other;
  if (kinds.length === 1) return openingMessages.slots[kinds[0]];
  return openingMessages.slots.spellTrap;
}

/** コアと同じ形式で、問題の位置と表示する理由を返す。 */
export function refuseOpening(
  code: keyof typeof openingMessages.problems, path: Diagnostic['path'], label = '',
) {
  const message = openingMessages.problems[code];
  const reason = typeof message === 'function' ? message(label) : message;
  return { ok: false, diagnostic: { code, reason, path } } as const;
}
