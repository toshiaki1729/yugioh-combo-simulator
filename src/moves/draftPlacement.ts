import { checkEffectSummonForm, checkMainDeckBinding, checkMoveRules, permitsMonsterForm,
  getDepartureBanishment, readCardProperties, sharesSlot, SPELL_TRAP_ZONE_COUNT,
  type FieldPlacement,
  type FieldSlot, type MoveCause, type MoveReason,
  type GameState, type InstanceId, type Location, type Player } from '../core';
import { cardCandidate, draftProblem, pickOperand, readSelection, stopDraft }
  from './draftQuestions';
import { getBoardCardName } from './board';
import { manualMessages } from './manualMessages';
import { moveMessages } from './moveMessages';
import type { DraftDiagnostic, DraftFrame, Walk } from './draftTypes';
import type { EffectFrame } from './effectCandidates';
import { slotCandidate } from './procedureDraft';
import { listOpenFieldSlots } from './procedureChoices';

type PlacementFrame = DraftFrame & Pick<EffectFrame, 'step'>;
type Card = GameState['cards'][number];
type Face = FieldPlacement['face'];
type EffectSummon = { isLink: boolean | undefined };

function isPendulumSlot(slot: FieldSlot) {
  return slot.zone === 'spellTrap' && (slot.slot === 0 || slot.slot === SPELL_TRAP_ZONE_COUNT - 1);
}

/** 効果を使う側と、定義に書かれた相対的な側から、記録する側を決める。 */
export function readSide(actor: Player, side?: 'actor' | 'other') {
  if (side !== 'other') return actor;
  return actor === 'self' ? 'opponent' : 'self';
}

/** 表裏は定義に指定がある場合だけ固定する。 */
export function* pickFace(frame: DraftFrame, face?: Face): Walk<Face> {
  if (face) return face;
  return (yield* pickOperand(frame, 'face', [{ id: 'up', face: 'up' as const },
    { id: 'down', face: 'down' as const }])).face;
}

/** 素材の重ね先は現在の登場と組にして記録する。 */
export function* pickHost(frame: DraftFrame) {
  const hosts = frame.state.cards.flatMap(card => {
    const { location } = card;
    if (location.zone !== 'monster' && location.zone !== 'extraMonster') return [];
    return [{ ...cardCandidate(frame, card), occurrence: { instanceId: card.instanceId,
      occurrenceId: location.occurrenceId } }];
  });
  return (yield* pickOperand(frame, 'host', hosts)).occurrence;
}

function* pickActivationSlot(frame: PlacementFrame, card: Card, slots: readonly FieldSlot[]):
  Walk<FieldSlot> {
  const name = getBoardCardName(frame.session, card.identity);
  const candidates = slots.map(slotCandidate);
  if (slots.length === 1) {
    const [slot] = slots;
    const zone = manualMessages.zones[slot.zone];
    const place = 'slot' in slot ? `${zone} ${slot.slot + 1}` : zone;
    frame.automaticPlacement = moveMessages.automaticPlacement(name, place);
    return slot;
  }
  if (!slots.length) return yield* stopDraft(draftProblem(frame, 'draft-no-candidate'));
  const answer = yield { ...frame.legend, kind: 'slot', minimum: 1, maximum: 1, candidates,
    legendText: moveMessages.placementQuestion(name) } as const;
  return (yield* readSelection(frame, answer, candidates, 1, 1))[0].slot;
}

function* pickMonsterForm(frame: DraftFrame, card: Card, face?: Face,
  position?: 'attack' | 'defense', effectSummon?: EffectSummon) {
  const link = readCardProperties(card.identity, frame.session.catalog).hasType('link');
  const forms = [
    { id: 'attack', face: 'up', position: 'attack' },
    { id: 'defense', face: 'up', position: 'defense' },
    { id: 'down', face: 'down', position: 'defense' },
  ] as const;
  const matching = forms.filter(row => (!face || row.face === face)
    && (!position || row.face === 'down' || row.position === position));
  type Choice = (typeof forms)[number] & { diagnostic?: DraftDiagnostic };
  const choices = matching.flatMap<Choice>(row => {
    if (!effectSummon) return permitsMonsterForm(row, link ?? false) ? [row] : [];
    const failure = checkEffectSummonForm(row, card, effectSummon.isLink,
      getBoardCardName(frame.session, card.identity));
    if (!failure) return [row];
    if (failure.status !== '情報不足') return [];
    return [{ ...row, diagnostic: { ...failure.diagnostic, status: failure.status } }];
  });
  const diagnostic = choices.find(row => row.diagnostic)?.diagnostic;
  if (diagnostic && choices.every(row => row.diagnostic)) {
    return yield* stopDraft(diagnostic);
  }
  const chosen = yield* pickOperand(frame, 'position', choices);
  return { face: chosen.face, position: chosen.position };
}

