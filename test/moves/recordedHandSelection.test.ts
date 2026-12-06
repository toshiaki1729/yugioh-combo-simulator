import { expect, it } from 'vitest';
import { applyNode, correctSharedStep, decodeExecutableNode, forkBranch, readArchive, rejudgeBranch, replayBranch,
  type InstanceId, type RecordedOperation } from '../../src/core';
import { commitBookDraft, commitMoveDraft, getBookArchive, getBookRevision, listBookChoices, openBookBranch,
  prepareActionEdit, publishActionEdit, startActionEdit, startBookFork, startChoiceForkDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { activating, clause, deck, definition, drive, question, resolving, select, selectorChoice, withEffects } from './draftScene';
import { db, scene } from './scene';
import { commitManualChoice, complete, draw, drawId, fromSession, grave, hand, main, makeLinkPinnedResolution,
  manual, pay, send } from './selectionScene';

function correctAction(editor: ReturnType<typeof fromSession>, index: number,
  operation: Parameters<typeof manual>[1][number], kind: 'replace' | 'insertBefore' = 'replace') {
  const edit = valueOf(startActionEdit(editor, index, kind));
  const change = commitMoveDraft(edit.session, manual(edit.session, [operation]));
  if (change.kind !== 'complete') throw new Error(change.kind);
  const updated = valueOf(publishActionEdit(editor.book,
    valueOf(prepareActionEdit(edit, change.session))));
  return valueOf(openBookBranch(JSON.parse(JSON.stringify(updated)), editor.ref.id,
    editor.session.catalog, db.getCard));
}

function returnFromHand(instanceId: InstanceId) {
  return { kind: 'move', reason: 'return', cause: 'effect',
    card: { instanceId, location: hand }, to: main } as const;
}

it('holds a later draw result after inserting a named draw before its issue', () => {
  const session = scene(undefined, [90006, 90008]);
  const [first, second] = session.opening.remaining.main.map(card => card.instanceId);
  const drawn = complete(fromSession(session), manual(session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: [second] }],
  }]));
  const sent = complete(drawn, manual(drawn.session, [{ kind: 'move', reason: 'send',
    cause: 'effect', card: { instanceId: drawId, location: hand }, to: grave,
  }]));
  const reopened = correctAction(sent, 0, draw(session, first), 'insertBefore');
  expect(reopened.repair).toMatchObject({ firstActionIndex: 2, label: '確かめ直しが必要' });
  expect(reopened.session.state.cards.find(card => card.instanceId === drawId)?.location).toEqual(hand);
  const revision = valueOf(getBookRevision(reopened.book, reopened.ref));
  expect(revision.edit?.steps.find(step => step.status === 'failed')).toMatchObject({
    diagnostic: { code: 'draw-correction-recheck',
      reason: expect.stringContaining('1 手目（1 回目のドロー）') },
  });
});

it('keeps the unchanged draw result when a draw is appended to the same action', () => {
  const session = scene(undefined, [90006, 90008]);
  const [first, second] = session.opening.remaining.main.map(card => card.instanceId);
  const firstDraw = { kind: 'draw', player: 'self', results: [
    { kind: 'unknown', resultId: drawId, candidates: [first] },
  ] } as const;
  const drawn = complete(fromSession(session), manual(session, [firstDraw]));
  const sent = complete(drawn, manual(drawn.session, [{ kind: 'move', reason: 'send',
    cause: 'effect', card: { instanceId: drawId, location: hand }, to: grave,
  }]));
  const edit = valueOf(startActionEdit(sent, 0, 'replace'));
  const changed = commitMoveDraft(edit.session, manual(edit.session, [firstDraw, draw(session, second)]));
  if (changed.kind !== 'complete') throw new Error(changed.kind);
  const updated = valueOf(publishActionEdit(sent.book,
    valueOf(prepareActionEdit(edit, changed.session))));
  const reopened = valueOf(openBookBranch(updated, sent.ref.id, session.catalog, db.getCard));
  expect(reopened.repair).toBeUndefined();
  expect(reopened.session.state.cards.filter(card => card.location.zone === 'graveyard'))
    .toMatchObject([{ identity: { kind: 'known', konamiId: 90006 } }]);
  expect(reopened.session.state.cards.find(card => card.instanceId === second)?.location).toEqual(hand);
});

it('names the corrected draw when an earlier alias fails the point-of-use comparison', () => {
  const session = scene(undefined, [90006, 90008, 90005]);
  const originals = session.opening.remaining.main.map(card => card.instanceId);
  const drawn = complete(fromSession(session), manual(session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: originals }],
  }]));
  const deck = drawn.session.state.cards.filter(card => card.location.zone === 'deck');
  const redrawn = complete(drawn, manual(drawn.session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: 'instance:later',
      candidates: deck.map(card => card.instanceId) }],
  }]));
  const sent = complete(redrawn, manual(redrawn.session, [{ kind: 'move', reason: 'send',
    cause: 'effect', card: { instanceId: drawId, location: hand }, to: grave,
  }]));
  const reopened = correctAction(sent, 1, draw(session, originals[2]));
  const revision = valueOf(getBookRevision(reopened.book, reopened.ref));
  expect(revision.edit?.steps.find(step => step.status === 'failed')).toMatchObject({
    diagnostic: { code: 'draw-correction-recheck',
      reason: expect.stringContaining('2 手目（2 回目のドロー）') },
  });
});

it('marks the send of a reused returned slot after naming an earlier draw', () => {
  const session = scene(undefined, [90006, 90008]);
  const [first, second] = session.opening.remaining.main.map(card => card.instanceId);
  const drawn = complete(fromSession(session), manual(session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: [second] }],
  }]));
  const returned = complete(drawn, manual(drawn.session, [returnFromHand(drawId)]));
  const reused = returned.session.state.cards.find(card => card.recordedSlotOrigin?.returned)!;
  const redraw = 'instance:second-draw';
  const redrawn = complete(returned, manual(returned.session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: redraw, candidates: [first, reused.instanceId] }],
  }]));
  const again = complete(redrawn, manual(redrawn.session, [returnFromHand(redraw)]));
  const other = again.session.state.cards.find(card => card.location.zone === 'deck'
    && card.instanceId !== reused.instanceId)!;
  const sent = complete(again, manual(again.session, [send(reused.instanceId)]));
  const old = complete(sent, manual(sent.session, [{ kind: 'reveal', toPlayer: 'opponent',
    card: { instanceId: other.instanceId, location: main }, observedInstanceId: second,
  }]));
  expect(old.session.state.cards.filter(card => card.location.zone === 'graveyard'))
    .toMatchObject([{ identity: { konamiId: 90006 } }]);
  const reopened = correctAction(old, 0, draw(session, second));
  expect(reopened.repair?.label).toBe('確かめ直しが必要');
  expect(reopened.session.state.cards.some(card => card.location.zone === 'graveyard')).toBe(false);
  const revision = valueOf(getBookRevision(reopened.book, reopened.ref));
  const move = revision.actions[4].at(-1);
  expect(revision.edit?.steps.find(step => step.nodeId === move)).toMatchObject({
    status: 'failed', diagnostic: { code: 'draw-correction-recheck',
      reason: expect.stringContaining('1 手目（1 回目のドロー）') },
  });
});

it('marks a specified order that refers to derived deck slots after naming a draw', () => {
  const session = scene(undefined, [90006, 90008]);
  const [first] = session.opening.remaining.main.map(card => card.instanceId);
  const drawn = complete(fromSession(session), manual(session, [draw(session)]));
  const returned = complete(drawn, manual(drawn.session, [returnFromHand(drawId)]));
  const slots = returned.session.state.cards.filter(card => card.location.zone === 'deck')
    .map(card => card.instanceId);
  const ordered = complete(returned, manual(returned.session, [{ kind: 'shuffle', player: 'self',
    outcome: 'specified', order: { knownTop: [slots[0]], unordered: [], knownBottom: [slots[1]] },
  }]));
  const reopened = correctAction(ordered, 0, draw(session, first));
  const revision = valueOf(getBookRevision(reopened.book, reopened.ref));
  expect(revision.edit?.steps.find(step => step.nodeId === revision.actions[2].at(-1)))
    .toMatchObject({ status: 'failed', diagnostic: { code: 'draw-correction-recheck',
      reason: expect.stringContaining('1 手目（1 回目のドロー）') } });
});

