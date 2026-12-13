import { expect, it } from 'vitest';
import { applyNode, getExpectedUsageTransitions } from '../../src/core';
import type { ChainLink, UsagePolicy } from '../../src/core';
import { commitMoveDraft, startMoveDraft, startRouteSession, undoPlayerAction,
  type DraftAnswer, type DraftQuestion, type MoveDraft, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog as zoodiac, effects, wildbow } from '../fixtures/routes/zoodiacScenario';
import { activating, at, clause, definition, drive, hand, reference, resolving,
  select, selectorChoice, withEffects } from './draftScene';
import { fillMonsters, findCards, scene } from './scene';
import { inspectAction } from './chainScene';

function commit(session: RouteSession, draft: MoveDraft, choose?: (q: DraftQuestion) => DraftAnswer | undefined) {
  const preview = drive(session, draft, choose);
  const result = commitMoveDraft(session, preview.draft);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.kind));
  return result.session;
}
const policy = (scope: UsagePolicy['scope'], consumeOn: UsagePolicy['consumeOn']): UsagePolicy => ({
  key: scope + consumeOn, scope, limit: 1, reserveAt: 'activation', consumeOn, period: 'turn',
  ...(scope === 'group' && { groupKey: 'shared' }),
});
const overlayDraft = startMoveDraft({ kind: 'procedure', procedure: 'xyz' });
function overlayAnswers(source: string, material: string) {
  return (q: DraftQuestion) => {
    if (q.kind === 'source') return select(source);
    if (q.kind === 'cards') return select(material);
    if (q.kind === 'slot') return select(q.candidates.find(row => row.slot?.zone === 'monster' && row.slot.slot === 0)!.id);
    return select('attack');
  };
}

it('pins a synthetic procedure and spends its usage on the chosen Xyz copy', () => {
  const start = scene();
  const material = start.state.cards[0].instanceId;
  const target = findCards(start, 90103, 'extra')[1];
  const effect = definition([clause('overlay', { kind: 'summon', method: 'xyz',
    selector: { side: 'actor', zones: ['extra'] }, materials: { choiceKey: 'base', to: 'material' } },
    { phase: 'procedure', choices: [selectorChoice('base', { side: 'actor', zones: ['monster'] })] })],
    { konamiId: 90103, domain: 'procedure', timing: { opportunity: 'procedure', phases: ['main1'] },
      usage: [{ ...policy('instance', 'application'), reserveAt: 'procedure' }] });
  const before = withEffects(fillMonsters(start, [material]), effect);
  const after = commit(before, overlayDraft, overlayAnswers(target.instanceId, material));
  const node = after.nodes.at(-1)!.executable;
  expect(after.nodes.slice(-2).map(row => row.executable.lifecycle.kind)).toEqual(['pass','procedure']);
  expect(node.versions.definitions).toEqual([reference(effect)]);
  expect(node.clauses[0]).toMatchObject({ choices: [{ choiceKey: 'base', cards: [material] }],
    operations: [{ method: 'xyz', card: at(target), to: { slot: 0 } }] });
  expect(node.usageTransitions).toMatchObject([{ effect: reference(effect), transition: 'consume',
    subject: { scope: 'instance', instanceId: target.instanceId }, commitment: { procedureNodeId: node.id } }]);
});

it('reproduces the complete node:wildbow executable from the fixture prefix', () => {
  const archive = buildZoodiacSuenRoute();
  let session = valueOf(startRouteSession(archive.decks[0], archive.openings[0], zoodiac, () => undefined));
  const offset = archive.nodes.findIndex(row => row.executable.id === 'node:wildbow');
  for (const { executable } of archive.nodes.slice(0, offset)) {
    session = { ...session, state: valueOf(applyNode(session.state, executable, zoodiac, 'replay')) };
  }
  const expected = archive.nodes[offset].executable;
  const card = findCards(session, wildbow, 'extra')[0];
  const after = commit(session, overlayDraft, overlayAnswers(card.instanceId, session.opening.hand[0].card.instanceId));
  const actual = after.nodes.at(-1)!.executable;
  const ids = (node: typeof actual) => {
    const op = node.clauses[0].operations[0];
    if (node.lifecycle.kind !== 'procedure' || op.kind !== 'summon') throw Error('Expected a summon');
    return [op.to.occurrenceId, node.lifecycle.opens.id, node.id];
  };
  const original = ids(expected);
  const mapping = new Map(ids(actual).map((id,i) => [id,original[i]]));
  const normalized = JSON.stringify(actual, (_key,value) => mapping.get(value) ?? value);
  expect(JSON.parse(normalized)).toEqual(expected);
});

