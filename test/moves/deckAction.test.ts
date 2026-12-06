import { expect, it } from 'vitest';
import { startOpening, type CardAttributes, type DeckVersion, type EffectClause, type Selector } from '../../src/core';
import { answerMoveDraft, backMoveDraft, commitMoveDraft, readMoveDraft, startRouteSession,
  type MoveDraft, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activating, clause, deck, definition, drive, hand, question, resolving, select,
  selectorChoice, withEffects } from './draftScene';
import { catalog, db, scene } from './scene';

function partial(entries: EffectClause[], kindOnlyCopies = 1,
  kinds: CardAttributes['kinds'] = ['spell','trap']) {
  const version: DeckVersion = { deckId:'partial',revision:'1',registration:'partial',
    context:{format:'MD'},mainTotal:10,entries:{main:[
      {konamiId:90001,copies:1,certainty:'exact'}, {konamiId:90008,copies:2,certainty:'exact'},
      {konamiId:90002,copies:1,certainty:'exact'},
      {attributes:{kinds},copies:kindOnlyCopies,certainty:'exact'},
    ],extra:[],side:[]} };
  const {opening} = valueOf(startOpening(version,{id:'partial',method:'specified',hand:[
    {card:{kind:'card',konamiId:90001},use:'available'},
    {card:{kind:'entry',entryIndex:3},use:'available'},
    {card:{kind:'unregistered'},use:'available'},
    {card:{kind:'card',konamiId:90002},use:'reserved'},
    {card:{kind:'unregistered'},use:'reserved'},
  ]}));
  const selected = {...catalog,cards:catalog.cards.filter(row=>[90001,90002,90008].includes(row.konamiId))};
  return withEffects(valueOf(startRouteSession(version,opening,selected,db.getCard)),definition(entries));
}
function record(route: RouteSession, draft: MoveDraft) {
  const result = commitMoveDraft(route,draft,db.search);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.kind));
  return result.session;
}
function activate(route: RouteSession) {
  return record(route,drive(route,activating(route)).draft);
}
it.each(['activation','resolution'] as const)('checks requested names and selects the second registered copy at %s', phase => {
  const start = partial([clause('add',{kind:'move',selector:deck,to:'hand',reason:'addToHand',cause:'effect'},
    {phase,choices:[selectorChoice('wanted',deck)]}),clause('show',{kind:'reveal',selector:hand,recipient:'other'},
      {phase,requiresApplied:'add'})]);
  const route = phase === 'activation' ? start : activate(start);
  const draft = phase === 'activation' ? activating(route) : resolving();
  const before = answerMoveDraft(draft, phase === 'activation' ?
    select(question(route,draft).candidates[0].id) : select('apply'));
  const names = question(route,before,db.search);
  expect(names.kind).toBe('searchName');
  expect(names.candidates.map(row=>row.konamiId)).toEqual([90008]);
  expect(names.search!('上級').map(row=>row.konamiId)).toContain(90006);
  const snapshot = JSON.stringify(route.state);
  for (const [id,code,status] of [[90006,'deck-presence-unknown','情報不足'],
    [90002,'deck-card-absent','条件を満たさない']] as const) {
    const attempt = answerMoveDraft(before,{kind:'name',konamiId:id});
    const rejection = commitMoveDraft(route,attempt,db.search);
    expect(rejection).toMatchObject({kind:'refusal',draft:attempt,diagnostic:{code,status}});
    if (rejection.kind === 'refusal') expect(rejection.diagnostic.reason).toContain(db.getCard(id)!.name);
    expect(JSON.stringify(route.state)).toBe(snapshot);
    expect(backMoveDraft(attempt)).toEqual(before);
  }
  const picked = answerMoveDraft(before,{kind:'name',konamiId:90008});
  const copies = question(route,picked,db.search).candidates;
  expect(copies).toHaveLength(2);
  const second = copies[1].id;
  const finished = record(route,answerMoveDraft(picked,select(second)));
  const node = finished.nodes.find(row=>row.executable.lifecycle.kind === (phase === 'activation' ? 'activate' : 'resolve'))!;
  expect(node.executable.clauses).toMatchObject([{choices:[{choiceKey:'wanted',cards:[second]}],
    operations:[{kind:'move',card:{instanceId:second}}]}, {operations:[{kind:'reveal',card:{instanceId:second,location:{zone:'hand'}}}]}]);
  expect(finished.state.cards.find(row=>row.instanceId===second)?.knownTo).toContain('opponent');
  if (phase === 'resolution') {
    expect(route.nodes[0].executable.clauses).toEqual([]);
    expect(route.state.window?.kind).toBe('link');
    expect(node.historical.summary).toBe('振り子を手札に加えました。');
  }
});

