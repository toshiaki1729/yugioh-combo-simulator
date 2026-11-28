import type { DraftQuestion, ProcedureKind } from '../../moves';

const sourceLegends: Record<ProcedureKind, string> = {
  normal: '手札から通常召喚するモンスターを選んでください',
  monsterSet: '手札からセットするモンスターを選んでください',
  spellTrapSet: '手札からセットする魔法・罠を選んでください',
  synchro: 'エクストラデッキからシンクロ召喚するモンスターを選んでください',
  xyz: 'エクストラデッキからエクシーズ召喚するモンスターを選んでください',
  link: 'エクストラデッキからリンク召喚するモンスターを選んでください',
};

function countRange(minimum: number, maximum: number, unit: string) {
  return minimum === maximum ? `${minimum} ${unit}` : `${minimum}〜${maximum} ${unit}`;
}

/** 下書きの問いの見出し。問いの種類・手順の種類・数から組み立て、カードごとには書かない。 */
export const questionMessages = {
  source: sourceLegends,
  anySource: 'カードを選んでください',
  tributes: (minimum: number, maximum: number) =>
    `リリースするモンスターを ${countRange(minimum, maximum, '体')}選んでください`,
  materials: (minimum: number, maximum: number) =>
    `素材にするモンスターを ${countRange(minimum, maximum, '体')}選んでください`,
  slotFor: (name: string) => `${name}を置くゾーンを選んでください`,
  slot: 'カードを置くゾーンを選んでください',
  position: '表示形式を選んでください',
  face: '表側か裏側かを選んでください',
  any: (minimum: number, maximum: number) => (maximum === 1
    ? '候補から 1 つ選んでください'
    : `候補から ${countRange(minimum, maximum, '個')}選んでください`),
  unnamed: '名前の分からないカード',
  alternative: (number: number) => `候補 ${number}`,
};

function readProcedure(action: DraftQuestion['action']): ProcedureKind | undefined {
  return action && Object.hasOwn(sourceLegends, action) ? action as ProcedureKind : undefined;
}

/** 問いの見出しを返す。sourceName は下書きの元になったカードの表示名。 */
export function describeQuestion(question: DraftQuestion, sourceName: string | undefined) {
  const { kind, minimum, maximum } = question;
  const procedure = readProcedure(question.action);
  if (kind === 'source') {
    return procedure ? questionMessages.source[procedure] : questionMessages.anySource;
  }
  if (kind === 'materials') {
    return procedure === 'normal' || procedure === 'monsterSet'
      ? questionMessages.tributes(minimum, maximum) : questionMessages.materials(minimum, maximum);
  }
  if (kind === 'slot') {
    return sourceName ? questionMessages.slotFor(sourceName) : questionMessages.slot;
  }
  if (kind === 'position') return questionMessages.position;
  if (kind === 'face') return questionMessages.face;
  return questionMessages.any(minimum, maximum);
}