it('marks a later slot even when its ID was used before the corrected draw', () => {
  const session = scene(undefined, [90006, 90008]);
  const [first, second] = session.opening.remaining.main.map(card => card.instanceId);
  const drawn = complete(fromSession(session), manual(session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: [first] }],
  }]));
  const returned = complete(drawn, manual(drawn.session, [returnFromHand(drawId)]));
  const slot = returned.session.state.cards.find(card => card.recordedSlotOrigin?.returned)!;
  const next = complete(returned, manual(returned.session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: 'instance:second-draw', candidates: [second] }],
  }]));
  const named = complete(next, manual(next.session, [{ kind: 'reveal', toPlayer: 'self',
    card: { instanceId: first, location: main },
  }]));
  expect(named.session.state.cards.some(card => card.instanceId === slot.instanceId)).toBe(false);
  const redraw = 'instance:redraw';
  const redrawn = complete(named, manual(named.session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: redraw, candidates: [first] }],
  }]));
  const again = complete(redrawn, manual(redrawn.session, [returnFromHand(redraw)]));
  expect(again.session.state.cards.find(card => card.instanceId === slot.instanceId))
    .toMatchObject({ recordedSlotOrigin: { resultId: redraw, returned: true } });
  const sent = complete(again, manual(again.session, [send(slot.instanceId)]));
  const reopened = correctAction(sent, 2, draw(session, second));
  const revision = valueOf(getBookRevision(reopened.book, reopened.ref));
  expect(revision.edit?.steps.find(step => step.nodeId === revision.actions[6].at(-1)))
    .toMatchObject({ status: 'failed', diagnostic: { code: 'draw-correction-recheck',
      reason: expect.stringContaining('3 手目（2 回目のドロー）') } });
});

it('keeps an original and an alias issued before the corrected draw in the same move', () => {
  const session = scene(undefined, [90006, 90008, 90005]);
  const [first, second, third] = session.opening.remaining.main.map(card => card.instanceId);
  const firstDraw = { kind: 'draw', player: 'self', results: [
    { kind: 'unknown', resultId: drawId, candidates: [first] },
  ] } as const;
  const secondDraw = { kind: 'draw', player: 'self', results: [
    { kind: 'unknown', resultId: 'instance:second-draw', candidates: [second, third] },
  ] } as const;
  const drawn = complete(fromSession(session), manual(session, [firstDraw, secondDraw]));
  const original = session.opening.hand[0].card.instanceId;
  const sent = complete(drawn, manual(drawn.session, ([drawId, original] as const).map(instanceId => ({
    kind: 'move', cause: 'effect', reason: 'send', card: { instanceId, location: hand }, to: grave,
  }))));
  const edit = valueOf(startActionEdit(sent, 0, 'replace'));
  const changed = commitMoveDraft(edit.session, manual(edit.session, [firstDraw, draw(session, second)]));
  if (changed.kind !== 'complete') throw new Error(changed.kind);
  const updated = valueOf(publishActionEdit(sent.book,
    valueOf(prepareActionEdit(edit, changed.session))));
  const reopened = valueOf(openBookBranch(updated, sent.ref.id, session.catalog, db.getCard));
  expect(reopened.repair).toBeUndefined();
  const graveyard = reopened.session.state.cards.filter(card => card.location.zone === 'graveyard');
  expect(graveyard).toHaveLength(2);
  expect(graveyard).toEqual(expect.arrayContaining([
    expect.objectContaining({ instanceId: original }),
    expect.objectContaining({ identity: { kind: 'known', konamiId: 90006 } }),
  ]));
});

it('keeps the draw correction hold when an archived move would otherwise replay', () => {
  const session = scene(undefined, [90006, 90008]);
  const [first, second] = session.opening.remaining.main.map(card => card.instanceId);
  const paid = complete(fromSession(session), manual(session, [pay]));
  const drawn = complete(paid, manual(paid.session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: [first] }],
  }]));
  const later = 'instance:later-draw';
  const redrawn = complete(drawn, manual(drawn.session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: later, candidates: [second] }],
  }]));
  const sent = complete(redrawn, manual(redrawn.session, [{ kind: 'move', cause: 'effect',
    reason: 'send', card: { instanceId: later, location: hand }, to: grave,
  }]));
  const held = correctAction(sent, 1, draw(session, first));
  expect(held.repair).toMatchObject({ firstActionIndex: 3, label: '確かめ直しが必要' });
  const reopened = correctAction(held, 0, { ...pay, amount: 600 });
  expect(reopened.repair).toMatchObject({ firstActionIndex: 3, label: '確かめ直しが必要' });
  const revision = valueOf(getBookRevision(reopened.book, reopened.ref));
  const [pass, move] = revision.actions[3].map(id => reopened.book.nodes[id].executable);
  const before = valueOf(applyNode(reopened.session.state, pass, session.catalog, 'replay'));
  expect(applyNode(before, move, session.catalog, 'replay').ok).toBe(true);
  const archive = valueOf(readArchive(valueOf(getBookArchive(reopened.book))));
  const reason = { nodeId: move.id, code: 'draw-correction-recheck',
    reason: expect.stringContaining('2 手目（1 回目のドロー）') };
  expect(replayBranch(archive, reopened.ref, session.catalog)).toMatchObject({
    ok: false, diagnostic: reason,
  });
  expect(valueOf(rejudgeBranch(archive, reopened.ref, session.catalog)).blockedAt)
    .toMatchObject(reason);
  const inserted = correctAction(reopened, 0, pay, 'insertBefore');
  expect(inserted.repair).toMatchObject({ firstActionIndex: 4, label: '確かめ直しが必要' });
  const shifted = valueOf(getBookRevision(inserted.book, inserted.ref));
  const anchor = shifted.actions[2].at(-1);
  const shiftedArchive = valueOf(readArchive(valueOf(getBookArchive(inserted.book))));
  expect(replayBranch(shiftedArchive, inserted.ref, session.catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'draw-correction-recheck', drawCorrection: { nodeId: anchor },
      reason: expect.stringContaining('3 手目（1 回目のドロー）') },
  });
  const repaired = correctAction(reopened, 3, { kind: 'move', cause: 'effect', reason: 'send',
    card: { instanceId: later, location: hand }, to: grave });
  expect(repaired.repair).toBeUndefined();
  expect(repaired.session.state.cards.find(card => card.instanceId === later)?.location).toEqual(grave);
});

it.each(['archive draw', 'payment before a saved hold'] as const)(
  'keeps a draw-dependent send held through correctSharedStep (%s)', correction => {
    const session = scene(undefined, [90006, 90008]);
    const [first, second] = session.opening.remaining.main.map(card => card.instanceId);
    const paid = complete(fromSession(session), manual(session, [pay]));
    const drawn = complete(paid, manual(paid.session, [{ kind: 'draw', player: 'self',
      results: [{ kind: 'unknown', resultId: drawId, candidates: [first] }],
    }]));
    const later = 'instance:later-draw';
    const redrawn = complete(drawn, manual(drawn.session, [{ kind: 'draw', player: 'self',
      results: [{ kind: 'unknown', resultId: later, candidates: [second] }],
    }]));
    const sent = complete(redrawn, manual(redrawn.session, [{ kind: 'move', cause: 'effect',
      reason: 'send', card: { instanceId: later, location: hand }, to: grave,
    }]));
    const isPayment = correction === 'payment before a saved hold';
    const editor = isPayment ? correctAction(sent, 1, draw(session, first)) : sent;
    const archive = valueOf(getBookArchive(editor.book));
    const revision = valueOf(getBookRevision(editor.book, editor.ref));
    const original = editor.book.nodes[revision.actions[isPayment ? 0 : 1].at(-1)!].executable;
    const node = { ...original, clauses: original.clauses.map(row => ({ ...row,
      operations: [isPayment ? { ...pay, amount: 600 } : draw(session, first)],
    })) };
    const result = valueOf(correctSharedStep(archive, { kind: 'replace', node },
      'archive-correction', session.catalog));
    const failure = { code: 'draw-correction-recheck',
      reason: expect.stringContaining('1 回目のドロー') };
    expect(result.steps.at(-1)).toMatchObject({ status: 'failed', diagnostic: failure });
    expect(result.branches[0].replay).toMatchObject({ ok: false, diagnostic: failure });
    const read = valueOf(readArchive(result.archive));
    expect(replayBranch(read, result.branches[0].branch, session.catalog))
      .toMatchObject({ ok: false, diagnostic: failure });
  });

