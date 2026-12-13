import { expect, it } from 'vitest';
import type { NodeId } from '../../src/core';
import { readLibrary, recordKey } from '../../src/library';
import {
  commitBookAction, commitPlayerAction, compareBookBranch, recordBookLanding, startBookFork,
  type ActionStep,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from '../moves/scene';
import { complete, fromSession, notes, pay } from '../moves/selectionScene';
import { roundTrip } from './roundTrip';

const attribute = 'このカードの種類が罠であると仮定しています。';
const manualLabel = '手動処理';

function makePremiseRoute() {
  const session = scene();
  const catalog = { ...session.catalog, evidence: [{
    id: 'basis', kind: 'application' as const, url: 'urn:test:premise',
    context: session.deck.context, derivedFrom: [], premises: [],
    isUnconfirmed: true, sourceRevision: '1',
  }] };
  const start = fromSession({ ...session, catalog });
  const assumeTrap: ActionStep = ({ nextId }) => {
    const instanceId = nextId('instance');
    return {
      summary: 'test', checked: 'test',
      lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: nextId('window') } },
      premises: [
        { kind: 'introduce', cards: [{ instanceId, owner: 'opponent',
          identity: { kind: 'anonymous', attributes: {} },
          location: { zone: 'hand', player: 'opponent' } }],
          assumptions: [], evidenceIds: [] },
        { kind: 'assumeAttributes', instanceId, attributes: { kinds: ['trap'] },
          assumptions: [], evidenceIds: ['basis'] },
      ],
    };
  };
  const first = valueOf(commitBookAction(start, current =>
    commitPlayerAction(current, [assumeTrap])));
  const baseline = valueOf(recordBookLanding(first));
  const automatic = first.session.nodes[0].executable.id;
  const child = valueOf(startBookFork(baseline.book, baseline.ref.id, {
    kind: 'window', nodeId: automatic, windowId: first.session.state.window!.id,
  }, catalog, session.getCard));
  const paid = complete(child, {
    request: { kind: 'manualProcedure', source: session.opening.hand[1].card.instanceId },
    answers: [{ kind: 'manual', status: 'applied', operations: [pay],
      notes: { ...notes, remainingUnknowns: [manualLabel] } }],
  });
  const landed = valueOf(recordBookLanding(paid));
  const saved = roundTrip(landed.book, catalog);
  const manual = paid.session.nodes.at(-1)!.executable.id;
  return { saved, branch: landed.ref.id, automatic, manual };
}

const { saved, branch, automatic, manual } = makePremiseRoute();

function compareWithDamage(nodeId: NodeId, part: 'executable' | 'historical') {
  const key = recordKey('node', saved.id, nodeId);
  const node = JSON.parse(saved.records[key]);
  node.value[part] = null;
  const [route] = readLibrary({ ...saved.records, [key]: JSON.stringify(node) }).routes;
  return valueOf(compareBookBranch(route.book, branch));
}

it('keeps an automatic attribute premise without treating a manual unknown as a premise', () => {
  expect(saved.book.nodes[automatic].executable.processing.mode).toBe('automatic');
  expect(saved.book.nodes[manual].historical.labels).toContain(manualLabel);
  const intact = valueOf(compareBookBranch(saved.book, branch));
  expect(intact.after.landing?.unresolved).toEqual([attribute, manualLabel]);
  expect(intact.assumptions).toEqual({ before: [attribute], after: [attribute] });
  expect(intact.after.availability.assumptions).toBe('derived');
  expect(intact.incomplete).toBeUndefined();
  const result = compareWithDamage(manual, 'executable');
  expect(result.assumptions).toEqual({ before: [attribute], after: [attribute] });
  expect(result.before?.availability.assumptions).toBe('derived');
  expect(result.after.availability.assumptions).toBe('partial');
  expect(result.after.labels).not.toContain(manualLabel);
  expect(result.incomplete?.code).toBe('comparison-incomplete');
});

it.each(['executable', 'historical'] as const)(
  'omits an automatic attribute premise when its %s part is unreadable', part => {
    const result = compareWithDamage(automatic, part);
    expect(result.assumptions).toEqual({ before: [], after: [] });
    expect(result.before?.availability.assumptions).toBe('unavailable');
    expect(result.after.availability.assumptions).toBe('unavailable');
    expect(result.after.labels).toContain(manualLabel);
    expect(result.incomplete?.code).toBe('comparison-incomplete');
  });