/** 同じ登場の表示変更と、新しく場に出る個体を区別する。 */
export function* pickPlacement(frame: PlacementFrame, card: Card,
  zones: readonly FieldSlot['zone'][], controller: Player, face?: Face,
  leaving: readonly InstanceId[] = [], keepsSlot = false, position?: 'attack' | 'defense',
  effectSummon?: EffectSummon,
): Walk<FieldPlacement> {
  if (effectSummon) {
    const binding = checkMainDeckBinding(frame.state, card, frame.session.catalog,
      getBoardCardName(frame.session, card.identity));
    if (!binding.ok) return yield* stopDraft({ ...binding.diagnostic, status: binding.status });
    effectSummon = { isLink: effectSummon.isLink ?? binding.isLink };
  }
  const open = listOpenFieldSlots(frame.state, zones, controller, [...leaving, card.instanceId],
    frame.legend.byHand || (keepsSlot && card.location.zone === 'hand'
      && zones.length === 1 && zones[0] === 'fieldSpell'));
  const from = card.location;
  const isScale = keepsSlot && frame.activationPoint?.link.effect.domain === 'pendulum';
  let choices = open;
  if (isScale) choices = open.filter(isPendulumSlot);
  else if (keepsSlot && 'occurrenceId' in from && from.face === 'down') {
    choices = open.filter(slot => sharesSlot(slot, from));
  }
  const slot = keepsSlot ? yield* pickActivationSlot(frame, card, choices)
    : (yield* pickOperand(frame, 'slot', choices.map(slotCandidate))).slot;
  const occurrenceId = 'occurrenceId' in from ? from.occurrenceId
    : frame.step.enterField(card.instanceId);
  if (slot.zone === 'monster' || slot.zone === 'extraMonster') {
    const fixedFace = frame.legend.action === 'summon' ? face : yield* pickFace(frame, face);
    const form = yield* pickMonsterForm(frame, card, fixedFace, position, effectSummon);
    return { ...slot, controller, occurrenceId, ...form };
  }
  const selectedFace = yield* pickFace(frame, face);
  const field = { controller, occurrenceId, face: selectedFace };
  if (slot.zone === 'fieldSpell') return { ...field, ...slot, position: 'spellTrap' };
  if (isScale) return { ...field, ...slot, position: 'pendulum' };
  const pendulum = readCardProperties(card.identity, frame.session.catalog).hasType('pendulum');
  const positions = [{ id: 'spellTrap', position: 'spellTrap' as const },
    { id: 'pendulum', position: 'pendulum' as const }];
  const canPlaceScale = selectedFace === 'up' && pendulum !== false && isPendulumSlot(slot);
  const chosen = yield* pickOperand(frame, 'position', canPlaceScale ? positions
    : positions.slice(0, 1));
  return { ...field, ...slot, position: chosen.position };
}

/** 移動先に応じて必要な表裏・枠・重ね先を尋ねる。 */
export function* pickDestination(frame: PlacementFrame, card: Card, zone: Location['zone'],
  player: Player | null, face?: Face, keepsSlot = false,
  move?: { reason: MoveReason; cause: MoveCause; replacesFieldSpell?: boolean }): Walk<Location> {
  frame.legend = { ...frame.legend, operand: cardCandidate(frame, card).card, destination: zone };
  const replacement = getDepartureBanishment(frame.state, card, zone);
  if (replacement && move?.reason !== 'banish') return replacement;
  if (zone === 'material') return { zone, host: yield* pickHost(frame) };
  if (zone === 'banished') return { zone, player, face: yield* pickFace(frame, face) };
  if (!player) return yield* stopDraft(draftProblem(frame, 'draft-no-candidate'));
  if (zone === 'extra' && !face && move) {
    const options = (['up', 'down'] as const).map(face => {
      const to = { zone, player, face } as const;
      const issue = checkMoveRules(card, to, move.reason, frame.session.catalog, move.cause);
      return { id: face, face, to, diagnostic: issue && { ...issue.diagnostic,
        status: issue.status } };
    });
    const viable = options.filter(row => !row.diagnostic || row.diagnostic.status === '情報不足');
    if (!viable.some(row => !row.diagnostic)) {
      return yield* stopDraft((viable[0] ?? options[0]).diagnostic!);
    }
    return (yield* pickOperand(frame, 'face', viable)).to;
  }
  if (zone === 'extra') return { zone, player, face: yield* pickFace(frame, face) };
  if (zone === 'monster' || zone === 'extraMonster' || zone === 'spellTrap'
    || zone === 'fieldSpell') {
    const leaving = move?.replacesFieldSpell ? frame.state.cards
      .filter(row => row.location.zone === 'fieldSpell' && row.location.player === player)
      .map(row => row.instanceId) : [];
    return yield* pickPlacement(frame, card, [zone], player, face, leaving, keepsSlot);
  }
  return { zone, player };
}
