import { expect, it } from 'vitest';
import { applyOperations } from '../../src/core';
import { commitBareProcedure } from '../../src/moves';
import { scene } from '../moves/scene';
import { bareDraft, directBareSummon, extra, extraDown, field, grave, hand, id, main,
  prepare, summon } from './summonAuditScene';

const ordinary = { name: 'target', types: ['normal'], level: 4 } as const;
const xyz = { name: 'target', types: ['xyz'], rank: 4 } as const;
const materials = [
  { name: 'left', location: field('left', main(0)), types: ['normal'], level: 4 },
  { name: 'right', location: field('right', main(1)), types: ['normal'], level: 4 },
] as const;

it('[V83.applySummon.checkSummon.failOperation.3] rejects every mismatched summon source or destination independently', () => {
  const legalNormal = prepare({ ...ordinary, location: hand });
  expect(commitBareProcedure(legalNormal, { kind: 'normal', card: id('target'),
    destination: main(2), materials: [],
  }).ok).toBe(true);

  const legalXyz = prepare({ ...xyz, location: extraDown }, ...materials);
  expect(bareDraft(legalXyz, summon(legalXyz, 'xyz', main(2), ['left', 'right'])).kind).toBe('complete');

  const nonMonsterDestination = { ...summon(legalNormal, 'special', main(2)), to: {
    zone: 'spellTrap', player: 'self', controller: 'self', slot: 2, face: 'up',
    position: 'spellTrap', occurrenceId: 'occurrence:wrong-zone',
  } } as const;
  const normalBefore = structuredClone(legalNormal.state);
  expect(directBareSummon(legalNormal, nonMonsterDestination)).toMatchObject({
    ok: false, status: 'ルール上不可能', diagnostic: { code: 'summon-location-invalid',
      detail: id('target'), path: ['clauses', 0, 'operations', 0] },
  });
  expect(legalNormal.state).toEqual(normalBefore);

  for (const [session, method, to, used] of [
    [prepare({ ...ordinary, location: field('target', main(0)) }), 'special', main(2), []],
    [prepare({ ...xyz, location: field('target', extra(0)) }), 'special', main(2), []],
    [prepare({ ...xyz, location: hand }, ...materials), 'xyz', main(2), ['left', 'right']],
    [prepare({ ...ordinary, location: grave }), 'special', extra(0), []],
    [prepare({ ...ordinary, location: grave }), 'normal', main(2), []],
    [prepare({ ...xyz, location: extraDown }), 'normal', extra(0), []],
  ] as const) {
    const operation = summon(session, method, to, [...used]);
    const before = structuredClone(session.state);
    expect(directBareSummon(session, operation)).toMatchObject({ ok: false, status: 'ルール上不可能',
      diagnostic: { code: 'summon-location-invalid', detail: id('target'),
        path: ['clauses', 0, 'operations', 0] },
    });
    expect(session.state).toEqual(before);
  }
});

it('[V83.applySummon.checkSummon.failOperation.5] refuses empty Extra Deck materials and a one-card Synchro', () => {
  const session = prepare({ name: 'target', location: extraDown, types: ['synchro'], level: 8 },
    { ...materials[0], types: ['normal', 'tuner'] }, materials[1]);
  const valid = summon(session, 'synchro', main(2), ['left', 'right']);
  expect(bareDraft(session, valid).kind).toBe('complete');
  const before = structuredClone(session.state);
  for (const count of [0, 1]) {
    const operation = { ...valid, materials: valid.materials.slice(0, count) };
    expect(directBareSummon(session, operation)).toMatchObject({ ok: false, status: 'ルール上不可能',
      diagnostic: { code: 'summon-materials-missing', path: ['clauses', 0, 'operations', 0, 'materials'] },
    });
    expect(bareDraft(session, operation).kind).toBe('refusal');
    expect(session.state).toEqual(before);
  }
  const xyzSession = prepare({ ...xyz, location: extraDown }, ...materials);
  const xyzSummon = summon(xyzSession, 'xyz', main(2), ['left', 'right']);
  expect(bareDraft(xyzSession, xyzSummon).kind).toBe('complete');
  const xyzBefore = structuredClone(xyzSession.state);
  expect(directBareSummon(xyzSession, { ...xyzSummon, materials: [] }))
    .toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: { code: 'summon-materials-missing' } });
  expect(xyzSession.state).toEqual(xyzBefore);
});

it('[V83.applySummon.checkSummon.failOperation.6] preserves the exhausted allowance in both entry paths', () => {
  const session = prepare({ ...ordinary, location: hand });
  const { state } = session;
  const spent = { ...session, state: { ...state, players: { ...state.players,
    self: { ...state.players.self, normalSummonsRemaining: 0 },
  } } };
  const proposal = { kind: 'normal', card: id('target'), destination: main(0), materials: [] } as const;
  expect(commitBareProcedure(session, proposal).ok).toBe(true);
  const before = structuredClone(spent.state);
  for (const result of [commitBareProcedure(spent, proposal),
    directBareSummon(spent, summon(spent, 'normal', main(0)))]) {
    expect(result).toMatchObject({ ok: false, diagnostic: { code: 'normal-summon-exhausted' } });
  }
  expect(spent.state).toEqual(before);
});

it('[V83.applySummon.checkSummon.failOperation.9] refuses a known Special Summon Monster as a Normal Summon', () => {
  const session = scene([90005, 90001, 90002, 90003, 90004]);
  const [special, ordinary] = session.opening.hand.map(entry => entry.card.instanceId);
  const answer = { kind: 'normal', card: special, destination: main(0), materials: [] } as const;
  const ordinaryMove = commitBareProcedure(session, { ...answer, card: ordinary });
  expect(ordinaryMove.ok).toBe(true);
  if (!ordinaryMove.ok) throw new Error('Expected ordinary Normal Summon');
  const operation = ordinaryMove.value.nodes[0].executable.clauses[0].operations[0];
  if (operation.kind !== 'summon') throw new Error('Expected Normal Summon');
  const before = structuredClone(session.state);
  expect(applyOperations(session.state, [{ ...operation, card: { instanceId: special, location: hand } }], {
    catalog: session.catalog, nodeId: 'node:special-type', phase: 'procedure', actor: 'self',
  })).toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: { code: 'summon-type-invalid' } });
  expect(commitBareProcedure(session, answer)).toMatchObject({
    ok: false, diagnostic: { code: 'summon-type-invalid' },
  });
  expect(session.state).toEqual(before);
});

it('[V83.applySummon.applySummon.failOperation.1] refuses reuse of the same material at the operation boundary', () => {
  const session = prepare({ ...xyz, location: extraDown }, ...materials);
  const { catalog, state } = session;
  const operation = summon(session, 'xyz', main(2), ['left', 'right']);
  expect(bareDraft(session, operation).kind).toBe('complete');
  const before = structuredClone(state);
  expect(applyOperations(state, [{ ...operation, materials: [operation.materials[0], operation.materials[0]] }], {
    catalog, nodeId: 'node:duplicate-material', actor: 'self', phase: 'procedure',
  })).toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: {
    code: 'summon-material-invalid', detail: id('left'), path: ['operations', 0, 'materials', 1],
  } });
  expect(state).toEqual(before);
});
