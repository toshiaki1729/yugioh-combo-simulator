import { expect, it } from 'vitest';
import { applyNode, decodeEffectDefinition, type ActiveRestriction, type ClauseAction,
  type ClauseOutcome, type EffectClause } from '../../src/core';
import type { RouteSession } from '../../src/moves';
import { moveMessages } from '../../src/moves/moveMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { activationDraft, expectDirectRefusal, expectDraftRefusal, fieldMonster, prepareCard,
  resolution } from '../rulesLedger/activationAuditScene';
import { replayAction, scene } from '../rulesLedger/basicAuditScene';
import { confirm, inspectAction } from './chainScene';
import { clause, deck, definition, hand, select, selectorChoice, withEffects } from './draftScene';
import { instance } from './routeChoices';

const monster = { side: 'actor', zones: ['monster'], relation: 'effectSource' } as const;
const alternatives = {
  move: { kind: 'move', selector: hand, to: 'graveyard', cause: 'effect', reason: 'send' },
  summon: { kind: 'summon', selector: hand, method: 'special' },
  attach: { kind: 'attach', selector: hand },
  detach: { kind: 'detach', selector: { side: 'actor', zones: ['material'] } },
  reveal: { kind: 'reveal', selector: hand, recipient: 'other' },
  draw: { kind: 'draw', count: 1, recipient: 'other' },
  banishTop: { kind: 'banishTop', count: 1, face: 'up' },
  choose: { kind: 'choose' },
  declareName: { kind: 'declareName' },
  shuffle: { kind: 'shuffle' },
  negateActivation: { kind: 'negateActivation', link: 'respondedLink' },
  negateEffect: { kind: 'negateEffect', link: 'respondedLink' },
  checkPresence: { kind: 'checkPresence', subject: 'respondedLink' },
  negateInstance: { kind: 'negateInstance', selector: monster, duration: 'endOfTurn',
    resetsWhenFaceDown: true },
  payLifePoints: { kind: 'payLifePoints', amount: 100 },
  restrict: { kind: 'restrict', restriction: { key: 'limit', action: 'summon',
    forbidden: deck, starts: 'application', duration: 'endOfTurn' } },
} as const satisfies { [Kind in ClauseAction['kind']]: ClauseAction & { kind: Kind } };

function prepareChoice(action: ClauseAction, preceding: EffectClause[]) {
  const first = definition([], { konamiId: 90103 });
  const choices = [];
  if (action.kind === 'choose') choices.push(selectorChoice('card', hand));
  if (action.kind === 'declareName') choices.push({ kind: 'declareName' as const, key: 'name' });
  const response = definition([
    clause('decide', { kind: 'choose' }, { phase: 'resolution', choices: [
      { kind: 'option', key: 'method', optionKeys: ['take', 'other'] },
    ] }),
    clause('draw-card', { kind: 'draw', count: 1 }, { phase: 'resolution',
      whenOption: { choiceKey: 'method', optionKey: 'take' } }),
    ...preceding,
    clause('alternative', action, { phase: 'resolution', choices,
      whenOption: { choiceKey: 'method', optionKey: 'other' } }),
  ], { timing: { opportunity: 'linkResponse', phases: ['main1'] } });
  const base = withEffects(scene([90001, 90006, 90007, 90003, 90004], [90008]),
    first, valueOf(decodeEffectDefinition(response)));
  const [source, operand, material, trap] = base.opening.hand.map(row => row.card.instanceId);
  const host = instance(base, 90103);
  let field = prepareCard(base, source, fieldMonster(0));
  field = prepareCard(field, host, fieldMonster(1));
  field = prepareCard(field, material, { zone: 'material',
    host: { instanceId: host, occurrenceId: fieldMonster(1).occurrenceId } });
  const opened = confirm(field, activationDraft(field, host));
  const active = confirm(opened, activationDraft(opened, source));
  // 選択を宣言する前に自分だけが制約を受ける。相手にドローさせる処理は残る。
  const restriction: ActiveRestriction = { id: 'restriction:draw', player: 'self',
    startsAt: active.nodes.at(-1)!.executable.id,
    source: { instanceId: trap, location: { zone: 'hand', player: 'self' } },
    definition: { key: 'draw-limit', action: 'move', to: 'hand', forbidden: deck,
      starts: 'application', duration: 'endOfTurn' } };
  const blocked = { ...active, state: { ...active.state, restrictions: [restriction] } };
  function attempt(route: RouteSession, option: string) {
    return inspectAction(route, resolution, question => {
      switch (question.kind) {
        case 'option': return select(option);
        case 'operand': case 'cards': return select(action.kind === 'detach' ? material : operand);
        case 'host': return select(host);
        case 'slot': case 'link': return select(question.candidates[0].id);
        case 'position': return select('attack');
        case 'face': return select('up');
        case 'recipient': return select('self');
        case 'drawMode': return select('unknown');
        case 'declareName': return { kind: 'name', konamiId: 90006 };
      }
    }).draft;
  }
  return { active, blocked, attempt };
}

it.each(Object.values(alternatives))('refuses a prohibited draw when the alternative is $kind', action => {
  checkAlternative(action);
});

it.each(Object.values(alternatives))(
  'a failed prerequisite does not suppress an independent $kind alternative', action => {
    const whenOption = { choiceKey: 'method', optionKey: 'other' };
    checkAlternative(action, [
      clause('check', { kind: 'checkPresence', subject: 'condition', condition: {
        kind: 'present', minimum: 1, selector: { side: 'actor', zones: ['graveyard'] },
      } }, { phase: 'resolution', whenOption }),
      clause('send', alternatives.move, { phase: 'resolution', whenOption, requiresApplied: 'check' }),
    ]);
  });

function checkAlternative(action: ClauseAction, preceding: EffectClause[] = []) {
  const { active, blocked, attempt } = prepareChoice(action, preceding);
  const allowed = confirm(active, attempt(active, 'take'));
  expect(replayAction(active, allowed)).toEqual(allowed.state);
  const other = confirm(blocked, attempt(blocked, 'other'));
  expect(replayAction(blocked, other)).toEqual(other.state);
  const resolved = other.nodes.at(-1)!.executable.clauses;
  if (preceding.length) {
    const unrestricted = confirm(active, attempt(active, 'other'));
    expect(replayAction(active, unrestricted)).toEqual(unrestricted.state);
    expect(resolved.slice(2, 4)).toMatchObject([
      { clauseKey: 'check', status: 'failed' }, { clauseKey: 'send', status: 'skipped' },
    ]);
  }
  expect(resolved.at(-1)).toMatchObject({
    clauseKey: 'alternative', status: 'applied',
  });
  const [pass, draw] = allowed.nodes.slice(active.nodes.length).map(row => row.executable);
  const state = valueOf(applyNode(blocked.state, pass, blocked.catalog));
  const clauses = draw.clauses.map((row): ClauseOutcome => row.clauseKey !== 'draw-card' ? row
    : { ...row, status: 'failed', code: 'addition-prohibited', operations: [],
      reason: moveMessages.clauseReasons['addition-prohibited'] });
  expectDirectRefusal({ ...blocked, state }, { ...draw, clauses }, 'restriction-violated');
  expectDraftRefusal(blocked, attempt(blocked, 'take'), 'restriction-violated');
}