it.each(['use','successfulActivation','application'] as const)('commits all five usage scopes for %s', counting => {
  const base = scene();
  const source = base.state.cards[0].instanceId;
  const scopes = ['player','group','cardName','instance','occurrence'] as const;
  const effect = definition([clause('payment', { kind: 'payLifePoints', payer: 'actor', amount: 100 }, { phase: 'resolution' })],
    { usage: scopes.map(scope => policy(scope, counting)) });
  const start = withEffects(fillMonsters(base,[source]),effect);
  const after = commit(start, activating(start));
  const activate = after.nodes.at(-1)!.executable;
  const expected = scopes.map(scope => ({ scope, policyKey: scope+counting, player:'self',
    ...(scope === 'cardName' && { konamiId:90001 }), ...(scope === 'instance' && { instanceId:source }),
    ...(scope === 'group' && { groupKey:'shared' }), ...(scope === 'occurrence' && {
      occurrence: { instanceId:source, occurrenceId: expect.any(String) } }) }));
  expect(activate.clauses).toEqual([]);
  expect(activate.usageTransitions.filter(row => row.transition === 'reserve').map(row => row.subject)).toEqual(expected);
  expect(activate.usageTransitions.filter(row => row.transition === 'consume')).toHaveLength(counting === 'use' ? 5 : 0);
  const resolved = commit(after, resolving());
  const nodes = resolved.nodes.slice(-3).map(row => row.executable);
  expect(nodes.map(row=>row.lifecycle.kind)).toEqual(['pass','resolve','closeChain']);
  expect(nodes[0].actor).toBe('self');
  expect(nodes[1].usageTransitions.map(row=>row.transition)).toEqual(counting === 'use' ? []
    : Array(5).fill(counting === 'application' ? 'consume' : 'confirm'));
  expect(resolved.state.window?.kind).toBe('afterChain');
  expect(undoPlayerAction(resolved).state).toEqual(after.state);
  const attempt = inspectAction(resolved, activating(resolved).request);
  expect(attempt.read).toMatchObject({ kind: 'refusal', diagnostic: { code: 'usage-limit-reached' } });
  expect(commitMoveDraft(resolved, attempt.draft)).toMatchObject({ kind:'refusal', draft: attempt.draft,
    diagnostic:{ code:'usage-limit-reached' } });
  expect(resolved.state.usages.map(row => row.consumed)).toEqual(Array(5).fill(1));
});

it('releases failed applications and negated activations and uses the granted host occurrence', () => {
  const base = scene();
  const session = fillMonsters(base,[base.state.cards[0].instanceId]);
  const source = at(session.state.cards[0]);
  const effect = definition([], { domain:'granted', konamiId:90006 });
  const link: ChainLink = { actor:'self', source, effect, id:'link:a', chainId:'chain:a', number:1, committedAt:'node:a' };
  const node = { id:'node:r', actor:'self', lifecycle:{ kind:'resolve', chainId:link.chainId, linkId:link.id } } as const;
  for (const [count, reason] of [['successfulActivation','activationNegated'],['application','normal'],
    ['application','effectNegated']] as const) {
    const rows = getExpectedUsageTransitions(session.state, node, effect, policy('occurrence',count), false, source, link, reason);
    expect(rows).toMatchObject([{ transition:'release', commitment:{linkId:link.id}, subject:{occurrence:{
      instanceId:source.instanceId, occurrenceId:expect.any(String) }} }]);
  }
  expect(getExpectedUsageTransitions(session.state, node, effect, policy('cardName','application'),
    true,source,link,'normal')).toMatchObject([{subject:{konamiId:90001}}]);
});