it.each(['single candidate', 'two candidates', 'removed return'] as const)(
  'rechecks a returned-slot move after correction (%s)', change => {
    const session = scene(undefined, [90006, 90008]);
    const [first, second] = session.opening.remaining.main.map(card => card.instanceId);
    const candidates = change === 'single candidate' ? [first] : [first, second];
    const drawn = complete(fromSession(session), manual(session, [{
      kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: drawId, candidates }],
    }]));
    const returned = complete(drawn, manual(drawn.session, [{
      kind: 'move', reason: 'return', cause: 'effect', card: { instanceId: drawId, location: hand },
      to: main,
    }]));
    const slot = returned.session.state.cards.find(card => card.recordedSlotOrigin?.returned)!;
    const sent = complete(returned, manual(returned.session, [send(slot.instanceId)]));
    if (change === 'removed return') {
      const reopened = correctAction(sent, 1, pay);
      expect(reopened.repair).toMatchObject({ firstActionIndex: 2, label: '確かめ直しが必要' });
      expect(reopened.session.state.cards.filter(card => card.location.zone === 'graveyard'))
        .toEqual([]);
      const revision = valueOf(getBookRevision(reopened.book, reopened.ref));
      expect(revision.edit?.steps.find(step => step.status === 'failed')).toMatchObject({
        diagnostic: { code: 'unnamed-cards', unnamedCardIds: [drawId],
          reason: expect.stringContaining('1 回目のドロー') },
      });
      return;
    }
    const reopened = correctAction(sent, 0, {
      kind: 'draw', player: 'self', results: [{ kind: 'specified', instanceId: first }],
    });
    expect(reopened.repair).toMatchObject({ firstActionIndex: 1, label: '確かめ直しが必要' });
    expect(reopened.session.state.cards.some(card => card.location.zone === 'graveyard')).toBe(false);
    expect(reopened.session.state.cards.find(card => card.instanceId === second)?.location)
      .toEqual(main);
    const revision = valueOf(getBookRevision(reopened.book, reopened.ref));
    for (const index of [1, 2]) {
      const nodeId = revision.actions[index].at(-1);
      expect(revision.edit?.steps.find(step => step.nodeId === nodeId)).toMatchObject({
        status: 'failed', diagnostic: { code: 'draw-correction-recheck',
          reason: expect.stringContaining('1 手目（1 回目のドロー）') },
      });
    }
  });

it.each(['LP payment', 'other slot reveal'] as const)(
  'checks the returned unnamed slot after correcting the %s', correction => {
    const session = scene(undefined, [90006, 90008]);
    const [first] = session.opening.remaining.main.map(card => card.instanceId);
    const payment = { kind: 'payLifePoints', player: 'self', amount: 500 } as const;
    const paid = complete(fromSession(session), manual(session, [payment]));
    const drawn = complete(paid, manual(paid.session, [draw(session)]));
    const index = drawn.session.state.cards.findIndex(card => card.instanceId === drawId);
    const returned = complete(drawn, manual(drawn.session, [{
      kind: 'move', reason: 'return', cause: 'effect', card: { instanceId: drawId, location: hand },
      to: main,
    }]));
    const slot = returned.session.state.cards[index];
    const other = returned.session.state.cards.find(card => card.location.zone === 'deck'
      && card.instanceId !== slot.instanceId)!;
    const later = complete(returned, manual(returned.session, [pay]));
    const sent = complete(later, manual(later.session, [send(slot.instanceId)]));
    const reopened = correction === 'LP payment'
      ? correctAction(sent, 0, { ...payment, amount: 600 })
      : correctAction(sent, 3, { kind: 'reveal', toPlayer: 'self',
        card: { instanceId: other.instanceId, location: main }, observedInstanceId: first });
    const graveyard = reopened.session.state.cards.filter(card => card.location.zone === 'graveyard');
    expect(reopened.session.state.retiredDeckResults).toEqual([drawId]);
    expect(reopened.session.state.cards.some(card => card.instanceId === drawId)).toBe(false);
    if (correction === 'LP payment') {
      expect(reopened.repair).toBeUndefined();
      expect(graveyard).toMatchObject([{ instanceId: slot.instanceId, identity: slot.identity }]);
    } else {
      expect(reopened.repair).toMatchObject({ firstActionIndex: 4, label: '確かめ直しが必要' });
      expect(graveyard).toEqual([]);
      const revision = valueOf(getBookRevision(reopened.book, reopened.ref));
      expect(revision.edit?.steps.find(step => step.status === 'failed')).toMatchObject({
        diagnostic: { code: 'unnamed-cards', unnamedCardIds: [drawId],
          reason: expect.stringContaining('1 回目のドロー') },
      });
    }
  });

it.each(['LP payment', 'equivalent draw'] as const)(
  'keeps the unnamed remaining slot after correcting the %s', correction => {
    const session = scene(undefined, [90006, 90008]);
    const pay = { kind: 'payLifePoints', player: 'self', amount: 500 } as const;
    const paid = complete(fromSession(session), manual(session, [pay]));
    const drawn = complete(paid, manual(paid.session, [draw(session)]));
    const slot = drawn.session.state.cards.find(card => card.location.zone === 'deck')!;
    expect(slot.identity.kind).toBe('unresolved');
    const sent = complete(drawn, manual(drawn.session, [send(slot.instanceId)]));
    const opened = correction === 'LP payment' ? correctAction(sent, 0, { ...pay, amount: 600 })
      : correctAction(sent, 1, draw(session));
    expect(opened.repair).toBeUndefined();
    expect(opened.session.state.cards.find(card => card.instanceId === slot.instanceId))
      .toMatchObject({ identity: slot.identity, location: grave });
  });

it('uses the last successful in-node reference when the original deck order is restored', () => {
  const session = scene(undefined, [90006, 90008, 90005]);
  const [first, second, third] = session.opening.remaining.main.map(card => card.instanceId);
  const order = (bottom: InstanceId, ...unordered: InstanceId[]) => ({
    kind: 'shuffle', player: 'self', outcome: 'specified',
    order: { knownTop: [], knownBottom: [bottom], unordered },
  } as const);
  const established = order(second, first, third);
  const ordered = complete(fromSession(session), manual(session, [established]));
  const draws = [draw(session), { kind: 'reveal', toPlayer: 'opponent',
    card: { instanceId: drawId, location: hand }, observedInstanceId: third }] as const;
  const preview = complete(ordered, manual(ordered.session, draws));
  const slot = preview.session.state.cards.find(card => card.location.zone === 'deck'
    && card.identity.kind === 'known' && card.identity.konamiId === 90006)!;
  const sent = complete(ordered, manual(ordered.session, [...draws, send(slot.instanceId)]));
  const blocked = correctAction(sent, 0, order(third, first, second));
  expect(blocked.repair).toMatchObject({ firstActionIndex: 1, label: '確かめ直しが必要' });
  expect(blocked.session.state.cards.filter(card => card.location.zone === 'graveyard')).toEqual([]);
  const stillDifferent = correctAction(blocked, 0, order(first, second, third));
  expect(stillDifferent.repair).toMatchObject({ firstActionIndex: 1 });
  expect(stillDifferent.session.state.cards.filter(card => card.location.zone === 'graveyard'))
    .toEqual([]);
  const restored = correctAction(stillDifferent, 0, established);
  expect(restored.repair).toBeUndefined();
  expect(restored.session.state.cards.filter(card => card.location.zone === 'graveyard'))
    .toMatchObject([{ identity: { konamiId: 90006 } }]);
  const archive = valueOf(readArchive(valueOf(getBookArchive(restored.book))));
  expect(valueOf(replayBranch(archive, sent.ref, session.catalog)).state).toEqual(sent.session.state);
});

