import { expect } from 'vitest';
import { openBookBranch, type BookEditor } from '../../../src/moves';
import { valueOf } from '../../core/helpers/branchRoute';
import { hand, move } from '../../core/helpers/reducerBoards';
import { inspectAction } from '../../moves/chainScene';
import { select } from '../../moves/draftScene';
import { instance } from '../../moves/routeChoices';
import { activateResponse, commitDraft, playBook } from '../../moves/windowForkScene';
import { beast, maecenas, medius } from '../routes/artmageScenario';
import { resolveTriggers, summonMaiden } from './maiden';
import { ash, describe, findCard, impermanence, land, maiden, forkUnmarked,
  nervedo, openTrial, resolution, terminus, veiler, vidrium } from './trialBook';

function placeAndDestroy(start: BookEditor) {
  const source = instance(start.session, vidrium);
  const scale = describe(start, { kind: 'manualActivation', source,
    description: { domain: 'spellTrap', activation: 'stayOnField' } }, '22519');
  const placed = describe(scale, resolution, '22519');
  expect(findCard(placed, vidrium).location).toMatchObject({ zone: 'spellTrap', position: 'pendulum' });
  const active = describe(placed, { kind: 'manualActivation', source,
    description: { domain: 'spellTrap', activation: 'effect' } }, '22519 P1');
  const choices = ['move', 'destroy', source, 'extra', 'summon', 'special', instance(start.session, nervedo)];
  const action = inspectAction(active.session, resolution, question => {
    if (question.kind === 'manualNotes') return { kind: 'notes', notes: { playerChoice: '22520', evidenceNote: '22519 P1' } };
    if (question.kind === 'materials') return select();
    if (question.kind === 'face') return select('up');
    if (question.kind === 'slot') return select('monster/self/0');
    if (question.kind === 'position') return select('attack');
    return select(choices.shift() ?? 'finish');
  });
  const destroyed = commitDraft(active, action.draft);
  expect(findCard(destroyed, vidrium).location).toMatchObject({ zone: 'extra', face: 'up' });
  expect(findCard(destroyed, nervedo).location.zone).toBe('monster');
  const trigger = commitDraft(destroyed, { request: { kind: 'manualActivation', source, description: { domain: 'monster' } },
    answers: [select('respond'), select('finish'), { kind: 'notes', notes: { playerChoice: '22519', evidenceNote: '22519' } }] });
  const target = findCard(trigger, terminus);
  return commitDraft(trigger, { request: resolution, answers: [{ kind: 'manual', status: 'applied',
    operations: [move(target, hand, 'addToHand', 'effect'),
      { kind: 'reveal', card: { instanceId: target.instanceId, location: hand }, toPlayer: 'opponent' },
      { kind: 'shuffle', player: 'self', outcome: 'unknown' }],
    notes: { playerChoice: '22565', evidenceNote: '22519' } }] });
}

export function runVidrium() {
  const start = openTrial([vidrium, maecenas, nervedo], [medius, beast]);
  const fromHand = land(resolveTriggers(summonMaiden(start, [maiden]), [maiden]), 'ノンフィニート②、墓地のメセナ②');
  const handWindow = fromHand.session.nodes[1].executable.id;
  const target = instance(start.session, maiden);
  const negate = activateResponse(fromHand, handWindow, impermanence,
    question => question.kind === 'targets' ? select(target) : undefined);
  const negated = resolveTriggers(playBook(negate, resolution), [maiden], maiden);
  const sent = forkUnmarked(fromHand, 0, veiler, '8933 / 22138');
  const failed = inspectAction(sent.session, resolution, question => {
    if (question.kind === 'clauseStatus') return select('fail');
    if (question.kind === 'option') return select('spell-trap');
  });
  const afterVeiler = commitDraft(sent, failed.draft);
  const unnegated = resolveTriggers(sent, [maiden]);
  const prefix = placeAndDestroy(start);
  const order = [maiden, nervedo];
  const reversed = [...order].reverse();
  const first = summonMaiden(prefix, order);
  const field = land(resolveTriggers(first, order), 'ノンフィニート②、墓地のメセナ②（グラフレアあり）');
  const interrupted = forkUnmarked(field, 4, ash, '12950');
  const missed = describe(interrupted, resolution, '22519 / 12950');
  const stopped = activateResponse(field, first.session.nodes.at(-1)!.executable.id, ash);
  return { start, prefix, unnegated,
    earlyAsh: land(resolveTriggers(summonMaiden(missed, order), order), 'ノンフィニート②、墓地のメセナ②（グラフレアあり）'),
    hand: fromHand, impermanence: land(negated, 'ノンフィニート②、墓地のメセナ②（セットなし）'),
    veiler: land(afterVeiler, 'ノンフィニート②、墓地のメセナ②（セットなし）'), field,
    reverse: land(resolveTriggers(summonMaiden(prefix, reversed), reversed), 'ノンフィニート②、墓地のメセナ②（グラフレアあり）'),
    ash: land(resolveTriggers(playBook(stopped, resolution), order, nervedo), 'ノンフィニート②、墓地のメセナ②（グラフレアなし）') };
}

// T3-Q03 の準備盤面。T128 が T3-R05 を解消するまでは、定義で灰流うららを使った
// T3-S39 のスキップ節から診断専用の項目だけを除き、使用記録を含む盤面の一致を確かめる。
export function prepareSpentAsh(blocked: BookEditor) {
  const { book, session, ref } = blocked;
  const { executable, historical } = session.nodes.at(-2)!;
  const [clause] = executable.clauses;
  if (clause.status !== 'skipped') throw Error('Expected skipped T3-S39');
  const { clauseKey, phase, choices, operations, status, code, reason } = clause;
  const record = { historical, executable: { ...executable, clauses: [
    { clauseKey, phase, choices, operations, status, code, reason },
  ] } };
  const nodes = { ...book.nodes, [executable.id]: record };
  const prefix = valueOf(openBookBranch({ ...book, nodes }, ref.id, session.catalog, session.getCard));
  expect(prefix.session.state).toEqual(session.state);
  return summonMaiden(prefix, [maiden, nervedo]);
}