it.each(['field','set','departed'] as const)('derives the Spell activation placement and closing cleanup for %s', mode => {
  const base = scene();
  const cid = mode === 'field' ? 90004 : 90002;
  const card = findCards(base,cid,'hand')[0];
  const zone = mode === 'field' ? 'fieldSpell' : 'spellTrap';
  const source = { side:'actor', relation:'effectSource' } as const;
  const placement = (origin: 'hand' | typeof zone) => clause(origin, { kind:'move', selector:{
    ...source, zones:[origin], ...(origin !== 'hand' && { face:'down' }) }, to:zone, reason:'place',cause:'rule' },
    { whenOption:{ choiceKey:'origin', optionKey:origin } });
  const clauses = [clause('where',{kind:'choose'},{choices:[{kind:'option',key:'origin',optionKeys:['hand',zone]}]}),
    placement('hand'),placement(zone)];
  if (mode === 'departed') clauses.push(clause('send', {kind:'move',selector:{side:'actor',zones:[zone]},
    to:'graveyard',reason:'send',cause:'effect'}, {phase:'resolution', choices:[selectorChoice('leaving',{
      side:'actor',zones:[zone]})]}));
  const effect = definition(clauses, {konamiId:cid, domain:'spellTrap', requiresSourceCleanup:mode !== 'field'});
  let start = withEffects(base,effect);
  if (mode === 'set') start = commit(start,startMoveDraft({kind:'procedure',procedure:'spellTrapSet'}),
    q => q.kind === 'source' ? select(card.instanceId) : select(q.candidates[2].id));
  const after = commit(start,startMoveDraft({kind:'activation',source:card.instanceId}),
    q => q.kind === 'slot' ? select(q.candidates[2].id) : undefined);
  const node = after.nodes.at(-1)!.executable;
  expect(node.clauses[0].choices[0]).toMatchObject({optionKey:mode === 'set' ? zone : 'hand'});
  expect(after.state.cards.find(row=>row.instanceId === card.instanceId)?.location).toMatchObject({
    zone,face:'up',...(zone === 'spellTrap' && {slot:2}) });
  const preview = drive(after, resolving(), q => q.kind === 'cards' ? select(card.instanceId) : undefined);
  const confirmed = commitMoveDraft(after, preview.draft);
  if (confirmed.kind !== 'complete') throw Error('Expected a completed chain');
  const closed = confirmed.session;
  expect(preview.preview.state).toEqual(closed.state);
  expect(preview.preview.operations).toEqual(closed.nodes.slice(after.nodes.length)
    .flatMap(row => row.executable.clauses.flatMap(outcome => outcome.operations)));
  expect(closed.nodes.at(-1)!.executable.clauses).toHaveLength(mode === 'set' ? 1 : 0);
  expect(closed.state.cards.find(row=>row.instanceId===card.instanceId)?.location.zone).toBe(mode === 'field' ? zone : 'graveyard');
});

it('records restriction source and start and refuses a subsequent prohibited summon', () => {
  const rule = {key:'limit', action:'summon', forbidden:hand, affectedSide:'actor',
    starts:'application',duration:'endOfTurn'} as const;
  const start = withEffects(scene(),definition([clause('limit',{kind:'restrict',restriction:rule},{phase:'resolution'})]));
  const route = commit(commit(start,activating(start)),resolving());
  expect(route.state.restrictions).toMatchObject([{id:expect.stringMatching(/^restriction:/),definition:rule,
    player:'self',source:at(start.state.cards[0]),startsAt:route.nodes.at(-2)!.executable.id}]);
  const draft = startMoveDraft({kind:'procedure',procedure:'normal'});
  const result = commitMoveDraft(route,{...draft,answers:[select(start.state.cards[0].instanceId),select('monster/self/0')]});
  expect(result).toMatchObject({kind:'refusal',diagnostic:{code:'restriction-violated',status:'条件を満たさない'}});
});

it('asks for notes before committing a hand-entered unsupported authored clause', () => {
  const start = withEffects(scene(),definition([{key:'review',capability:'unsupported',sourceText:'test',
    phase:'activation',isMandatory:true,choices:[],evidenceId:'test'}]));
  const preview = drive(start, activating(start), q => {
    if (q.kind === 'manualClause') return { kind: 'manual', status: 'applied', operations: [] };
    if (q.kind === 'manualNotes') return { kind: 'notes', notes: {
      playerChoice: '確認しました。', evidenceNote: '本文を確認しました。' } };
  });
  expect(preview.questions.at(-1)?.kind).toBe('manualNotes');
  expect(commitMoveDraft(start, preview.draft).kind).toBe('complete');
  expect(start.nodes).toEqual([]);
});

it('passes before an open activation at both an afterProcedure and an afterChain window', () => {
  const base = scene();
  const start = withEffects(fillMonsters(base,[base.state.cards[0].instanceId]),definition([],{
    timing:{phases:['main1'],opportunity:['open','linkResponse']},
  }));
  const first = commit(start,activating(start));
  const closed = commit(first,resolving());
  const second = commit(closed,activating(closed));
  for (const [route,window] of [[first,start.state.window],[second,closed.state.window]] as const) {
    const [pass,activation] = route.nodes.slice(-2).map(row=>row.executable);
    expect(pass).toMatchObject({actor:'opponent',lifecycle:{kind:'pass',window}});
    expect(activation.lifecycle).not.toHaveProperty('respondsTo');
    expect(route.actions.at(-1)?.nodeIds).toEqual([pass.id,activation.id]);
  }
});