it('pays a kind-only discard, returns the missing kind, and rejects the reserved hand cost', () => {
  const selector: Selector = {...hand,attributes:{kinds:['spell','trap']}};
  const start = partial([clause('discard',{kind:'move',selector,to:'graveyard',reason:'discard',cause:'cost'},
    {choices:[selectorChoice('payment',selector)]})]);
  const initial = activating(start);
  const draft = answerMoveDraft(initial,select(question(start,initial).candidates[0].id));
  const handCards = start.opening.hand.map(entry=>entry.card.instanceId);
  const paid = record(start,answerMoveDraft(draft,select(handCards[1])));
  expect(paid.state.cards.find(row=>row.instanceId===handCards[1])?.location.zone).toBe('graveyard');
  for (const [i,code] of [[2,'selector-fact-unknown'],[3,'reserved-hand-cost']] as const) {
    const refused = commitMoveDraft(start,answerMoveDraft(draft,select(handCards[i])));
    expect(refused).toMatchObject({kind:'refusal',diagnostic:{code,...(i===2 && {status:'情報不足'})}});
    expect(start.nodes).toEqual([]);
  }
});

it.each(['draw','banishTop'] as const)('commits a specified and two fresh unknown results for %s', kind => {
  const start = partial([clause('top',{kind,count:3},{phase:'resolution'})]);
  const active = activate(start);
  const draft = resolving();
  let modes = 0;
  const specified = start.opening.remaining.main[1].instanceId;
  const result = drive(active,draft,q=>{
    if (q.kind === 'drawMode') return select(modes++ === 0 ? 'specified' : 'unknown');
    if (q.kind === 'drawCard') return select(specified);
    if (q.kind === 'face') return select('down');
  });
  const after = record(active,result.draft);
  const operations = after.nodes.at(-2)!.executable.clauses[0].operations;
  const op = operations[0];
  if (op.kind !== 'draw' && op.kind !== 'banishTop') throw Error('Expected a deck result');
  expect(op).toMatchObject({kind,...(kind==='banishTop' && {face:'down'}),results:[
    {kind:'specified',instanceId:specified},{kind:'unknown'},{kind:'unknown'}]});
  const ids = op.results.flatMap(row=>row.kind==='unknown' ? [row.resultId] : []);
  expect(new Set(ids).size).toBe(2);
  const zone = kind==='draw' ? 'hand' : 'banished';
  expect(after.state.cards.filter(card=>ids.includes(card.instanceId)).map(card=>card.location.zone)).toEqual([zone,zone]);
  for (const row of op.results) if (row.kind==='unknown') {
    expect(row.candidates).not.toContain(specified);
    expect(new Set(row.candidates)).toEqual(new Set(start.opening.remaining.main.map(card=>card.instanceId)
      .filter(id=>id!==specified)));
  }
  expect(after.state.players.self.remainingDeckCount).toBe(start.state.players.self.remainingDeckCount! - 3);
});

it('offers both feasible original copies for a known-present name after an unknown draw', () => {
  const start = partial([clause('draw',{kind:'draw',count:1},{phase:'resolution'}),
    clause('add',{kind:'move',selector:deck,to:'hand',reason:'addToHand',cause:'effect'},
      {phase:'resolution',choices:[selectorChoice('wanted',deck)]}),
    clause('reveal',{kind:'reveal',selector:hand,recipient:'other'},{phase:'resolution',requiresApplied:'add'})]);
  const active = activate(start);
  const ids = start.opening.remaining.main.filter(card=>card.identity.kind==='known')
    .map(card=>card.instanceId);
  const draft = drive(active,resolving(),q=>{
    if (q.kind === 'drawMode') return select('unknown');
    if (q.kind === 'searchName') return {kind:'name',konamiId:90008};
    if (q.kind === 'cards') {
      expect(q.candidates.map(row=>row.id).sort()).toEqual([...ids].sort());
      return select(ids[1]);
    }
  },db.search).draft;
  const closed = record(active,draft);
  expect(closed.nodes.at(-2)!.executable.clauses[2].operations[0]).toMatchObject({
    kind:'reveal',card:{instanceId:ids[1],location:{zone:'hand'}}});
});

