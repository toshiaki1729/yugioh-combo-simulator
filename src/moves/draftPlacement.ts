import { checkMoveRules, readCardProperties, sharesSlot, SPELL_TRAP_ZONE_COUNT, type FieldPlacement,
  type FieldSlot, type MoveCause, type MoveReason,
  type GameState, type InstanceId, type Location, type Player } from '../core';
import { cardCandidate, draftProblem, pickOperand, stopDraft } from './draftQuestions';
import type { DraftFrame, Walk } from './draftTypes';
import type { EffectFrame } from './effectCandidates';
import { slotCandidate } from './procedureDraft';
import { listOpenFieldSlots } from './procedureChoices';

type PlacementFrame = DraftFrame & Pick<EffectFrame, 'step'>;
type Card = GameState['cards'][number];
type Face = FieldPlacement['face'];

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

/** 同じ登場の表示変更と、新しく場に出る個体を区別する。 */
export function* pickPlacement(frame: PlacementFrame, card: Card,
  zones: readonly FieldSlot['zone'][], controller: Player, face?: Face,
  leaving: readonly InstanceId[] = [], keepsSlot = false, position?: 'attack' | 'defense'
): Walk<FieldPlacement> {
  const open = listOpenFieldSlots(frame.state, zones, controller, [...leaving, card.instanceId],
    frame.legend.byHand);
  const from = card.location;
  const choices = keepsSlot && 'occurrenceId' in from && from.face === 'down'
    ? open.filter(slot => sharesSlot(slot, from)) : open;
  const { slot } = yield* pickOperand(frame, 'slot', choices.map(slotCandidate));
  const occurrenceId = 'occurrenceId' in from ? from.occurrenceId
    : frame.step.enterField(card.instanceId);
  const selectedFace = yield* pickFace(frame, face);
  const field = { controller, occurrenceId, face: selectedFace };
  if (slot.zone === 'fieldSpell') return { ...field, ...slot, position: 'spellTrap' };
  if (slot.zone === 'spellTrap') {
    const pendulum = readCardProperties(card.identity, frame.session.catalog).hasType('pendulum');
    const positions = [{ id: 'spellTrap', position: 'spellTrap' as const },
      { id: 'pendulum', position: 'pendulum' as const }];
    const canPlaceScale = selectedFace === 'up' && pendulum !== false
      && (slot.slot === 0 || slot.slot === SPELL_TRAP_ZONE_COUNT - 1);
    const { position } = yield* pickOperand(frame, 'position', canPlaceScale ? positions
      : positions.slice(0, 1));
    return { ...field, ...slot, position };
  }
  if (position) {
    return { ...field, ...slot, position: selectedFace === 'down' ? 'defense' : position };
  }
  const forms = [{ id: 'attack', position: 'attack' as const },
    { id: 'defense', position: 'defense' as const }];
  const link = readCardProperties(card.identity, frame.session.catalog).hasType('link');
  const positions = forms.filter(row => row.position === 'attack' ? selectedFace === 'up' : !link);
  const chosen = yield* pickOperand(frame, 'position', positions);
  return { ...field, ...slot, position: chosen.position };
}

/** 移動先に応じて必要な表裏・枠・重ね先を尋ねる。 */
export function* pickDestination(frame: PlacementFrame, card: Card, zone: Location['zone'],
  player: Player | null, face?: Face, keepsSlot = false,
  move?: { reason: MoveReason; cause: MoveCause }): Walk<Location> {
  frame.legend = { ...frame.legend, operand: cardCandidate(frame, card).card, destination: zone };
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
    || zone === 'fieldSpell') return yield* pickPlacement(frame, card, [zone], player, face,
      [], keepsSlot);
  return { zone, player };
}
