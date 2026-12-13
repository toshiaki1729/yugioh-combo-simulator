import { expect, it } from 'vitest';
import { answerMoveDraft, BASELINE_BRANCH_ID, commitBookAction, commitDecisionFork, commitDecisionForkDraft,
  createRouteBook, getBookRevision, openBookBranch, startDecisionFork,
  type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction, requestOtherTriggers } from './chainScene';
import { clause, definition, hand, select, selectorChoice, withEffects } from './draftScene';
import { fillMonsters, findCards, scene } from './scene';
import { commitDraft, playBook } from './windowForkScene';

function open(session: RouteSession) {
  const { deck, opening, catalog, getCard } = session;
  const book = valueOf(createRouteBook(deck, opening, catalog));
  return valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, getCard));
}

function selection(kind: 'cards' | 'targets', resolution: boolean, different: boolean) {
  const selector = { ...hand, zones: ['hand', 'deck', 'graveyard'] as const };
  const pair = { ...selectorChoice('pair', selector, 2), minimum: 2, kind };
  const effect = definition([clause('choose', { kind: 'choose' },
    { phase: resolution ? 'resolution' : 'activation', choices: [pair] })]);
  const editor = open(withEffects(scene(), effect));
  const [source, first, other] = editor.session.opening.hand.map(row => row.card.instanceId);
  const second = editor.session.opening.remaining.main[0].instanceId;
  const activate = { kind: 'activation', source } as const;
  const prefix = resolution ? playBook(editor, activate, { effect: effect.effectKey }) : editor;
  const request = resolution ? { kind: 'resolution' } as const : activate;
  const draft = (session: RouteSession, ...ids: string[]) => inspectAction(session, request,
    q => q.kind === kind ? select(...ids) : undefined).draft;
  const original = commitDraft(prefix, draft(prefix.session, first, second));
  const fork = valueOf(startDecisionFork(original, prefix.session.actions.length));
  const repeat = draft(fork.session, second, different ? other : first);
  const chosen = confirm(fork.session, repeat);
  if (resolution) {
    expect(chosen.nodes.slice(-3).map(row => row.executable.lifecycle.kind))
      .toEqual(['pass', 'resolve', 'closeChain']);
  }
  expect(chosen.nodes.flatMap(row => row.executable.clauses.flatMap(clause => clause.choices)))
    .toContainEqual(expect.objectContaining({ kind, cards: [second, different ? other : first],
      fromDeck: ['self', null], fromHand: [null, 'self'] }));
  return { fork, repeat, chosen };
}

function summon(change: string) {
  const trigger = change === 'trigger order';
  const effects = trigger ? ['first', 'second'].map(effectKey => definition([], { effectKey,
    timing: { opportunity: 'trigger', phases: ['main1'] } })) : [];
  const editor = open(withEffects(scene(), ...effects));
  const source = editor.session.opening.hand[0].card.instanceId;
  function draft(session: RouteSession, reverse: boolean) {
    const summon = inspectAction(session, { kind: 'procedure', procedure: 'normal' },
      q => select(q.kind === 'source' ? source : 'monster/self/0'));
    if (!trigger) return summon.draft;
    const expanded = requestOtherTriggers(session, summon);
    const ids = expanded.read.question.candidates.filter(row => row.card?.instanceId === source)
      .map(row => row.id);
    expect(ids).toHaveLength(2);
    return answerMoveDraft(expanded.draft, select(...(reverse ? ids.reverse() : ids)));
  }
  const original = commitDraft(editor, draft(editor.session, false));
  const fork = valueOf(startDecisionFork(original, 0));
  const repeat = draft(fork.session, true);
  const chosen = confirm(fork.session, repeat);
  expect(chosen.nodes[0].executable.id).not.toEqual(fork.target[0]);
  if (change === 'unbound clause key') {
    const node = chosen.nodes[0];
    const clauses = node.executable.clauses.map(row => ({ ...row, clauseKey: 'other-label' }));
    const nodes = [{ ...node, executable: { ...node.executable, clauses } }];
    return { fork, chosen: { ...chosen, nodes }, repeat: undefined };
  }
  return { fork, chosen, repeat };
}

function selectMaterials() {
  const base = open(scene());
  const monsters = base.session.opening.hand.slice(0, 2).map(row => row.card.instanceId);
  const prefix = valueOf(commitBookAction(base, session =>
    ({ ok: true, value: fillMonsters(session, monsters) })));
  const source = findCards(prefix.session, 90103, 'extra')[0].instanceId;
  const draft = (session: RouteSession, ids: string[]) =>
    inspectAction(session, { kind: 'procedure', procedure: 'xyz' }, question => {
      if (question.kind === 'source') return select(source);
      if (question.kind === 'materials') return select(...ids);
      return select(question.candidates[0].id);
    }).draft;
  const original = commitDraft(prefix, draft(prefix.session, monsters));
  const fork = valueOf(startDecisionFork(original, prefix.session.actions.length));
  const repeat = draft(fork.session, [...monsters].reverse());
  return { fork, repeat, chosen: confirm(fork.session, repeat) };
}

it.each([
  ['targets in reverse order', 'decision-unchanged', () => selection('targets', false, false)],
  ['cards in reverse order', 'decision-unchanged', () => selection('cards', false, false)],
  ['materials in reverse order', 'decision-unchanged', selectMaterials],
  ['one different target', 'action', () => selection('targets', false, true)],
  ['selection between automatic pass and close', 'decision-unchanged', () => selection('targets', true, false)],
  ['unbound clause key', 'decision-unchanged', () => summon('unbound clause key')],
  ['generated IDs', 'decision-unchanged', () => summon('generated IDs')],
  ['trigger order', 'triggerOrder', () => summon('trigger order')],
] as const)('decision equality for %s gives %s', (_change, expected, prepare) => {
  const { fork, chosen, repeat } = prepare();
  const before = structuredClone(fork.book);
  const direct = commitDecisionFork(fork, chosen);
  const drafted = repeat && commitDecisionForkDraft(fork, repeat);
  if (expected === 'decision-unchanged') {
    expect.soft(direct).toMatchObject({ ok: false, diagnostic: { code: expected } });
    if (repeat) expect.soft(drafted).toMatchObject({ kind: 'refusal', diagnostic: { code: expected } });
  } else {
    if (drafted?.kind !== 'complete') throw Error(JSON.stringify(drafted));
    for (const editor of [valueOf(direct), drafted.editor]) {
      expect(valueOf(getBookRevision(editor.book, editor.ref)).branch.fork)
        .toMatchObject({ kind: 'decision', decision: expected });
    }
  }
  expect(fork.book).toEqual(before);
});