it.each(['name','instances'])('refuses a second undetermined copy and keeps all resolution answers (%s)', path => {
  const start = withEffects(scene(undefined, [90008, 90008, 90002]), definition([
    clause('draw', {kind:'draw', count:1}, {phase:'resolution'}),
    clause('add', {kind:'move', selector:deck, to:'hand', reason:'addToHand', cause:'effect'},
      {phase:'resolution', choices:[selectorChoice('copies', deck, 2)]})]));
  const active = activate(start);
  const cards = start.opening.remaining.main.filter(card => card.identity.kind === 'known'
    && card.identity.konamiId === 90008);
  expect(cards).toHaveLength(2);
  const searchAnswers = path === 'name' ? [{kind:'name',konamiId:90008} as const] : [];
  const chosen = select(...cards.map(card => card.instanceId));
  const draft = {...resolving(), answers:[select('apply'),select('unknown'),select('apply'),...searchAnswers,chosen]};
  const snapshot = JSON.stringify(active.state);
  expect(commitMoveDraft(active, draft, db.search)).toMatchObject({kind:'refusal', draft,
    diagnostic:{code:'deck-presence-unknown',status:'情報不足'}});
  expect(JSON.stringify(active.state)).toBe(snapshot);
  expect(active.state.window?.kind).toBe('link');
  const changed = answerMoveDraft(backMoveDraft(draft), select(cards[1].instanceId));
  expect(record(active,changed).nodes.at(-2)!.executable.clauses[1].operations)
    .toMatchObject([{card:{instanceId:cards[1].instanceId}}]);
  const otherCard = start.opening.remaining.main.find(card => card.identity.kind === 'known'
    && card.identity.konamiId === 90002)!;
  const specified = {...resolving(),answers:[select('apply'),select('specified'),
    select(otherCard.instanceId),select('apply'),...searchAnswers,chosen]};
  expect(record(active,specified).nodes.at(-2)!.executable.clauses[1].operations)
    .toMatchObject(cards.map(card => ({card:{instanceId:card.instanceId}})));
});

it.each([true,false])('requires named deck copies but allows a direct graveyard origin (choice: %s)', withChoice => {
  const selector: Selector = {side:'actor',zones:['deck','graveyard']};
  const start = partial([
    clause('cost',{kind:'move',selector:{...hand,relation:'effectSource'},to:'graveyard',reason:'discard',cause:'cost'}),
    clause('draw',{kind:'draw',count:1},{phase:'resolution'}),
    clause('add',{kind:'move',selector,to:'hand',reason:'addToHand',cause:'effect'},
      {phase:'resolution',choices:withChoice ? [selectorChoice('card',selector)] : []})]);
  const active = activate(start);
  const before = {...resolving(),answers:[select('apply'),select('unknown'),select('apply')]};
  const prompt = question(active,before,db.search);
  const grave = active.opening.hand[0].card.instanceId;
  expect(prompt.candidates.some(row=>row.id===grave)).toBe(true);
  expect(prompt.candidates.some(row=>row.label==='不明なカード' && row.card?.location.zone==='deck')).toBe(false);
  expect(prompt.search!('振り子').some(row=>row.konamiId===90008)).toBe(true);
  const preview = readMoveDraft(active, before, db.search).preview;
  const hidden = preview.state.cards.find(card => card.location.zone === 'deck'
    && card.identity.kind === 'unresolved')!;
  expect(commitMoveDraft(active,answerMoveDraft(before,select(hidden.instanceId)),db.search))
    .toMatchObject({kind:'refusal',diagnostic:{code:'draft-answer-invalid'}});
  const named = answerMoveDraft(before,{kind:'name',konamiId:90008});
  const copies = question(active,named,db.search).candidates;
  expect(copies).toHaveLength(2);
  for (const [id,zone,prior] of [[copies[1].id,'deck',named],[grave,'graveyard',before]] as const) {
    const closed = record(active,answerMoveDraft(prior,select(id)));
    expect(closed.nodes.at(-2)!.executable.clauses[1].operations).toMatchObject([
      {card:{instanceId:id,location:{zone}},to:{zone:'hand'}}]);
  }
});

