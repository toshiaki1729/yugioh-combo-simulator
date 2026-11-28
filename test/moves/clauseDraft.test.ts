import { describe, expect, it } from 'vitest';
import { createCardDb } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { valueOf } from '../core/helpers/branchRoute';
import { startRouteSession } from '../../src/moves';
import { startOpening, type DeckVersion, type ClauseAction, type EffectClause, type Selector } from '../../src/core';
import { answerMoveDraft, backMoveDraft, readMoveDraft, startMoveDraft, type DraftQuestion } from '../../src/moves';
import { activating, at, clause, commitPhase, deck, definition, drive, effectResult, hand, pending,
  question, resolving, select, selectorChoice, withEffects } from './draftScene';
import { db, scene } from './scene';

const search = { kind: 'move', selector: deck, to: 'hand', reason: 'addToHand', cause: 'effect' } as const;
const reveal: ClauseAction = { kind: 'reveal', selector: hand, recipient: 'other' };
const shuffle: ClauseAction = { kind: 'shuffle', ruleDeck: 'actor' };

describe('phase and operand binding', () => {
  it.each(['apply', 'fail', 'partial'] as const)('follows a %s search with exactly its actual reveals and rule shuffle', mode => {
    const route = pending([clause('search', search, { choices: [selectorChoice('wanted', deck, 2)] }),
      clause('show', reveal, { requiresApplied: 'search', subjectChoice: 'wanted' }),
      clause('mix', shuffle, { requiresApplied: 'search' })], scene(undefined, [90001, 90001]));
    const copies = route.opening.remaining.main.map(row => row.instanceId);
    const result = drive(route, resolving(), q => {
      if (q.kind === 'clauseStatus') return select(mode);
      if (q.kind === 'cards') return mode === 'partial' ? select(...copies) : select(copies[1]);
      if (q.kind === 'partialCards') return select(copies[1]);
    });
    const record = effectResult(result.result);
    const changed = mode !== 'fail';
    expect(record.clauses.map(row => row.status)).toEqual([mode === 'apply' ? 'applied' : 'failed',
      changed ? 'applied' : 'skipped', changed ? 'applied' : 'skipped']);
    if (changed) {
      expect(result.preview.operations.map(op => op.kind)).toEqual(['move', 'reveal', 'shuffle']);
      expect(result.preview.operations[0]).toMatchObject({ card: { instanceId: copies[1], location: { zone: 'deck' } } });
      expect(result.preview.operations[1]).toMatchObject({ card: { instanceId: copies[1], location: { zone: 'hand' } } });
      expect(record.clauses[1].choices).toEqual([]);
    } else expect(result.preview.operations).toEqual([]);
    const committed = commitPhase(route, record);
    expect(committed.state.cards).toEqual(result.preview.state.cards);
    expect(committed.state.players).toEqual(result.preview.state.players);
  });

  it.each(['left', 'right'])('reuses the activation target and %s option only at resolution', option => {
    const zones: Selector = { zones: ['hand'], side: 'actor' };
    const choice = { kind: 'option' as const, key: 'branch', optionKeys: ['left', 'right'] };
    const effect = definition([clause('select', { kind: 'choose' }, { choices: [choice,
      { kind: 'targets', key: 'target', minimum: 1, maximum: 1, selector: zones }] }),
      clause('show', reveal, { phase: 'resolution', requiresApplied: 'select', subjectChoice: 'target',
        whenOption: { choiceKey: choice.key, optionKey: 'left' } }),
      clause('cost', { kind: 'payLifePoints', amount: 100, payer: 'actor' }, { phase: 'resolution',
        whenOption: { choiceKey: choice.key, optionKey: 'right' } }),
      clause('optional', { kind: 'draw', count: 1 }, { phase: 'resolution', isMandatory: false })]);
    const start = withEffects(scene(), effect);
    const target = start.state.cards[1].instanceId;
    const activate = drive(start, activating(start), q => {
      if (q.kind === 'option') return select(option);
      if (q.kind === 'targets') return select(target);
    });
    expect(activate.questions.map(q => q.kind)).toEqual(['effect', 'option', 'targets']);
    const route = commitPhase(start, effectResult(activate.result));
    const result = drive(route, resolving(), q => q.clauseKey === 'optional' ? select('skip') : undefined);
    const resolved = effectResult(result.result);
    expect(resolved.clauses.every(c => !c.choices.length)).toBe(true);
    expect(resolved.clauses.at(-1)).toMatchObject({ code: 'optional-declined', status: 'skipped' });
    expect(result.preview.operations).toHaveLength(1);
    expect(result.preview.operations[0]).toMatchObject(option === 'left' ? { kind: 'reveal', card: { instanceId: target } }
      : { kind: 'payLifePoints', player: 'self', amount: 100 });
    expect(commitPhase(route, resolved).state.players).toEqual(result.preview.state.players);
  });

  it('replays a changed by-hand answer before listing candidates for the next clause', () => {
    const first: EffectClause = { key: 'manual', phase: 'activation', isMandatory: true,
      choices: [], capability: 'unsupported', evidenceId: 'e', sourceText: '手札を墓地へ送ります。' };
    const selector: Selector = { side: 'actor', zones: ['graveyard'] };
    const start = withEffects(scene(), definition([first, clause('pick', { kind: 'choose' },
      { requiresApplied: 'manual', choices: [selectorChoice('sent', selector)] })]));
    const initial = activating(start);
    const draft = answerMoveDraft(initial, select(question(start, initial).candidates[0].id));
    expect(question(start, draft)).toMatchObject({ kind: 'manualClause', sourceText: first.sourceText });
    const send = (index: number) => ({ kind: 'manual' as const, status: 'applied' as const, operations: [{
      kind: 'move' as const, card: at(start.state.cards[index]), cause: 'effect' as const, reason: 'send' as const,
      to: { zone: 'graveyard' as const, player: 'self' as const } }] });
    const original = answerMoveDraft(draft, send(0));
    const changed = answerMoveDraft(backMoveDraft(original), send(1));
    for (const [index, path] of [original, changed].entries()) {
      const next = question(start, path);
      expect(next.candidates.filter(c => c.match === 'matches').map(row => row.id)).toEqual([start.state.cards[index].instanceId]);
      expect(next.candidates.filter(c => c.match === 'doesNotMatch').every(c => c.diagnostic?.code === 'selector-mismatch')).toBe(true);
    }
    expect(readMoveDraft(start, changed).preview.operations).toEqual(send(1).operations);
    expect(start.state.cards.slice(0, 2).map(row => row.location.zone)).toEqual(['hand', 'hand']);
  });

  it('lists matches, mismatches and unknown facts and reports the selected diagnostic', () => {
    const effect = definition([clause('cards', { kind: 'choose' }, { choices: [selectorChoice('pick',
      { zones: ['hand'], side: 'actor', konamiIds: [90001] })] })]);
    const session = withEffects(scene(), effect);
    const state = { ...session.state, cards: session.state.cards.map((card, i) => i === 1
      ? { ...card, identity: { kind: 'anonymous' as const, attributes: {} } } : card) };
    const route = { ...session, state };
    const start = activating(route);
    const draft = answerMoveDraft(start, select(question(route, start).candidates[0].id));
    const rows = question(route, draft).candidates;
    expect(rows.map(row => row.id)).toEqual(state.cards.map(card => card.instanceId));
    expect(new Set(rows.map(row => row.match))).toEqual(new Set(['matches','doesNotMatch','informationMissing']));
    for (const row of rows.filter(c => c.diagnostic)) {
      const answered = answerMoveDraft(draft, select(row.id));
      expect(readMoveDraft(route, answered)).toMatchObject({ kind: 'refusal', draft: answered,
        diagnostic: { code: row.diagnostic!.code } });
    }
  });

  it('changes candidate matches and accepted cardinality when only a selector zone or maximum changes', () => {
    function ask(zone: 'hand' | 'deck', maximum: number) {
      const session = withEffects(scene(), definition([clause('c', { kind: 'choose' }, {
        choices: [selectorChoice('k', { side: 'actor', zones: [zone] }, maximum)] })]));
      const initial = activating(session);
      const draft = answerMoveDraft(initial, select(question(session, initial).candidates[0].id));
      const q = question(session, draft);
      const matches = q.candidates.filter(c => c.match === 'matches');
      return { q, matches, selection: readMoveDraft(session, answerMoveDraft(draft, select(matches[0].id, matches[1].id))) };
    }
    expect(ask('hand', 1).matches.map(c => c.card!.location.zone)).toEqual(Array(5).fill('hand'));
    expect(ask('deck', 1).matches.map(c => c.card!.location.zone)).toEqual(['deck', 'deck']);
    expect(ask('hand', 1).selection).toMatchObject({ kind: 'refusal', diagnostic: { code: 'draft-answer-invalid' } });
    expect(ask('hand', 2).selection).toMatchObject({ kind: 'complete' });
  });

  it('renames catalog CIDs and effect, clause, choice and option keys without changing the draft', () => {
    function build(id: number, prefix: string) {
      const effect = definition([clause(prefix+'branch', {kind:'choose'}, { choices: [
        { key: prefix+'key', kind: 'option', optionKeys: [prefix+'a', prefix+'b'] }] }),
        clause(prefix+'search', { ...search, selector: { ...deck, konamiIds: [id] } }, {
          choices: [selectorChoice(prefix+'copy', { ...deck, konamiIds: [id] })],
          whenOption:{ choiceKey:prefix+'key', optionKey:prefix+'a' } }),
        clause(prefix+'cost', {kind:'payLifePoints', amount:200}, { whenOption:{ choiceKey:prefix+'key', optionKey:prefix+'b' } })
      ], { konamiId:id, effectKey:prefix+'effect' });
      const data = createCardDb({ version:1, generatedAt:'test', cards:[
        {konamiId:id,name:'試験用',kinds:['monster'],level:4,monsterTypes:['effect']}] });
      const catalog = assembleCatalog([id],data,{cards:[],evidence:[]}).catalog;
      const version:DeckVersion = { deckId:'renamed',revision:'1',context:{format:'MD'},
        registration:'full',mainTotal:7,entries:{ main:[{konamiId:id,copies:7}],extra:[],side:[] } };
      const { opening } = valueOf(startOpening(version,{id:'same',method:'specified',
        hand:Array.from({length:5},()=>({card:{kind:'card',konamiId:id},use:'available'}))}));
      const route = withEffects(valueOf(startRouteSession(version,opening,catalog,data.getCard)),effect);
      const result = drive(route, activating(route), (q: DraftQuestion) => {
        if (q.kind === 'option') return select(prefix+'a');
        if (q.kind === 'cards') return select(q.candidates.find(c => c.match === 'matches')!.id);
      });
      return JSON.stringify({questions:result.questions, ops:result.preview.operations, clauses:effectResult(result.result).clauses})
        .replaceAll(String(id), 'CID').replaceAll(prefix, 'KEY');
    }
    expect(build(91991, 'alpha-')).toEqual(build(92992, 'beta-'));
  });

  it('declares a searchable card outside the session catalog and binds the declared CID', () => {
    const base = scene();
    const effect = definition([clause('declare', {kind:'declareName'}, { choices:[
      { key:'name',kind:'declareName', distinctWithin:'declared' }] })]);
    const route = withEffects({ ...base, catalog: { ...base.catalog, cards: base.catalog.cards.filter(c => c.konamiId === 90001) } }, effect);
    const result = drive(route, startMoveDraft({kind:'activation'}), q => {
      if (q.kind === 'source') return select(route.state.cards[0].instanceId);
      if (q.kind !== 'declareName') return;
      expect(q.candidates.map(c=>c.id)).not.toContain('90006');
      expect(q.search!('上級')).toContainEqual({ id:'90006', konamiId:90006, label:'上級' });
      return {kind:'name',konamiId:90006};
    }, db.search);
    expect(result.preview.operations).toEqual([{kind:'declareName', player:'self', historyKey:'declared', konamiId:90006}]);
    expect(commitPhase(route, effectResult(result.result)).state.declarations).toEqual(result.preview.state.declarations);
  });
});
