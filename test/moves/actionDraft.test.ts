import { describe, expect, it } from 'vitest';
import { type EffectDefinition, type Selector } from '../../src/core';
import { commitBareProcedure, listDraftEffects, startMoveDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { at, clause, commitPhase, deck, definition, drive, effectResult, hand,
  pending, reference, resolving, select, selectorChoice, withEffects } from './draftScene';
import { fillMonsters, findCards, monster, scene } from './scene';

describe('operation operands', () => {
  it('selects an unbound second copy, material, vacated slot and position for a Fusion Summon', () => {
    const start = scene(undefined, [90001]);
    const [material] = start.opening.remaining.main;
    const field = fillMonsters(start, [material.instanceId]);
    const fusion = 90103;
    const base = { ...field, catalog: { ...field.catalog, cards: field.catalog.cards.map(row =>
      row.konamiId === fusion ? { ...row, attributes: { ...row.attributes, monsterTypes: ['fusion'] } } : row) } };
    const route = pending([clause('fusion', { kind: 'summon', method:'fusion', selector: { side:'actor', zones:['extra'],
      konamiIds:[fusion] }, materials: { choiceKey:'material', to:'graveyard' } }, { choices:[
      selectorChoice('material', { side:'actor', zones:['monster'] })] })], base);
    const chosen = findCards(route, fusion, 'extra')[1];
    const result = drive(route, resolving(), q => {
      if (q.kind === 'cards') return select(material.instanceId);
      if (q.kind === 'operand') return select(chosen.instanceId);
      if (q.kind === 'slot') return select(q.candidates.find(c => c.slot?.zone === 'monster' && c.slot.slot === 0)!.id);
      if (q.kind === 'position') return select('defense');
    });
    const record = effectResult(result.result);
    expect(record.clauses[0].choices).toEqual([{ kind:'cards', choiceKey:'material', cards:[material.instanceId] }]);
    expect(result.preview.operations[0]).toMatchObject({ kind:'summon', method:'fusion', card:at(chosen),
      materials:[{card:{instanceId:material.instanceId}, to:{zone:'graveyard',player:'self'}}],
      to:{zone:'monster',slot:0,position:'defense',face:'up'} });
    expect(commitPhase(route, record).state.cards).toEqual(result.preview.state.cards);
  });

  it('records a face-down Special Summon and keeps the forced defense position out of choices', () => {
    const route = pending([clause('summon', { kind: 'summon', method: 'special', selector: deck })]);
    const target = route.opening.remaining.main[0].instanceId;
    const result = drive(route,resolving(),q => {
      if (q.kind === 'operand') return select(target);
      if (q.kind === 'slot') return select(q.candidates.find(c => c.slot?.zone === 'monster' && c.slot.slot === 4)!.id);
      if (q.kind === 'face') return select('down');
    });
    expect(result.questions.map(q => q.kind)).toEqual(['clauseStatus','operand','slot','face']);
    expect(result.preview.operations[0]).toMatchObject({kind:'summon',card:{instanceId:target},
      to:{face:'down',position:'defense',zone:'monster',slot:4}});
    const record = effectResult(result.result);
    expect(record.clauses[0].choices).toEqual([]);
    expect(commitPhase(route,record).state.cards).toEqual(result.preview.state.cards);
  });

  it('selects an attach host and detaches from that exact occurrence with two Xyz hosts in play', () => {
    const start = scene(undefined, [90001, 90001]);
    const materials = start.opening.remaining.main;
    let route = fillMonsters(start, materials.map(card => card.instanceId));
    const hosts = findCards(route, 90103, 'extra');
    for (const [i, host] of hosts.entries()) {
      route = valueOf(commitBareProcedure(route, { kind:'xyz', materials:[materials[i].instanceId],
        card:host.instanceId, destination:monster(i), position:'attack' }));
    }
    const owner = route.state.cards[0];
    const card = route.state.cards[2];
    const attach = clause('attach', { kind:'attach', selector:hand }, { choices:[selectorChoice('card',hand)] });
    const detach = clause('detach', { kind:'detach', selector: {side:'actor', zones:['material']} }, { subjectChoice:'card' });
    const effect = definition([attach,detach], { timing: {phases:['main1'],opportunity:'response'} });
    route = withEffects(route, effect);
    const result = drive(route, startMoveDraft({ kind:'activation',source:owner.instanceId }), q => {
      if (q.kind === 'cards') return select(card.instanceId);
      if (q.kind === 'host') return select(hosts[1].instanceId);
      if (q.kind === 'destination') return select('banished');
      if (q.kind === 'face') return select('down');
    });
    const record = effectResult(result.result);
    const host = route.state.cards.find(c => c.instanceId === hosts[1].instanceId)!;
    if (!('occurrenceId' in host.location)) throw Error('Missing occurrence');
    const occurrence = { instanceId:host.instanceId, occurrenceId:host.location.occurrenceId };
    expect(result.preview.operations).toEqual([{kind:'attach',card:at(card),host:occurrence},
      {kind:'detach',material:card.instanceId,host:occurrence,to:{zone:'banished',player:'self',face:'down'}}]);
    expect(record.clauses[1].choices).toEqual([]);
    expect(commitPhase(route, record).state.cards).toEqual(result.preview.state.cards);
  });

  it('takes a specified draw and two unknown top banishes with feasible candidates and fresh result IDs', () => {
    const base = scene(undefined, [90001, 90001, 90006, 90008]);
    const ids = base.opening.remaining.main.map(row => row.instanceId);
    const route = pending([clause('draw', { kind:'draw', count:1 }),
      clause('banish',{ kind:'banishTop', count:2 })], base);
    const result = drive(route, resolving(), q => {
      if (q.kind === 'drawMode') return select(q.action === 'draw' ? 'specified' : 'unknown');
      if (q.kind === 'drawCard') return select(ids[1]);
      if (q.kind === 'face') return select('down');
    });
    const [draw,banish] = result.preview.operations;
    expect(draw).toMatchObject({kind:'draw',results:[{kind:'specified',instanceId:ids[1]}]});
    if (banish.kind !== 'banishTop') throw Error('Expected top banishes');
    expect(banish.face).toBe('down');
    expect(banish.results).toHaveLength(2);
    const remaining = ids.filter(id => id !== ids[1]);
    for (const row of banish.results) {
      expect(row.kind).toBe('unknown');
      if (row.kind === 'unknown') expect(new Set(row.candidates)).toEqual(new Set(remaining));
    }
    const resultIds = banish.results.map(row => row.kind === 'unknown' && row.resultId);
    expect(new Set(resultIds).size).toBe(2);
    const committed = commitPhase(route, effectResult(result.result));
    expect(committed.state.cards).toEqual(result.preview.state.cards);
    expect(committed.state.players.self.remainingDeckCount).toBe(1);
  });

  it('asks which original to reveal for an unknown draw and honors a known deck top', () => {
    const base = scene(undefined,[90001,90008]);
    const [first,second] = base.opening.remaining.main.map(c=>c.instanceId);
    const route = pending([clause('draw',{kind:'draw',count:1}),
      clause('show',{kind:'reveal',selector:hand,recipient:'other'})],base);
    const result = drive(route, resolving(), q => {
      if (q.kind === 'drawMode') return select('unknown');
      if (q.kind === 'operand') return select(q.candidates.find(c => c.label === '不明なカード' && c.match === 'matches')!.id);
      if (q.kind === 'observedCard') return select(second);
    });
    expect(result.preview.operations[1]).toMatchObject({kind:'reveal',observedInstanceId:second});
    expect(commitPhase(route,effectResult(result.result)).state.cards).toEqual(result.preview.state.cards);
    const players = { ...base.state.players, self:{...base.state.players.self,
      recordedDeckOrder:{knownTop:[second],unordered:[first],knownBottom:[]} } };
    const ordered = pending([clause('draw',{kind:'draw',count:1})],{...base,state:{...base.state,players}});
    const known = drive(ordered,resolving(),q => q.kind === 'drawMode' ? select('unknown') : undefined);
    expect(known.preview.operations[0]).toMatchObject({results:[{kind:'unknown',candidates:[second]}]});
  });

  it('keeps a response-field requirement off the responding source and lists only current usable grants', () => {
    const start = scene();
    const material = start.state.cards[0];
    const xyz = findCards(start,90103,'extra')[0];
    const field = fillMonsters(start,[material.instanceId]);
    const overlaid = valueOf(commitBareProcedure(field,{kind:'xyz',card:xyz.instanceId,materials:[material.instanceId],
      destination:monster(0),position:'attack'}));
    const own = definition([], {konamiId:90103,timing:{opportunity:'linkResponse',phases:['main1'],
      responseFieldSource:{zones:['fieldSpell']}}});
    const grant = definition([], {effectKey:'grant',domain:'granted',printedLabel:null});
    const procedure = definition([], {konamiId:90103,domain:'procedure',timing:{opportunity:'procedure',phases:['main1']}});
    const auxiliary = definition([], {...procedure,effectKey:'auxiliary',timing:{opportunity:'continuous',phases:['main1']}});
    const explicit = definition([], { konamiId:90002, effectKey:'from-spell',domain:'granted',
      grantSource:{side:'actor',zones:['hand']} });
    const route = withEffects(overlaid,own,grant,procedure,auxiliary,explicit);
    const session = { ...route,catalog:{ ...route.catalog,cards:route.catalog.cards.map(card => ({ ...card,
      previousEffects:[definition([], {konamiId:card.konamiId,effectKey:'previous',revision:'0'})] })) } };
    const source = findCards(session,90103,'monster')[0];
    const offered = listDraftEffects(session, source,'self');
    expect(offered.map(row=>row.effect.effectKey).sort()).toEqual(['ability','from-spell','grant']);
    expect(offered.find(row=>row.effect.domain==='monster')?.diagnostic).toBeUndefined();
    expect(offered.find(row=>row.effect.effectKey==='grant')).toMatchObject({label:'下級',
      effectLabel:'付与された効果',grantSource:{instanceId:material.instanceId,location:{zone:'material'}}});
    expect(listDraftEffects(session, session.state.cards[1],'self').map(row=>row.effect.effectKey)).not.toContain('grant');
  });

  it('binds presence checks, instance negation and a restriction to the issuer and selected occurrence', () => {
    const start = scene();
    const source = start.state.cards[0];
    const field = fillMonsters(start,[source.instanceId]);
    const selector:Selector = {side:'actor',zones:['monster'],relation:'effectSource'};
    const rule = { key:'limit',forbidden:deck,action:'summon' as const,starts:'application' as const,
      duration:'endOfTurn' as const,affectedSide:'other' as const };
    const route = pending([clause('present',{kind:'checkPresence',subject:'faceUpSourceInZone',requiredField:{zones:['monster']}}),
      clause('absent',{kind:'checkPresence',subject:'respondedLink'}),
      clause('limit',{kind:'restrict',restriction:rule},{requiresApplied:'present'}),
      clause('negate',{kind:'negateInstance',selector,duration:'endOfTurn',resetsWhenFaceDown:true})],
      field);
    const result = drive(route,resolving());
    const record = effectResult(result.result);
    expect(record.clauses.map(row=>row.status)).toEqual(['applied','failed','applied','applied']);
    expect(result.preview.operations[0]).toMatchObject({kind:'applyRestriction',restriction:{
      definition:rule,player:'opponent',source:at(route.state.cards[0]),startsAt:record.nodeId}});
    expect(result.preview.operations[1]).toMatchObject({kind:'negateInstance',occurrence:{instanceId:source.instanceId},
      duration:'endOfTurn',resetsWhenFaceDown:true});
    const committed = commitPhase(route,record);
    expect(committed.state.negatedEffects).toEqual(result.preview.state.negatedEffects);
    expect(committed.state.restrictions).toEqual(result.preview.state.restrictions);
  });

  it('uses the opponent as actor for an activation cost and preserves the original board', () => {
    const base = scene();
    const source = base.state.cards[0];
    const state = { ...base.state, cards:base.state.cards.map(card=>card===source ? {...card,
      owner:'opponent' as const,location:{zone:'hand' as const,player:'opponent' as const}} : card) };
    const effect = definition([clause('pay',{kind:'payLifePoints',amount:500})]);
    const route = withEffects({...base,state},effect);
    const result = drive(route,startMoveDraft({kind:'activation',actor:'opponent'}),q=>{
      if (q.kind === 'source') {
        expect(q.candidates.map(c=>c.id)).toEqual([source.instanceId]);
        return select(source.instanceId);
      }
    });
    expect(result.preview.operations).toEqual([{kind:'payLifePoints',player:'opponent',amount:500}]);
    expect(result.preview.state.players.opponent.lifePoints).toBe(7500);
    expect(route.state.players.opponent.lifePoints).toBe(8000);
  });

  it.each(['negateActivation','negateEffect'] as const)('binds %s to the recorded responded link as opponent', kind => {
    const base = scene();
    const own = definition([]);
    const response:EffectDefinition = definition([clause('negate',{kind,link:'respondedLink'},{phase:'resolution'})],
      { konamiId:90003,effectKey:'respond',timing:{opportunity:'linkResponse',phases:['main1']} });
    const route = withEffects(base,own,response);
    const source = route.state.cards[0];
    const other = route.state.cards[3];
    const link = {id:'link:one' as const,chainId:'chain:test' as const,number:1,committedAt:'node:one' as const,
      actor:'self' as const,source:at(source),effect:reference(own)};
    const respond = { ...link,id:'link:two' as const,number:2,committedAt:'node:two' as const,actor:'opponent' as const,
      source:at(other),effect:reference(response) };
    const session = {...route,state:{...route.state, chain:{id:link.chainId,links:[
      {status:'pending' as const,link}, {status:'pending' as const,link:respond,
        respondsTo:{kind:'link' as const,id:'window:first' as const,chainId:link.chainId,linkId:link.id}}]}}};
    const result = drive(session,resolving());
    expect(result.preview.operations).toEqual([{kind,linkId:link.id}]);
    expect(result.preview.state.chain!.links[0].status).toBe(kind==='negateEffect' ? 'effectNegated':'activationNegated');
    expect(effectResult(result.result).actor).toBe('opponent');
  });
});
