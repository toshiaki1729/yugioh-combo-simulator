import { expect, it } from 'vitest';
import { readLibrary, recordKey } from '../../src/library';
import { compareBookBranch, recordBookLanding, startBookFork, type BookEditor } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { definition, drive, resolving, withEffects } from '../moves/draftScene';
import { scene } from '../moves/scene';
import { complete, fromSession } from '../moves/selectionScene';
import { roundTrip } from './roundTrip';

function resolveFromHand(editor: BookEditor, index: number) {
  const source = editor.session.opening.hand[index].card.instanceId;
  const active = complete(editor, drive(editor.session, {
    request: { kind: 'activation', source }, answers: [],
  }).draft);
  return complete(active, drive(active.session, resolving()).draft);
}

it.each([
  ['use', 'consume', 'executable'],
  ['successfulActivation', 'confirm', 'historical'],
] as const)('keeps the shared count without naming the released effect when %s is damaged',
  (consumeOn, transition, damagedPart) => {
    const limit = { key: 'shared', scope: 'group', groupKey: 'pair', period: 'turn',
      limit: 1, reserveAt: 'activation' } as const;
    const session = withEffects(scene([90001, 90006, 90002, 90003, 90004]),
      definition([], { effectKey: 'unused', usage: [{ ...limit, consumeOn: 'application' }] }),
      definition([], { konamiId: 90006, effectKey: 'used', printedLabel: '②',
        usage: [{ ...limit, consumeOn }] }));
    const baseline = valueOf(recordBookLanding(resolveFromHand(fromSession(session), 0)));
    const fork = valueOf(startBookFork(baseline.book, baseline.ref.id, {
      kind: 'window', nodeId: baseline.session.nodes.at(-1)!.executable.id,
      windowId: baseline.session.state.window!.id,
    }, session.catalog, session.getCard));
    const landed = valueOf(recordBookLanding(resolveFromHand(fork, 1)));
    const steps = landed.session.nodes.flatMap(({ executable }) =>
      executable.usageTransitions.map(entry => ({ id: executable.id, ...entry })));
    expect(steps.map(step => [step.effect.effectKey, step.transition])).toEqual([
      ['unused', 'reserve'], ['unused', 'release'], ['used', 'reserve'], ['used', transition],
    ]);
    const { book, id, records } = roundTrip(landed.book, session.catalog);
    const key = recordKey('node', id, steps[3].id);
    const node = JSON.parse(records[key]);
    node.value[damagedPart] = null;
    const [route] = readLibrary({ ...records, [key]: JSON.stringify(node) }).routes;
    const damaged = valueOf(compareBookBranch(route.book, landed.ref));
    expect(damaged.incomplete?.code).toBe('comparison-incomplete');
    for (const usages of [damaged.after.usages, damaged.differences?.usages.added]) {
      expect(usages).toMatchObject([{ subject: { scope: 'group', groupKey: 'pair' }, consumed: 1,
        effectAvailability: 'unavailable' }]);
      expect(usages![0].effect).toBeUndefined();
    }
    const control = valueOf(compareBookBranch(book, landed.ref));
    expect(control.incomplete).toBeUndefined();
    expect(control.before?.usages).toEqual([]);
    for (const usages of [control.after.usages, control.differences?.usages.added]) {
      expect(usages).toMatchObject([{ consumed: 1, effectAvailability: 'derived',
        effect: { konamiId: 90006, effectKey: 'used', printedLabel: '②' } }]);
    }
    // 途中の手順が読めないと、その後の消費が同じターンかどうかは確かめられない。
    const earlier = recordKey('node', id, steps[0].id);
    const reservation = JSON.parse(records[earlier]);
    reservation.value.historical = null;
    const [gap] = readLibrary({ ...records, [earlier]: JSON.stringify(reservation) }).routes;
    const uncertain = valueOf(compareBookBranch(gap.book, landed.ref));
    expect(uncertain.after.usages).toMatchObject([{ consumed: 1, effectAvailability: 'unavailable' }]);
    expect(uncertain.after.usages![0].effect).toBeUndefined();
  });