it.each([true,false])('sends a registered kind-only Spell/Trap from the deck (choice: %s)', withChoice => {
  const selector: Selector = {...deck,attributes:{kinds:['spell','trap']}};
  const start = partial([clause('send',{kind:'move',selector,to:'graveyard',reason:'send',cause:'effect'},
    {phase:'resolution',choices:withChoice ? [selectorChoice('card',selector)] : []})],2);
  const slot = start.opening.remaining.main.find(card=>card.identity.kind==='anonymous' &&
    card.identity.attributes.kinds?.includes('spell'))!;
  const active = activate(start);
  const before = answerMoveDraft(resolving(),select('apply'));
  expect(question(active,before,db.search).candidates.some(row=>row.id===slot.instanceId)).toBe(true);
  const closed = record(active,answerMoveDraft(before,select(slot.instanceId)));
  expect(closed.nodes.at(-2)!.executable.clauses[0].operations).toMatchObject([
    {card:{instanceId:slot.instanceId,location:{zone:'deck'}},to:{zone:'graveyard'}}]);
});

it.each([1,2])('checks whether a registered kind-only copy remains after an unknown draw (%i in deck)', count => {
  const selector: Selector = {...deck,attributes:{kinds:['spell','trap']}};
  const start = partial([clause('draw',{kind:'draw',count:1},{phase:'resolution'}),
    clause('send',{kind:'move',selector,to:'graveyard',reason:'send',cause:'effect'},
      {phase:'resolution',choices:[selectorChoice('payment',selector)]})], count + 1);
  const selected = start.opening.remaining.main.find(card => card.identity.kind === 'anonymous'
    && card.identity.attributes.kinds?.includes('spell'))!;
  const active = activate(start);
  const draft = {...resolving(),answers:[select('apply'),select('unknown'),select('apply'),select(selected.instanceId)]};
  const result = commitMoveDraft(active,draft,db.search);
  if (count === 1) {
    expect(result).toMatchObject({kind:'refusal',draft,diagnostic:{code:'deck-presence-unknown',status:'情報不足'}});
    expect(active.state.window?.kind).toBe('link');
  } else {
    expect(result.kind).toBe('complete');
    if (result.kind === 'complete') expect(result.session.state.cards.find(card => card.instanceId === selected.instanceId)?.location)
      .toEqual({zone:'graveyard',player:'self'});
  }
});

it('can send a matching named instance directly by its known kind or search it by name', () => {
  const selector: Selector = {...deck,attributes:{kinds:['spell','trap']}};
  const start = withEffects(scene(undefined,[90002,90003]),definition([
    clause('send',{kind:'move',selector,to:'graveyard',reason:'send',cause:'effect'},{phase:'resolution'})]));
  const active = activate(start);
  const before = answerMoveDraft(resolving(),select('apply'));
  const target = start.opening.remaining.main.find(card => card.identity.kind === 'known' && card.identity.konamiId === 90003)!;
  for (const answer of [select(target.instanceId),{kind:'name',konamiId:90003} as const]) {
    const draft = answerMoveDraft(before,answer);
    expect(record(active,draft).state.cards.find(card => card.instanceId === target.instanceId)?.location)
      .toEqual({zone:'graveyard',player:'self'});
  }
});