it('settles a reserved use after its unnamed source retires during the activation cost', () => {
  const effect = definition([
    clause('return-source', { kind: 'move', to: 'deck', reason: 'return', cause: 'cost',
      selector: { zones: ['hand'], side: 'actor', relation: 'effectSource' } }),
    clause('payment', { kind: 'payLifePoints', payer: 'actor', amount: 100 },
      { phase: 'resolution' }),
  ], { konamiId: 90006, timing: { opportunity: 'response', phases: ['main1'] }, usage: [{
    key: 'once', scope: 'instance', period: 'turn', reserveAt: 'activation',
    consumeOn: 'application', limit: 1,
  }] });
  const session = withEffects(scene(undefined, [90006, 90008]), effect);
  const paid = complete(fromSession(session), manual(session, [pay]));
  const drawn = complete(paid, manual(paid.session, [{
    kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: drawId,
      candidates: [session.opening.remaining.main[0].instanceId] }],
  }]));
  const active = complete(drawn, drive(drawn.session, {
    request: { kind: 'activation', source: drawId }, answers: [],
  }).draft);
  expect(active.session.state.retiredDeckResults).toEqual([drawId]);
  expect(active.session.state.usages).toMatchObject([{
    consumed: 0, reservations: [expect.objectContaining({ linkId: expect.any(String) })],
    subject: { instanceId: drawId },
  }]);
  const resolved = complete(active, drive(active.session, resolving()).draft);
  const resolutionNodes = resolved.session.nodes.slice(active.session.nodes.length);
  const index = resolutionNodes.findIndex(row => row.executable.lifecycle.kind === 'resolve');
  const beforeResolution = resolutionNodes.slice(0, index).reduce((board, row) =>
    valueOf(applyNode(board, row.executable, session.catalog, 'replay')), active.session.state);
  const recorded = resolutionNodes[index].executable;
  const [usage] = recorded.usageTransitions;
  const second = session.opening.remaining.main[1].instanceId;
  const snapshot = structuredClone(beforeResolution);
  expect(applyNode(beforeResolution, { ...recorded, usageTransitions: [{ ...usage,
    subject: { ...usage.subject, scope: 'instance', instanceId: second },
  }] }, session.catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'usage-transition-invalid' },
  });
  expect(beforeResolution).toEqual(snapshot);
  const reopened = correctAction(resolved, 0, { ...pay, amount: 150 });
  expect(reopened.repair).toBeUndefined();
  expect(reopened.session.state.players.self.lifePoints).toBe(7750);
  expect(reopened.session.state.usages).toMatchObject([{
    consumed: 1, reservations: [], subject: { instanceId: drawId },
  }]);
});

it.each(['name', 'remove', 'replace'] as const)('rechecks use of an unnamed draw after a correction to %s it', correction => {
  const start = scene(undefined, [90006, 90008]);
  const [original, other] = start.opening.remaining.main;
  const drawn = complete(fromSession(start), manual(start, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: [original.instanceId] }],
  }]));
  const used = complete(drawn, manual(drawn.session, [{ kind: 'move', reason: 'send', cause: 'effect',
    card: { instanceId: drawId, location: hand }, to: grave }]));
  const edit = valueOf(startActionEdit(used, 0, 'replace'));
  const specified = correction === 'name' ? original : other;
  const replacement = correction === 'remove' ? pay : draw(start, specified.instanceId);
  const change = commitMoveDraft(edit.session, manual(edit.session, [replacement]));
  if (change.kind !== 'complete') throw new Error(change.kind);
  const updated = valueOf(publishActionEdit(used.book, valueOf(prepareActionEdit(edit, change.session))));
  const opened = valueOf(openBookBranch(updated, used.ref.id, start.catalog, db.getCard));
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(updated))))));
  expect(valueOf(replayBranch(archive, used.ref, start.catalog)).state).toEqual(used.session.state);
  expect(opened.repair).toMatchObject({ firstActionIndex: 1, label: '確かめ直しが必要' });
  expect(opened.session.state.cards.find(card => card.instanceId === original.instanceId)?.location)
    .toEqual(correction === 'name' ? hand : main);
  expect(opened.session.state.cards.find(card => card.instanceId === other.instanceId)?.location)
    .toEqual(correction === 'replace' ? hand : main);
  expect(opened.session.state.cards.some(card => card.location.zone === 'graveyard')).toBe(false);
  const revision = valueOf(getBookRevision(updated, opened.ref));
  expect(revision.edit?.steps.find(step => step.status === 'failed')).toMatchObject({
    diagnostic: { code: 'draw-correction-recheck', reason: expect.stringContaining('1 手目（1 回目のドロー）') },
  });
});

it.each([false, true])('rechecks the original behind a reused deck slot (same card: %s)', same => {
  const start = scene(undefined, [90006, 90008, 90005]);
  const [first, second, observed] = start.opening.remaining.main.map(card => card.instanceId);
  const drawAndReveal = (candidate: InstanceId) => [{
    kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: [candidate, observed] }],
  }, {
    kind: 'reveal', card: { instanceId: drawId, location: hand }, toPlayer: 'opponent',
    observedInstanceId: observed,
  }] as const;
  const drawn = complete(fromSession(start), manual(start, drawAndReveal(first)));
  const slot = drawn.session.state.cards.find(card => card.location.zone === 'deck'
    && card.identity.kind === 'known' && card.identity.konamiId === 90006)!;
  expect(slot.instanceId).not.toBe(first);
  const used = complete(drawn, manual(drawn.session, [{ kind: 'move', reason: 'send',
    cause: 'effect', card: { instanceId: slot.instanceId, location: main }, to: grave }]));
  const edit = valueOf(startActionEdit(used, 0, 'replace'));
  const change = commitMoveDraft(edit.session, manual(edit.session, drawAndReveal(same ? first : second)));
  if (change.kind !== 'complete') throw new Error(change.kind);
  expect(change.session.state.cards.find(card => card.instanceId === slot.instanceId)?.identity)
    .toEqual({ kind: 'known', konamiId: same ? 90006 : 90008 });
  const revised = valueOf(publishActionEdit(used.book, valueOf(prepareActionEdit(edit, change.session))));
  const book = JSON.parse(JSON.stringify(revised)) as typeof revised;
  const opened = valueOf(openBookBranch(book, used.ref.id, start.catalog, db.getCard));
  const graveyard = opened.session.state.cards.filter(card => card.location.zone === 'graveyard');
  if (same) {
    expect(opened.repair).toBeUndefined();
    expect(graveyard).toMatchObject([{ identity: { kind: 'known', konamiId: 90006 } }]);
  } else {
    expect(opened.repair).toMatchObject({ firstActionIndex: 1, label: '確かめ直しが必要' });
    expect(graveyard).toEqual([]);
  }
  const archive = valueOf(readArchive(valueOf(getBookArchive(book))));
  expect(valueOf(replayBranch(archive, used.ref, start.catalog)).state).toEqual(used.session.state);
});

it.each(['deck order', 'LP payment'] as const)(
  'compares the slot after the reveal in the same node when correcting the %s', correction => {
    const changesOrder = correction === 'deck order';
    const session = scene(undefined, changesOrder ? [90006, 90008, 90005] : [90006, 90008]);
    const [first, second, last] = session.opening.remaining.main.map(card => card.instanceId);
    const firstAction = (replacement: boolean):
      Extract<RecordedOperation, { kind: 'shuffle' | 'payLifePoints' }> => changesOrder ? {
      kind: 'shuffle', player: 'self', outcome: 'specified',
      order: { knownTop: [], knownBottom: [replacement ? first : second],
        unordered: [replacement ? second : first, last] },
    } : { kind: 'payLifePoints', player: 'self', amount: replacement ? 600 : 500 };
    const initial = complete(fromSession(session), manual(session, [firstAction(false)]));
    const draw: RecordedOperation = { kind: 'draw', player: 'self', results: [{
      kind: 'unknown', resultId: drawId, candidates: changesOrder ? [first, second, last]
        : [first, second],
    }] };
    const prefix = changesOrder ? initial : complete(initial, manual(initial.session, [draw]));
    const reveal: RecordedOperation = { kind: 'reveal', toPlayer: 'opponent',
      card: { instanceId: drawId, location: hand }, observedInstanceId: changesOrder ? last : second };
    const operations = changesOrder ? [draw, reveal] : [reveal];
    const preview = complete(prefix, manual(prefix.session, operations));
    const slot = preview.session.state.cards.find(card => card.location.zone === 'deck'
      && card.identity.kind === 'known' && card.identity.konamiId === 90006)!;
    expect(slot.instanceId).not.toBe(first);
    const use: RecordedOperation = { kind: 'move', reason: 'send', cause: 'effect',
      card: { instanceId: slot.instanceId, location: main }, to: grave };
    const used = complete(prefix, manual(prefix.session, [...operations, use]));
    expect(used.session.state.cards.filter(card => card.location.zone === 'graveyard'))
      .toMatchObject([{ identity: { konamiId: 90006 } }]);
    const edit = valueOf(startActionEdit(used, 0, 'replace'));
    const replaced = commitMoveDraft(edit.session, manual(edit.session, [firstAction(true)]));
    if (replaced.kind !== 'complete') throw new Error(replaced.kind);
    const plan = valueOf(prepareActionEdit(edit, replaced.session));
    const book = valueOf(publishActionEdit(used.book, plan));
    const opened = valueOf(openBookBranch(JSON.parse(JSON.stringify(book)), used.ref.id,
      session.catalog, db.getCard));
    const graveyard = opened.session.state.cards.filter(card => card.location.zone === 'graveyard');
    if (changesOrder) {
      expect(opened.repair).toMatchObject({ firstActionIndex: 1, label: '確かめ直しが必要' });
      expect(graveyard).toEqual([]);
      const revision = valueOf(getBookRevision(book, opened.ref));
      expect(revision.edit?.steps.find(step => step.status === 'failed')).toMatchObject({
        diagnostic: { code: 'unnamed-cards', path: ['clauses', 0, 'operations', 2] },
      });
    } else {
      expect(opened.repair).toBeUndefined();
      expect(opened.session.state.players.self.lifePoints).toBe(7400);
      expect(graveyard).toMatchObject([{ identity: { konamiId: 90006 } }]);
    }
    const archive = valueOf(readArchive(valueOf(getBookArchive(book))));
    expect(valueOf(replayBranch(archive, used.ref, session.catalog)).state).toEqual(used.session.state);
  });