it.each(['normal','monsterSet'] as const)('uses an authored Normal Summon procedure for %s', procedure => {
  const effect = definition([clause('normal', {kind:'summon',method:'normal',selector:hand},
    {phase:'procedure'})], {domain:'procedure',timing:{opportunity:'procedure',phases:['main1']}});
  const start = withEffects(scene(),effect);
  const card = start.opening.hand[1].card;
  const after = commit(start,startMoveDraft({kind:'procedure',procedure}),q => {
    if (q.kind === 'source') return select(card.instanceId);
    if (q.kind === 'slot') return select(q.candidates[1].id);
  });
  expect(after.nodes[0].executable.versions.definitions).toEqual([reference(effect)]);
  expect(after.nodes[0].executable.clauses[0].operations[0]).toMatchObject({
    method:'normal',card:{instanceId:card.instanceId},to:{slot:1,face:procedure==='normal'?'up':'down',
      position:procedure==='normal'?'attack':'defense'}});
});

it('commits 十二獣ブルホーン ② with its selected material going directly to the graveyard', () => {
  const archive = buildZoodiacSuenRoute();
  let session = valueOf(startRouteSession(archive.decks[0], archive.openings[0], zoodiac, () => undefined));
  for (const { executable } of archive.nodes) {
    const point = executable.lifecycle;
    if (point.kind === 'activate' && point.link.effect.effectKey === effects.search.effectKey) {
      const cost = executable.clauses.flatMap(clause => clause.operations).find(op => op.kind === 'detach')!;
      const draft = startMoveDraft({kind:'activation', source:point.link.source.instanceId});
      const preview = drive(session, draft, q => {
        if (q.kind === 'effect') return select(q.candidates.find(row => row.effect?.effectKey === effects.search.effectKey)!.id);
        if (q.kind === 'cards') return select(cost.material);
      });
      expect(preview.questions.map(q => q.kind)).toEqual(['effect','cards']);
      const recorded = commitMoveDraft(session, preview.draft);
      if (recorded.kind !== 'complete') throw Error('Expected committed activation');
      const node = recorded.session.nodes.at(-1)!.executable;
      expect(node.clauses.flatMap(clause => clause.operations)).toEqual([cost]);
      expect(recorded.session.state.cards.find(card => card.instanceId === cost.material)?.location)
        .toEqual({zone:'graveyard',player:'self'});
      return;
    }
    session = {...session, state:valueOf(applyNode(session.state, executable, zoodiac, 'replay'))};
  }
  throw Error('Expected authored activation in fixture');
});

it.each([[90008,'send','up'],[90101,'return','down']] as const)(
  'uses the rule-fixed Extra Deck face for a %s %s', (cid, reason, face) => {
    const base = scene();
    const card = base.state.cards.find(row => row.identity.kind === 'known' && row.identity.konamiId === cid)!;
    const selector = {side:'actor',zones:['monster']} as const;
    const start = withEffects(fillMonsters(base,[card.instanceId]),definition([
      clause('move',{kind:'move',selector,to:'extra',reason,cause:'effect'},{
        phase:'resolution',choices:[selectorChoice('chosen',selector)]})]));
    const active = commit(start,activating(start));
    const preview = drive(active,resolving(), q => q.kind === 'cards' ? select(card.instanceId) : undefined);
    expect(preview.questions.some(q => q.kind === 'face' || q.kind === 'destination')).toBe(false);
    const closed = commitMoveDraft(active,preview.draft);
    if (closed.kind !== 'complete') throw Error('Expected committed resolution');
    expect(closed.session.state.cards.find(row => row.instanceId === card.instanceId)?.location)
      .toEqual({zone:'extra',player:'self',face});
  });

it.each(['up','down'] as const)('uses the authored banish face without a destination question (%s)', destinationFace => {
  const start = withEffects(scene(),definition([clause('banish',{kind:'move',selector:hand,to:'banished',
    reason:'banish',cause:'effect',destinationFace},{phase:'resolution',choices:[selectorChoice('card',hand)]})]));
  const active = commit(start,activating(start));
  const card = active.opening.hand[1].card;
  const preview = drive(active,resolving(),q => q.kind === 'cards' ? select(card.instanceId) : undefined);
  expect(preview.questions.map(q => q.kind)).toEqual(['clauseStatus','cards']);
  const closed = commitMoveDraft(active,preview.draft);
  if (closed.kind !== 'complete') throw Error('Expected committed resolution');
  expect(closed.session.state.cards.find(row => row.instanceId === card.instanceId)?.location)
    .toEqual({zone:'banished',player:'self',face:destinationFace});
});