it.each(['operand', 'choice', 'action', 'both'])('commits a guaranteed Spell slot with the selector on %s', mode => {
  const selector: Selector = {...deck, attributes:{kinds:['spell']}};
  const start = withEffects(scene(undefined, [90002, 90004]), definition([
    clause('draw', {kind:'draw', count:1}, {phase:'resolution'}),
    clause('send', {kind:'move', selector:mode === 'choice' ? deck : selector,
      to:'graveyard', reason:'send', cause:'effect'}, {phase:'resolution',
      choices:mode === 'operand' ? [] : [selectorChoice('chosen', mode === 'action' ? deck : selector)]})]));
  const active = activate(start);
  const before = {...resolving(), answers:[select('apply'), select('unknown'), select('apply')]};
  const result = readMoveDraft(active, before, db.search);
  if (result.kind !== 'question') throw Error('Expected the Spell selection');
  const slot = result.preview.state.cards.find(card => card.location.zone === 'deck')!;
  expect(slot.identity.kind).toBe('unresolved');
  expect(result.question.candidates).toContainEqual(expect.objectContaining({id:slot.instanceId, match:'matches'}));
  const closed = record(active, answerMoveDraft(before, select(slot.instanceId)));
  const resolution = closed.nodes.at(-2)!;
  expect(resolution.historical.judgment.status).toBe('合法');
  expect(resolution.executable.clauses[1].operations).toMatchObject([
    {card:{instanceId:slot.instanceId, location:{zone:'deck'}}, to:{zone:'graveyard'}}]);
});

it.each(['mixed kinds', 'named search'] as const)('refuses an unresolved deck slot for %s', mode => {
  const selector: Selector = {...deck, attributes:{kinds:['spell']}};
  const named = mode === 'named search';
  const start = withEffects(scene(undefined, [90002, named ? 90004 : 90003]), definition([
    clause('draw', {kind:'draw', count:1}, {phase:'resolution'}),
    clause('move', {kind:'move', selector, to:named ? 'hand' : 'graveyard',
      reason:named ? 'addToHand' : 'send', cause:'effect'}, {phase:'resolution'})]));
  const active = activate(start);
  const before = {...resolving(), answers:[select('apply'), select('unknown'), select('apply')]};
  const result = readMoveDraft(active, before, db.search);
  if (result.kind !== 'question') throw Error('Expected a deck selection');
  const slot = result.preview.state.cards.find(card => card.location.zone === 'deck')!;
  expect(result.question.candidates.map(row => row.id)).not.toContain(slot.instanceId);
  const draft = answerMoveDraft(before, select(slot.instanceId));
  expect(commitMoveDraft(active, draft, db.search)).toMatchObject({kind:'refusal', draft,
    diagnostic:{code:'draft-answer-invalid'}});
});

it('returns the blocking Extra Deck face diagnostic before asking for a face', () => {
  const start = partial([clause('place', {kind:'move', selector:hand, to:'extra', reason:'place', cause:'effect'},
    {phase:'resolution', choices:[selectorChoice('chosen', hand)]})], 1, ['monster']);
  const active = activate(start);
  const monster = start.opening.hand[1].card;
  const draft = {...resolving(), answers:[select('apply'), select(monster.instanceId)]};
  expect(commitMoveDraft(active, draft)).toMatchObject({kind:'refusal', draft,
    diagnostic:{code:'pendulum-type-unknown', status:'情報不足', detail:monster.instanceId}});
});

it('reports the named card as absent when the first removal empties the deck', () => {
  const start = withEffects(scene(undefined, [90008, 90008]), definition([
    clause('draw', {kind:'draw', count:1}, {phase:'resolution'}),
    clause('add', {kind:'move', selector:deck, to:'hand', reason:'addToHand', cause:'effect'},
      {phase:'resolution', choices:[selectorChoice('copies', deck, 2)]})]));
  const active = activate(start);
  const copies = start.opening.remaining.main.map(card => card.instanceId);
  const draft = {...resolving(), answers:[select('apply'), select('unknown'), select('apply'),
    {kind:'name', konamiId:90008} as const, select(...copies)]};
  const result = commitMoveDraft(active, draft, db.search);
  expect(result).toMatchObject({kind:'refusal', draft, diagnostic:{code:'deck-card-absent',
    status:'条件を満たさない', reason:expect.stringContaining(db.getCard(90008)!.name)}});
  expect(active.state.window?.kind).toBe('link');
});
