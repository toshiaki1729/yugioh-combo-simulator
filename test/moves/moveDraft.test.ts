import { describe, expect, it } from 'vitest';
import { decodeCatalog, decodeChoiceDefinition, type ChoiceDefinition } from '../../src/core';
import { answerMoveDraft, backMoveDraft, cancelMoveDraft, commitBareProcedure, describeDraftOptions,
  readMoveDraft, startMoveDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activating, clause, definition, drive, question, select, withEffects } from './draftScene';
import { findCards, monster, scene } from './scene';

describe('procedure drafts', () => {
  it('rebuilds a Normal Summon for the changed copy and slot and cancels without changing the session', () => {
    const route = scene();
    const draft = startMoveDraft({ kind: 'procedure', procedure: 'normal' });
    const [first, second] = question(route, draft).candidates;
    const picked = answerMoveDraft(draft, select(first.id));
    expect(question(route, picked).kind).toBe('slot');
    const changed = answerMoveDraft(backMoveDraft(picked), select(second.id));
    const result = drive(route, changed, q => select(q.candidates.find(c => c.slot?.zone === 'monster' && c.slot.slot === 3)!.id));
    const direct = valueOf(commitBareProcedure(route, { kind: 'normal', materials: [], card: second.card!.instanceId, destination: monster(3) }));
    expect(result.result).toEqual({ kind: 'procedure', session: direct, nodes: direct.nodes });
    expect(result.preview.state).toEqual(direct.state);
    expect(result.preview.operations).toEqual(direct.nodes[0].executable.clauses[0].operations);
    expect(cancelMoveDraft(changed)).toBeNull();
    expect(route.nodes).toHaveLength(0);
  });
  it('shows the reason a reserved hand card cannot be summoned or Set', () => {
    const route = scene(undefined, [], [0, 2]);
    for (const [procedure, index] of [['normal',0],['monsterSet',0],['spellTrapSet',2]] as const) {
      const draft = startMoveDraft({kind:'procedure',procedure});
      const id = route.state.cards[index].instanceId;
      expect(question(route,draft).candidates.find(row=>row.id===id)?.diagnostic?.code).toBe('reserved-hand-choice');
      expect(readMoveDraft(route,answerMoveDraft(draft,select(id)))).toMatchObject({ kind:'refusal',
        diagnostic:{code:'reserved-hand-choice'},preview:{state:route.state,operations:[]} });
    }
  });
  it('records exactly the direct Xyz Summon including the pass, reused slot and defense position', () => {
    const start = scene();
    const card = start.opening.hand[1].card.instanceId;
    const route = valueOf(commitBareProcedure(start, { kind: 'normal', card, materials: [], destination: monster(1) }));
    const target = findCards(route, 90103, 'extra')[1].instanceId;
    const draft = startMoveDraft({ kind: 'procedure', procedure: 'xyz' });
    const finished = drive(route, draft, q => {
      if (q.kind === 'source') return select(target);
      if (q.kind === 'materials') return select(card);
      if (q.kind === 'slot') return select(q.candidates.find(c => c.slot?.zone === 'monster' && c.slot.slot === 1)!.id);
      return select('defense');
    });
    expect(finished.questions.map(q => q.kind)).toEqual(['source', 'materials', 'slot', 'position']);
    const direct = valueOf(commitBareProcedure(route, { kind: 'xyz', card: target, materials: [card],
      destination: monster(1), position: 'defense' }));
    expect(finished.result).toEqual({ kind: 'procedure', session: direct, nodes: direct.nodes.slice(1) });
    const invalid = answerMoveDraft(draft, select('wrong'));
    expect(readMoveDraft(route, invalid)).toMatchObject({ kind: 'refusal', draft: invalid,
      diagnostic: { code: 'draft-answer-invalid' } });
    expect(question(route, backMoveDraft(invalid)).kind).toBe('source');
  });
});

describe('option presentations', () => {
  it('decodes optional labels and rejects invalid maps, blank labels and unknown option keys', () => {
    const old = { kind: 'option', key: 'decision', optionKeys: ['alpha', 'beta'] };
    expect(valueOf(decodeChoiceDefinition(old))).toEqual(old);
    const labelled = { ...old, optionLabels: { beta: '二つ目' } };
    expect(valueOf(decodeChoiceDefinition(labelled))).toEqual(labelled);
    for (const optionLabels of [null, [], { alpha: ' ' }, { alpha: 1 }, { gamma: '三つ目' }]) {
      expect(decodeChoiceDefinition({ ...old, optionLabels }).ok).toBe(false);
    }
  });
  it('distinguishes same-kind options by zone or label and reports indistinguishable renamed keys', () => {
    const choice = { kind: 'option', key: 'decision', optionKeys: ['B', 'A'] } as const;
    function effect(second: 'hand' | 'deck') {
      return definition(choice.optionKeys.map((key, i) => clause(key, { kind: 'reveal', recipient: 'other',
        selector: { side: 'actor', zones: [i ? second : 'hand'] } }, { whenOption: { choiceKey: choice.key, optionKey: key } })));
    }
    const rows = valueOf(describeDraftOptions(effect('deck'), choice));
    expect(rows.map(row => row.description![0].selector!.zones)).toEqual([['hand'], ['deck']]);
    expect(describeDraftOptions(effect('hand'), choice)).toMatchObject({ ok: false,
      diagnostic: { code: 'draft-option-labels', detail: 'B, A' } });
    expect(valueOf(describeDraftOptions(effect('hand'), { ...choice, optionLabels: { A: '指定したカード' } }))[1].label)
      .toBe('指定したカード');
  });
  it('returns a draft refusal with both keys when the option descriptions collide', () => {
    const choose = clause('choose', { kind: 'choose' }, { choices: [
      { kind: 'option', key: 'setting', optionKeys: ['a', 'b'] }] });
    const effect = definition([choose, ...['a','b'].map(key => clause(key, { kind: 'draw', count: 1 },
      { whenOption: { choiceKey: 'setting', optionKey: key } }))]);
    const route = withEffects(scene(), effect);
    const start = activating(route);
    const draft = answerMoveDraft(start, select(question(route,start).candidates[0].id));
    expect(readMoveDraft(route, draft)).toMatchObject({ kind: 'refusal', draft,
      diagnostic: { code: 'draft-option-labels', detail: 'a, b' } });
  });
  it('distinguishes every option in the three authored catalogs, including previous revisions', () => {
    const files = import.meta.glob('../../data/catalog/*.json', { eager: true, import: 'default' });
    expect(Object.keys(files)).toHaveLength(3);
    let count = 0;
    for (const file of Object.values(files)) for (const card of valueOf(decodeCatalog(file)).cards) {
      for (const effect of [...card.effects, ...card.previousEffects ?? []]) for (const entry of effect.clauses) {
        for (const choice of entry.choices.filter((item): item is Extract<ChoiceDefinition, { kind: 'option' }> => item.kind === 'option')) {
          expect(describeDraftOptions(effect, choice), card.name + '/' + effect.effectKey + '/' + choice.key)
            .toMatchObject({ ok: true });
          count++;
        }
      }
    }
    expect(count).toBeGreaterThanOrEqual(12);
  });
});