it.each([false, true])('reissues a reused result ID before checking its dependent move (same card: %s)',
  same => {
    const start = scene(undefined, [90006, 90008]);
    const [first, second] = start.opening.remaining.main.map(card => card.instanceId);
    const drawResult = (candidate: InstanceId) => ({ kind: 'draw', player: 'self', results: [
      { kind: 'unknown', resultId: drawId, candidates: [candidate] },
    ] } as const);
    const drawn = complete(fromSession(start), manual(start, [drawResult(first)]));
    const used = complete(drawn, manual(drawn.session, [{ kind: 'move', reason: 'send',
      cause: 'effect', card: { instanceId: drawId, location: hand }, to: grave }]));
    const edit = valueOf(startActionEdit(used, 0, 'replace'));
    const change = commitMoveDraft(edit.session, manual(edit.session, [drawResult(same ? first : second)]));
    if (change.kind !== 'complete') throw new Error(change.kind);
    const updated = valueOf(publishActionEdit(used.book, valueOf(prepareActionEdit(edit, change.session))));
    const opened = valueOf(openBookBranch(updated, used.ref.id, start.catalog, db.getCard));
    const newCard = opened.session.state.cards.find(card =>
      card.identity.kind === 'known' && card.identity.konamiId === (same ? 90006 : 90008))!;
    expect(newCard.instanceId).not.toBe(drawId);
    expect(newCard.location).toEqual(same ? grave : hand);
    if (same) {
      expect(opened.repair).toBeUndefined();
    } else {
      expect(opened.repair).toMatchObject({ firstActionIndex: 1, label: '確かめ直しが必要' });
      expect(opened.session.state.cards.some(card => card.location.zone === 'graveyard')).toBe(false);
      const revision = valueOf(getBookRevision(updated, opened.ref));
      const move = updated.nodes[revision.actions[1].at(-1)!];
      expect(move.executable.clauses[0].operations[0]).toMatchObject({ card: { instanceId: drawId } });
    }
    const archive = valueOf(readArchive(valueOf(getBookArchive(updated))));
    expect(valueOf(replayBranch(archive, used.ref, start.catalog)).state).toEqual(used.session.state);
  });

it.each([false, true])('rechecks correspondence between two unnamed draws (swapped: %s)', swapped => {
  const start = scene(undefined, [90006, 90008]);
  const originals = start.opening.remaining.main.map(row => row.instanceId);
  const oldIds = [drawId, 'instance:old-second'] as const;
  const newIds = ['instance:new-first', 'instance:new-second'] as const;
  const draws = (ids: readonly InstanceId[], candidates: readonly InstanceId[]) => ({
    kind: 'draw', player: 'self', results: ids.map((resultId, index) =>
      ({ kind: 'unknown' as const, resultId, candidates: [candidates[index]] })),
  } as const);
  const drawn = complete(fromSession(start), manual(start, [draws(oldIds, originals)]));
  const used = complete(drawn, manual(drawn.session, [{ kind: 'move', reason: 'send', cause: 'effect',
    card: { instanceId: drawId, location: hand }, to: grave,
  }]));
  const edit = valueOf(startActionEdit(used, 0, 'replace'));
  const operation = draws(newIds, swapped ? [...originals].reverse() : originals);
  const change = commitMoveDraft(edit.session, manual(edit.session, [operation]));
  if (change.kind !== 'complete') throw new Error(change.kind);
  const updated = valueOf(publishActionEdit(used.book, valueOf(prepareActionEdit(edit, change.session))));
  const opened = valueOf(openBookBranch(updated, used.ref.id, start.catalog, db.getCard));
  if (swapped) {
    expect(opened.repair).toMatchObject({ firstActionIndex: 1, label: '確かめ直しが必要' });
    expect(opened.session.state.cards.filter(card => card.location.zone === 'graveyard')).toEqual([]);
    const revision = valueOf(getBookRevision(updated, opened.ref));
    const move = updated.nodes[revision.actions[1].at(-1)!];
    expect(move.executable.clauses[0].operations[0]).toMatchObject({ card: { instanceId: drawId } });
  } else {
    expect(opened.repair).toBeUndefined();
    expect(opened.session.state.cards.find(card => card.instanceId === newIds[0])).toMatchObject({
      location: grave, identity: { konamiId: 90006 },
    });
  }
});

it('rechecks a later use when the same candidate list draws from a changed top of deck', () => {
  const start = scene(undefined, [90006, 90008]);
  const originals = start.opening.remaining.main.map(row => row.instanceId);
  const order = (id: InstanceId, unordered: InstanceId) => ({
    kind: 'shuffle', player: 'self', outcome: 'specified',
    order: { knownTop: [id], knownBottom: [], unordered: [unordered] },
  } as const);
  const drawn = complete(fromSession(start), manual(start,
    [order(originals[0], originals[1]), draw(start)]));
  const used = complete(drawn, manual(drawn.session, [{ kind: 'move', reason: 'send', cause: 'effect',
    card: { instanceId: drawId, location: hand }, to: grave }]));
  const edit = valueOf(startActionEdit(used, 0, 'replace'));
  const replacement = 'instance:replacement-draw';
  const change = commitMoveDraft(edit.session, manual(edit.session, [
    order(originals[1], originals[0]), { kind: 'draw', player: 'self',
      results: [{ kind: 'unknown', resultId: replacement, candidates: originals }] },
  ]));
  if (change.kind !== 'complete') throw new Error(change.kind);
  const updated = valueOf(publishActionEdit(used.book, valueOf(prepareActionEdit(edit, change.session))));
  const opened = valueOf(openBookBranch(updated, used.ref.id, start.catalog, db.getCard));
  expect(opened.repair).toMatchObject({ firstActionIndex: 1, label: '確かめ直しが必要' });
  expect(opened.session.state.cards.find(card => card.instanceId === replacement)).toMatchObject({
    location: hand, identity: { konamiId: 90008 },
  });
});

it('stops the dependent move when a two-card draw is corrected to keep only the other card', () => {
  const start = scene(undefined, [90006, 90008]);
  const [first, other] = start.opening.remaining.main.map(card => card.instanceId);
  const drawn = complete(fromSession(start), manual(start, [{ kind: 'draw', player: 'self',
    results: [
      { kind: 'unknown', resultId: drawId, candidates: [first] },
      { kind: 'unknown', resultId: 'instance:other-draw', candidates: [other] },
    ],
  }]));
  const prior = complete(drawn, manual(drawn.session, [{ kind: 'move', reason: 'send',
    cause: 'effect', card: { instanceId: drawId, location: hand }, to: grave }]));
  const edit = valueOf(startActionEdit(prior, 0, 'replace'));
  const updated = commitMoveDraft(edit.session, manual(edit.session, [draw(start, other)]));
  if (updated.kind !== 'complete') throw new Error(updated.kind);
  const preview = valueOf(prepareActionEdit(edit, updated.session));
  const saved = valueOf(publishActionEdit(prior.book, preview));
  const opened = valueOf(openBookBranch(saved, prior.ref.id, start.catalog, db.getCard));
  expect(opened.repair?.firstActionIndex).toBe(1);
  expect(opened.repair?.label).toBe('確かめ直しが必要');
  expect(opened.session.state.cards.find(card => card.instanceId === other)?.location).toEqual(hand);
  const revision = valueOf(getBookRevision(saved, opened.ref));
  const dependent = saved.nodes[revision.actions[1].at(-1)!];
  expect(dependent.historical.operationsApplied).toBe(false);
  expect(dependent.executable.clauses[0].operations[0]).toMatchObject({
    kind: 'move', card: { instanceId: drawId },
  });
});

