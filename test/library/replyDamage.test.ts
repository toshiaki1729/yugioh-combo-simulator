import { expect, it } from 'vitest';
import { branchKey } from '../../src/core';
import { readLibrary, recordKey } from '../../src/library';
import { annotateBookBranch, compareBookBranch, openBookBranch, startBookFork } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { catalog } from '../fixtures/routes/zoodiacScenario';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { activateResponse, checkLanding, openFixtureBook, playBook } from '../moves/windowForkScene';
import { roundTrip } from './roundTrip';

function compareWithDamagedReply(opener: string,
  damage: 'activation' | 'history' | 'head' | 'parent' | 'parent and activation' | 'both') {
  const baseline = checkLanding(openFixtureBook(buildZoodiacSuenRoute(), catalog));
  const ash = 12950;
  const first = activateResponse(baseline, 'node:send', ash);
  const resolution = { kind: 'resolution' } as const;
  const landed = checkLanding(playBook(playBook(first, resolution), resolution));
  const reopened = valueOf(openBookBranch(landed.book, baseline.ref.id, catalog,
    baseline.session.getCard));
  const second = activateResponse(reopened, opener, ash);
  const hasChild = damage === 'parent' || damage === 'parent and activation';
  const withChild = hasChild ? valueOf(startBookFork(second.book, second.ref.id, {
    kind: 'window', nodeId: second.session.nodes.at(-1)!.executable.id,
    windowId: second.session.state.window!.id,
  }, catalog, second.session.getCard)).book : second.book;
  const stopped = valueOf(annotateBookBranch(withChild, second.ref.id, { kind: 'stop' }));
  const { book, id, records } = roundTrip(stopped, catalog);
  const expected = valueOf(compareBookBranch(book, landed.ref.id));
  const damaged = { ...records };
  if (damage === 'both') {
    for (const editor of [first, second]) {
      delete damaged[recordKey('node', id, editor.session.nodes.at(-1)!.executable.id)];
    }
  }
  if (damage === 'activation' || damage === 'history' || damage === 'parent and activation') {
    const key = recordKey('node', id, second.session.nodes.at(-1)!.executable.id);
    const node = JSON.parse(records[key]);
    node.value[damage === 'history' ? 'historical' : 'executable'] = null;
    damaged[key] = JSON.stringify(node);
  }
  if (damage === 'head' || hasChild) {
    const key = branchKey({ id: second.ref.id, revision: book.heads[second.ref.id] });
    damaged[recordKey('branch', id, key)] = '{';
  }
  const [route] = readLibrary(damaged).routes;
  const result = valueOf(compareBookBranch(route.book, landed.ref.id));
  return { expected, result, route };
}

it.each(['activation', 'history'] as const)(
  'omits an unmarked reply when only part of its activation is readable (%s)', damage => {
    const { expected, result } = compareWithDamagedReply('node:send', damage);
    expect(expected.replies.map(reply => reply.status)).toEqual(['landed', 'stopped']);
    expect(expected.availability.replies).toBe('derived');
    expect(expected.incomplete).toBeUndefined();
    expect(result.replies.map(reply => reply.status)).toEqual(['landed']);
    expect(result.availability.replies).toBe('partial');
    expect(result.replies).toEqual([expected.replies[0]]);
    expect(expected.differences).toBeDefined();
    expect(result.differences).toEqual(expected.differences);
    expect(result.hand).toEqual(expected.hand);
    expect(result.incomplete?.code).toBe('comparison-incomplete');
  });

it.each(['head', 'parent', 'parent and activation'] as const)(
  'flags an unaccounted reply without showing a stale revision (%s)', damage => {
    const { expected, result } = compareWithDamagedReply('node:send', damage);
    expect(expected.replies.map(reply => reply.status)).toEqual(['landed', 'stopped']);
    expect(result.replies).toEqual([expected.replies[0]]);
    expect(result.availability.replies).toBe('partial');
    expect(result.incomplete?.code).toBe('comparison-incomplete');
  });

it.each(['activation', 'history', 'head'] as const)(
  'marks the route but preserves the other window’s comparison after %s damage', damage => {
    const { expected, result } = compareWithDamagedReply('node:search', damage);
    expect(expected.replies.map(reply => reply.status)).toEqual(['landed']);
    expect(expected.availability.replies).toBe('derived');
    expect(expected.incomplete).toBeUndefined();
    const replies = damage === 'head' ? 'partial' : 'derived';
    expect(result).toEqual({
      ...expected, availability: { ...expected.availability, replies },
      incomplete: {
        code: 'comparison-incomplete',
        reason: '記録の一部を読み取れないため、読み取れた内容だけを表示しています。',
      },
    });
  });

it('distinguishes omitted replies from a confirmed empty list on the same damaged route', () => {
  const { expected, result, route } = compareWithDamagedReply('node:send', 'both');
  expect(expected.replies.map(reply => reply.status)).toEqual(['landed', 'stopped']);
  expect(result.replies).toEqual([]);
  expect(result.availability.replies).toBe('unavailable');
  const baseline = valueOf(compareBookBranch(route.book, expected.baseline!));
  expect(baseline.replies).toEqual([]);
  expect(baseline.availability.replies).toBe('derived');
});