it.each(['the first draw', 'the redraw'] as const)(
  'naming %s requires rechecking dependent uses in the saved route', namedStep => {
  const start = scene(undefined, [90006, 90008]);
  const [original] = start.opening.remaining.main;
  const redrew = 'instance:redrew';
  const drawn = complete(fromSession(start), manual(start, [draw(start)]));
  const returned = complete(drawn, manual(drawn.session, [{ kind: 'move', reason: 'return',
    cause: 'effect', card: { instanceId: drawId, location: hand },
    to: { zone: 'deck', player: 'self' } }]));
  const operation = { kind: 'draw', player: 'self', results: [
    { kind: 'unknown', resultId: redrew, candidates: [original.instanceId] },
  ] } as const;
  const redraw = complete(returned, manual(returned.session, [operation]));
  const used = complete(redraw, manual(redraw.session, [{ kind: 'move', reason: 'send', cause: 'effect',
    card: { instanceId: redrew, location: hand }, to: grave }]));
  const row = redraw.session.nodes.at(-1)!;
  const earlier = { ...operation, results: [{ ...operation.results[0], candidates: [drawId] }] };
  const book = { ...used.book, nodes: { ...used.book.nodes, [row.executable.id]: {
    historical: { ...row.historical, operationsApplied: false },
    executable: { ...row.executable, clauses: row.executable.clauses.map(clause =>
      ({ ...clause, operations: [earlier] })) },
  } } };
  const blocked = valueOf(openBookBranch(book, used.ref.id, start.catalog, db.getCard));
  expect(blocked.repair?.firstActionIndex).toBe(2);
  const namesFirst = namedStep === 'the first draw';
  const edit = valueOf(startActionEdit(blocked, namesFirst ? 0 : 2, 'replace'));
  const change = commitMoveDraft(edit.session, manual(edit.session, [draw(start, original.instanceId)]));
  if (change.kind !== 'complete') throw new Error(change.kind);
  const updated = valueOf(publishActionEdit(book, valueOf(prepareActionEdit(edit, change.session))));
  const opened = valueOf(openBookBranch(updated, used.ref.id, start.catalog, db.getCard));
  expect(opened.repair).toMatchObject({ firstActionIndex: namesFirst ? 1 : 3,
    label: '確かめ直しが必要' });
  expect(opened.session.state.cards.some(card => card.location.zone === 'graveyard')).toBe(false);
  const revision = valueOf(getBookRevision(updated, opened.ref));
  const send = revision.actions[3].at(-1);
  expect(revision.edit?.steps.find(step => step.nodeId === send)).toMatchObject({
    status: 'failed', diagnostic: { code: 'draw-correction-recheck',
      reason: expect.stringContaining(namesFirst ? '1 手目（1 回目のドロー）' : '3 手目（2 回目のドロー）') },
  });
});

for (const kind of ['cards', 'targets'] as const) for (const zone of ['deck', 'hand'] as const) {
  it.each([false, true])(`forks and reopens a ${zone} ${kind} resolution (repeat pin %s)`, repeated => {
    const { editor, record, session } = makeLinkPinnedResolution(kind, zone, repeated, [90006, 90008, 90008]);
    const [point] = valueOf(listBookChoices(editor, record.executable.id, db.search));
    const fork = valueOf(startChoiceForkDraft(editor, point, db.search));
    const choice = record.executable.clauses[0].choices[0];
    if (!('cards' in choice)) throw Error('Expected card selection');
    const answer = question(fork.editor.session, fork.draft, db.search).candidates.find(row =>
      !row.diagnostic && !choice.cards.includes(row.id as InstanceId))!;
    const child = complete(fork.editor, { ...fork.draft, answers: [select(answer.id)] });
    const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(child.book))))));
    expect(valueOf(replayBranch(archive, child.ref, session.catalog)).state).toEqual(child.session.state);
  });
}

it.each(['cards', 'targets', 'operand', 'source'] as const)(
  'blocks a corrected unknown draw before the hand %s and reopens the previous revision', kind => {
    const selector = { ...deck, zones: ['hand'] as const, konamiIds: [90008] };
    const choices = kind === 'operand' ? [] : [{ ...selectorChoice('chosen', selector),
      kind: kind === 'targets' ? 'targets' as const : 'cards' as const }];
    const effect = kind === 'source' ? definition([], { konamiId: 90008 }) : definition([
      clause('send', { kind: 'move', cause: 'effect', reason: 'send', to: 'graveyard', selector }, { choices })]);
    const session = withEffects(scene(undefined, [90006, 90008]), effect);
    const [, b] = session.opening.remaining.main;
    const start = complete(fromSession(session), manual(session, [pay]));
    const sibling = valueOf(startBookFork(start.book, start.ref.id, { kind: 'window',
      nodeId: start.session.nodes.at(-1)!.executable.id, windowId: start.session.state.window!.id }, session.catalog, db.getCard));
    const baseline = valueOf(openBookBranch(sibling.book, start.ref.id, session.catalog, db.getCard));
    const drawn = complete(baseline, manual(session, [draw(session, b.instanceId)]));
    const request = { kind: 'activation' as const, source: kind === 'source' ? b.instanceId
      : session.opening.hand[0].card.instanceId };
    const draft = drive(drawn.session, { request, answers: [] }, q => q.kind === 'effect'
      ? undefined : select(b.instanceId)).draft;
    const active = complete(drawn, draft);
    const parent = complete(active, resolving());
    const edit = valueOf(startActionEdit(parent, 1, 'replace'));
    const change = commitMoveDraft(edit.session, manual(session, [draw(session)]));
    if (change.kind !== 'complete') throw Error(change.kind);
    const updated = valueOf(publishActionEdit(parent.book, valueOf(prepareActionEdit(edit, change.session))));
    const opened = valueOf(openBookBranch(updated, parent.ref.id, session.catalog, db.getCard));
    const revision = valueOf(getBookRevision(updated, opened.ref));
    const [pass, failed] = revision.actions[2];
    expect(updated.nodes[failed].historical).toMatchObject({ operationsApplied: false, judgment: { status: '情報不足' } });
    expect(opened.repair?.firstActionIndex).toBe(2);
    const state = valueOf(applyNode(opened.session.state, updated.nodes[pass].executable, session.catalog));
    for (const intent of ['commit', 'replay'] as const) expect(applyNode(state,
      updated.nodes[failed].executable, session.catalog, intent)).toMatchObject({ ok: false, status: '情報不足',
      diagnostic: { code: 'hand-selection-unknown' } });
    const archive = valueOf(readArchive(valueOf(getBookArchive(updated))));
    const report = valueOf(rejudgeBranch(archive, opened.ref, session.catalog));
    expect(report.blockedAt).toMatchObject({ nodeId: failed, code: 'hand-selection-unknown' });
    expect(report.awaitingRecheck.map(row => row.nodeId)).toEqual(revision.actions[3]);
    expect(valueOf(replayBranch(archive, parent.ref, session.catalog)).state).toEqual(parent.session.state);
    expect(updated.heads[sibling.ref.id]).toBe(sibling.ref.revision);
    expect(valueOf(replayBranch(archive, sibling.ref, session.catalog)).state).toEqual(sibling.session.state);
    if (kind === 'source') {
      const sources = question(opened.session, { request: { kind: 'activation' }, answers: [] });
      expect(sources.candidates.find(row => row.id === drawId)?.diagnostic?.code).toBe('selector-fact-unknown');
      expect(commitBookDraft(opened, { request: { ...request, source: drawId }, answers: [] }, db.search))
        .toMatchObject({ kind: 'refusal', diagnostic: { status: '情報不足', code: 'selector-fact-unknown' } });
    } else {
      const fresh = question(opened.session, { request, answers: draft.answers.slice(0, 1) });
      expect(fresh.candidates.find(row => row.id === drawId)?.diagnostic?.status).toBe('情報不足');
    }
    expect(commitBookDraft(opened, draft, db.search).kind).toBe('refusal');
    const nameDraw = valueOf(startActionEdit(opened, 1, 'replace'));
    const named = commitMoveDraft(nameDraw.session, manual(session, [draw(session, b.instanceId)]));
    if (named.kind !== 'complete') throw Error(named.kind);
    const repaired = valueOf(publishActionEdit(updated,
      valueOf(prepareActionEdit(nameDraw, named.session))));
    const reopened = valueOf(openBookBranch(repaired, opened.ref.id, session.catalog, db.getCard));
    expect(reopened.repair).toBeUndefined();
    expect(reopened.session.nodes.at(-1)?.historical.operationsApplied).toBe(true);
  });

it('nests link-pinned choice forks, keeps both children on a suffix correction and refuses changed pins', () => {
  const { editor, record, session } = makeLinkPinnedResolution('cards', 'hand');
  function branch(parent: typeof editor, id: typeof record.executable.id) {
    const [point] = valueOf(listBookChoices(parent, id, db.search));
    const start = valueOf(startChoiceForkDraft(parent, point, db.search));
    const candidate = question(start.editor.session, start.draft, db.search).candidates.find(row => !row.diagnostic)!;
    return complete(start.editor, { ...start.draft, answers: [select(candidate.id)] });
  }
  const child = branch(editor, record.executable.id);
  const alternative = child.session.nodes.find(row => row.executable.choiceOrigin)!.executable;
  const nested = branch(child, alternative.id);
  const archive = valueOf(readArchive(valueOf(getBookArchive(nested.book))));
  expect(valueOf(replayBranch(archive, nested.ref, session.catalog)).state).toEqual(nested.session.state);
  const original = valueOf(readArchive(valueOf(getBookArchive(editor.book))));
  const [pin] = alternative.versions.definitions;
  for (const bad of [{ ...pin, revision: 'other' }, { ...pin, effectKey: 'other' }]) {
    const invalid = { ...alternative, versions: { ...alternative.versions, definitions: [bad] } };
    expect(forkBranch(original, editor.ref, child.ref, { kind: 'choice', nodeId: record.executable.id,
      clauseKey: 'pick', choiceKey: 'chosen', alternative: invalid }, session.catalog)).toMatchObject({
      ok: false, diagnostic: { code: 'fork-point-invalid' } });
    expect(Object.keys(editor.book.heads)).toEqual([editor.ref.id]);
  }
  const parent = valueOf(openBookBranch(nested.book, editor.ref.id, session.catalog, db.getCard));
  const edit = valueOf(startActionEdit(parent, 2, 'replace'));
  const replacement = drive(edit.session, resolving(), q => q.kind === 'cards'
    ? select(session.opening.hand[1].card.instanceId) : undefined);
  const change = commitMoveDraft(edit.session, replacement.draft);
  if (change.kind !== 'complete') throw Error(change.kind);
  const preview = valueOf(prepareActionEdit(edit, change.session));
  // The action also replaces the leading pass shared by all three paths.
  expect(new Set(preview.revised.map(row => row.id))).toEqual(new Set([parent.ref.id, child.ref.id, nested.ref.id]));
  for (const ref of [child.ref, nested.ref]) {
    const reopened = valueOf(openBookBranch(preview.result, ref.id, session.catalog, db.getCard));
    expect(reopened.repair).toBeUndefined();
  }
  // A correction to the resolution node alone keeps the prefix and both other choices.
  const resolution = change.session.nodes.filter(row => row.executable.lifecycle.kind === 'resolve').at(-1)!.executable;
  const replacementNode = { ...record.executable, clauses: resolution.clauses, versions: resolution.versions };
  const result = valueOf(correctSharedStep(valueOf(getBookArchive(nested.book)), { kind: 'replace', node: replacementNode }, 'edited', session.catalog));
  expect(result.branches.map(row => row.branch.id)).toEqual([parent.ref.id]);
});

it.each(['new', 'untagged', 'evaluator-5'])('keeps the original hand of a hand/graveyard choice without an operand (%s)', version => {
  const selector = { ...deck, zones: ['hand', 'graveyard'] as const };
  const session = withEffects(scene(), definition([clause('pick', { kind: 'choose' },
    { choices: [selectorChoice('chosen', selector)] })]));
  const picked = session.opening.hand[1].card.instanceId;
  const before = complete(fromSession(session), manual(session, [pay]));
  const initial = activating(session);
  const recorded = complete(before, { ...initial, answers: [select(question(before.session, initial).candidates[0].id),
    select(picked)] });
  const row = recorded.session.nodes.at(-1)!;
  const node = row.executable;
  const chosen = node.clauses[0].choices[0];
  expect(chosen).toMatchObject({ fromDeck: [null], fromHand: ['self'] });
  const versions = version === 'evaluator-5' ? { ...node.versions, evaluator: '5' } : node.versions;
  const legacy = { kind: 'cards' as const, choiceKey: 'chosen', cards: [picked], fromDeck: [null] };
  const executable = { ...node, versions, clauses: [{ ...node.clauses[0], choices: [legacy] }] };
  const book = version === 'new' ? recorded.book : { ...recorded.book, nodes: { ...recorded.book.nodes,
    [node.id]: { executable, historical: { ...row.historical, versions } } } };
  const parent = valueOf(openBookBranch(book, recorded.ref.id, session.catalog, db.getCard));
  const edit = valueOf(startActionEdit(parent, 0, 'replace'));
  const replacement = commitMoveDraft(edit.session, manual(session, [{ kind: 'move', card: { instanceId: picked,
    location: hand }, to: grave, reason: 'send', cause: 'effect' }]));
  if (replacement.kind !== 'complete') throw Error(replacement.kind);
  const updated = valueOf(prepareActionEdit(edit, replacement.session)).result;
  const current = valueOf(openBookBranch(updated, recorded.ref.id, session.catalog, db.getCard));
  expect(current.repair?.firstActionIndex).toBe(version === 'evaluator-5' ? undefined : 1);
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(updated))))));
  expect(valueOf(replayBranch(archive, recorded.ref, session.catalog)).state).toEqual(parent.session.state);
  const judged = valueOf(rejudgeBranch(archive, current.ref, session.catalog));
  expect(judged.blockedAt?.code).toBe('instance-not-in-origin');
  const saved = updated.nodes[valueOf(getBookRevision(updated, current.ref)).actions[1][1]].executable;
  expect(saved.clauses[0].choices[0]).toMatchObject(version === 'evaluator-5'
    ? { rejudgmentFromHand: ['self'] } : { fromHand: ['self'] });
  for (const field of ['fromHand', 'rejudgmentFromHand']) {
    const malformed = { ...node, clauses: [{ ...node.clauses[0], choices: [{ ...chosen, [field]: [] }] }] };
    expect(decodeExecutableNode(malformed)).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry' } });
  }
});

it.each(['cards', 'targets'] as const)('uses an independent draw alias as origin evidence for an untagged manual %s', kind => {
  const session = scene(undefined, [90008, 90006, 90006]);
  const [b, a, other] = session.opening.remaining.main.map(card => card.instanceId);
  const ordered = { kind: 'shuffle', player: 'self', outcome: 'specified',
    order: { knownTop: [b], unordered: [a, other], knownBottom: [] } } as const;
  const secondId = 'instance:second';
  const prefix = complete(fromSession(session), manual(session, [ordered,
    { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: drawId, candidates: [b] }] },
    { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: secondId, candidates: [a, other] }] }]));
  const choice = { kind, choiceKey: 'pick', cards: [a] };
  const operations = (id: InstanceId) => [{ kind: 'move', card: { instanceId: id, location: hand },
    to: grave, cause: 'effect', reason: 'send' } as const, send(a)];
  const outcomes = ([b, drawId] as const).map(spelling => {
    const editor = valueOf(commitManualChoice(prefix, choice, operations(spelling)));
    const last = editor.session.nodes.at(-1)!;
    expect(last.executable.clauses[0].choices[0]).toMatchObject({ fromDeck: 'self' });
    const archive = valueOf(readArchive(valueOf(getBookArchive(editor.book))));
    const replay = valueOf(replayBranch(archive, editor.ref, session.catalog));
    expect(replay.state).toEqual(editor.session.state);
    const discarded = replay.state.cards.filter(card => card.location.zone === 'graveyard');
    expect(discarded.map(card => card.identity)).toEqual(expect.arrayContaining([
      { kind: 'known', konamiId: 90006 }, { kind: 'known', konamiId: 90008 }]));
    return replay.state.cards.map(({ identity, location }) => ({ identity, location }));
  });
  expect(outcomes[0]).toEqual(outcomes[1]);
  expect(commitManualChoice(prefix, choice, operations(secondId))).toMatchObject({
    ok: false, diagnostic: { code: 'deck-choice-origin-unknown' } });
  const limited = { ...prefix, session: { ...prefix.session, state: { ...prefix.session.state,
    limitedViews: ['self' as const] } } };
  expect(commitManualChoice(limited, choice, operations(drawId)).ok).toBe(true);
});

it('requires independent name evidence for a choice on an unknown opponent draw result', () => {
  const opponentHand = { side: 'other' as const, zones: ['hand'] as const };
  const make = (named: boolean) => definition([clause('pick', { kind: 'choose' },
    { choices: [selectorChoice('chosen', { ...opponentHand, ...(named && { konamiIds: [90008] }) })] })]);
  const session = withEffects(scene(), make(false));
  const editor = complete(fromSession(session), manual(session, [{
    kind: 'draw', player: 'opponent', results: [{ kind: 'unknown', resultId: drawId, candidates: [] }] }]));
  const request = activating(session);
  const initial = question(editor.session, request);
  const picks = { ...request, answers: [select(initial.candidates[0].id)] };
  for (const selected of [editor.session, withEffects(editor.session, make(true))]) {
    const before = structuredClone(selected.state);
    const choice = question(selected, picks);
    expect(choice.candidates.map(row => row.id)).not.toContain(drawId);
    expect(commitMoveDraft(selected, { ...picks, answers: [...picks.answers, select(drawId)] }).kind)
      .toBe('refusal');
    expect(selected.state).toEqual(before);
  }
  expect(editor.session.state.cards.find(card => card.instanceId === drawId)?.countsOnly).toBe(true);
});

it('proves an unchosen manual hand operand before moving it, using only earlier observations', () => {
  const session = scene(undefined, [90006, 90008]);
  const [, b] = session.opening.remaining.main;
  const prefix = complete(fromSession(session), manual(session, [draw(session)]));
  const discard = { kind: 'move', cause: 'effect', reason: 'discard', to: grave,
    card: { instanceId: b.instanceId, location: hand } } as const;
  const reveal = { kind: 'reveal', card: { instanceId: drawId, location: hand },
    observedInstanceId: b.instanceId, toPlayer: 'self' } as const;
  expect(commitBookDraft(prefix, manual(session, [discard, reveal]), db.search)).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'hand-selection-unknown' } });
  const accepted = complete(prefix, manual(session, [reveal, discard]));
  const archive = valueOf(readArchive(valueOf(getBookArchive(accepted.book))));
  expect(valueOf(replayBranch(archive, accepted.ref, session.catalog)).state).toEqual(accepted.session.state);
});

it('refuses an old non-deck choice when its original hand or graveyard cannot be recovered', () => {
  const session = scene(undefined, [90006, 90008]);
  const [, b] = session.opening.remaining.main;
  const start = complete(fromSession(session), manual(session, [draw(session)]));
  const slot = start.session.state.cards.find(card => card.location.zone === 'deck')!;
  const editor = complete(start, manual(session, [send(slot.instanceId)]));
  const choice = { kind: 'cards', choiceKey: 'pick', fromDeck: [null] } as const;
  const other = session.opening.hand[2].card.instanceId;
  const accepted = valueOf(commitManualChoice(editor, { ...choice, cards: [other] }, []));
  const [pass, operation] = accepted.session.nodes.slice(-2);
  const board = valueOf(applyNode(editor.session.state, pass.executable, session.catalog));
  const node = { ...operation.executable, clauses: [{ ...operation.executable.clauses[0],
    choices: [{ ...choice, cards: [b.instanceId] }] }] };
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(board, node, session.catalog, intent)).toMatchObject({
      ok: false, status: '情報不足', diagnostic: { code: 'hand-choice-origin-unknown' } });
  }
});

it('activates the identified result of drawing one of two interchangeable sources from the normal form', () => {
  const effect = definition([], { konamiId: 90006 });
  const session = withEffects(scene(undefined, [90006, 90006]), effect);
  const prefix = complete(fromSession(session), manual(session, [draw(session)]));
  const start = { request: { kind: 'activation' as const }, answers: [] };
  const draft = drive(prefix.session, start, q => q.kind === 'source' ? select(drawId) : undefined);
  const active = complete(prefix, draft.draft);
  const archive = valueOf(readArchive(valueOf(getBookArchive(active.book))));
  expect(valueOf(replayBranch(archive, active.ref, session.catalog)).state).toEqual(active.session.state);
});

it('blocks a target-only hand activation and its successors when a correction removes the reveal', () => {
  const selector = { ...deck, zones: ['hand'] as const, konamiIds: [90008] };
  const effect = definition([clause('pick', { kind: 'choose' }, { choices: [
    { ...selectorChoice('chosen', selector), kind: 'targets' }] })]);
  const session = withEffects(scene(undefined, [90006, 90008]), effect);
  const drawn = complete(fromSession(session), manual(session, [draw(session)]));
  const b = session.opening.remaining.main[1].instanceId;
  const seen = complete(drawn, manual(session, [{ kind: 'reveal', card: { instanceId: drawId, location: hand },
    observedInstanceId: b, toPlayer: 'self' }]));
  const active = complete(seen, drive(seen.session, activating(session), q =>
    q.kind === 'targets' ? select(drawId) : undefined).draft);
  const parent = complete(active, resolving());
  const edit = valueOf(startActionEdit(parent, 1, 'replace'));
  const replacement = commitMoveDraft(edit.session, manual(session, [pay]));
  if (replacement.kind !== 'complete') throw Error(replacement.kind);
  const book = valueOf(publishActionEdit(parent.book, valueOf(prepareActionEdit(edit, replacement.session))));
  const reopened = valueOf(openBookBranch(book, parent.ref.id, session.catalog, db.getCard));
  const revision = valueOf(getBookRevision(book, reopened.ref));
  const failure = revision.actions[2].at(-1)!;
  expect(book.nodes[failure].historical).toMatchObject({ operationsApplied: false,
    judgment: { status: '情報不足',
      finding: { code: 'selector-fact-unknown', unnamedCardIds: [drawId] } } });
  expect(reopened.repair?.firstActionIndex).toBe(2);
  expect(revision.edit?.steps.filter(step => revision.actions[3].includes(step.nodeId))
    .map(step => step.status)).toEqual(revision.actions[3].map(() => 'awaiting-recheck'));
  expect(valueOf(openBookBranch(parent.book, parent.ref.id, session.catalog, db.getCard)).session.state)
    .toEqual(parent.session.state);
});

for (const kind of ['cards', 'targets'] as const) {
  it.each([true, false])(`commits and replays a mixed ${kind} choice with the hand result first: %s`, handFirst => {
    const selector = { side: 'actor' as const, zones: ['hand', 'deck'] as const };
    const effect = definition([clause('pick', { kind: 'choose' }, { choices: [{
      ...selectorChoice('chosen', selector, 2), kind, minimum: 2 }] })]);
    const session = withEffects(scene(undefined, [90006, 90006]), effect);
    const drawn = complete(fromSession(session), manual(session, [draw(session)]));
    const representative = session.opening.remaining.main[0].instanceId;
    const ids = handFirst ? [drawId, representative] : [representative, drawId];
    const draft = drive(drawn.session, activating(session), q => q.kind === kind ? select(...ids) : undefined);
    const active = complete(drawn, draft.draft);
    const choice = active.session.nodes.at(-1)!.executable.clauses[0].choices[0];
    expect(choice).toMatchObject({ kind, cards: ids, fromDeck: handFirst ? [null, 'self'] : ['self', null] });
    const archive = valueOf(readArchive(valueOf(getBookArchive(active.book))));
    expect(valueOf(replayBranch(archive, active.ref, session.catalog)).state).toEqual(active.session.state);
  });
}
