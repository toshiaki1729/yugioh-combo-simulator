import { expect, it } from 'vitest';
import {
  decodeArchiveIndex, decodeCatalog, decodeChainState, decodeDeckVersion, decodeExecutableNode,
  decodeGameState, decodeHistoryNode, decodeOpening, decodeRecordedChoice,
  decodeRecordedOperation, decodeRouteArchive, readArchive,
} from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';
import { activation } from '../core/helpers/historyNodes';
import { clause, definition } from '../moves/draftScene';
import { prepareVerdictProcedures } from './verdictProcedureScene';

const { route, normal } = prepareVerdictProcedures();
const index = { saveFormatVersion: '1', context: route.deck.context, baseline: {
  id: 'branch:audit', revision: '1', tip: normal.id,
}, decks: [], openingIds: [], branches: [], nodeIds: [normal.id] };
const historical = { nodeId: normal.id, versions: normal.versions, summary: '下級を通常召喚しました。',
  judgment: { status: '合法', origin: 'recorded', scope: 'move', evidenceIds: [],
    finding: { code: 'test', path: [], reason: '通常召喚しました。' } },
  labels: [] };
const emptyArchive = { index, decks: [], openings: [], branches: [], evidence: [],
  nodes: [{ executable: normal, historical }] };

it.each([
  ['[V83.decoder.readString.fail.1] rejects a nonstring rules revision',
    { ...normal, versions: { ...normal.versions, rules: 1 } }, 'invalid-string', ['versions', 'rules']],
  ['[V83.decoder.literals.fail.1] rejects a phase outside the vocabulary',
    { ...normal, phase: 'nextTurn' }, 'invalid-choice', ['phase']],
  ['[V83.decoder.identifier.fail.1] rejects an identifier with an empty suffix',
    { ...normal, id: 'node:' }, 'invalid-identifier', ['id']],
  ['[V83.decoder.array.fail.1] rejects a scalar premises field',
    { ...normal, premises: '' }, 'invalid-array', ['premises']],
  ['[V83.decoder.object.fail.1] rejects a null executable record',
    null, 'invalid-object', []],
  ['[V83.decoder.object.fail.2] rejects an extra executable field',
    { ...normal, stray: 1 }, 'unexpected-field', ['stray']],
  ['[V83.decoder.variants.fail.1] rejects a scalar lifecycle',
    { ...normal, lifecycle: 1 }, 'invalid-object', ['lifecycle']],
  ['[V83.decoder.variants.fail.2] rejects an alien lifecycle tag',
    { ...normal, lifecycle: { kind: 'freeDraw' } }, 'invalid-choice', ['lifecycle', 'kind']],
] as const)('%s', (_title, input, code, path) => {
  expect(decodeExecutableNode(normal).ok).toBe(true);
  expect(decodeExecutableNode(input)).toMatchObject({ ok: false, diagnostic: { code, path } });
});

it('[V83.decoder.readBoolean.fail.1] rejects a nonboolean retained outcome flag', () => {
  expect(decodeHistoryNode({ executable: normal, historical }).ok).toBe(true);
  expect(decodeHistoryNode({ executable: normal, historical: { ...historical, operationsApplied: 1 } }))
    .toMatchObject({ ok: false, diagnostic: {
      code: 'invalid-boolean', path: ['historical', 'operationsApplied'],
    } });
});

it('[V83.decoder.integerFrom.fail.1] rejects zero positive counts and fractional zone indices', () => {
  const deck = { ...route.deck, entries: { main: [{ konamiId: 90001, copies: 1 }], extra: [], side: [] },
    mainTotal: 1 };
  expect(decodeDeckVersion(deck).ok).toBe(true);
  expect(decodeDeckVersion({ ...deck, entries: { ...deck.entries, main: [{ konamiId: 90001, copies: 0 }] } }))
    .toMatchObject({ ok: false, diagnostic: { code: 'invalid-integer', path: ['entries', 'main', 0, 'copies'] } });
  const operation = normal.clauses[0].operations[0];
  if (operation.kind !== 'summon') throw new Error('Expected summon');
  expect(decodeRecordedOperation(operation).ok).toBe(true);
  expect(decodeRecordedOperation({ ...operation, to: { ...operation.to, slot: 0.5 } }))
    .toMatchObject({ ok: false, diagnostic: { code: 'invalid-integer', path: ['to', 'slot'] } });
});

it('[V83.decoder.uniqueArray.fail.1] rejects a second pin for the same occurrence', () => {
  const pin = normal.fieldEntryOccurrences![0];
  expect(decodeExecutableNode({ ...normal, fieldEntryOccurrences: [pin] }).ok).toBe(true);
  expect(decodeExecutableNode({ ...normal, fieldEntryOccurrences: [pin, pin] }))
    .toMatchObject({ ok: false, diagnostic: { code: 'duplicate-id', path: ['fieldEntryOccurrences', 1] } });
});

it('[V83.decodeIndex.version.fail.1] rejects other save formats before reading the body', () => {
  expect(decodeArchiveIndex(index).ok).toBe(true);
  expect(readArchive({ index: { ...index, saveFormatVersion: '2' }, nodes: false }))
    .toMatchObject({ ok: false, diagnostic: {
      code: 'unsupported-save-version', path: ['index', 'saveFormatVersion'], detail: '1',
    } });
});

it('[V83.readArchive.readArchive.fail.1] rejects a primitive archive at its boundary', () => {
  expect(readArchive(emptyArchive).ok).toBe(true);
  expect(readArchive(1)).toMatchObject({ ok: false, diagnostic: { code: 'invalid-object', path: [] } });
});

it('[V83.readArchive.readEntries.fail.1] isolates a malformed evidence array [V83.readArchive.decodeRouteArchive.object.1]', () => {
  const malformed = { ...emptyArchive, evidence: false };
  const diagnostic = { code: 'invalid-array', path: ['evidence'] };
  const read = valueOf(readArchive(malformed));
  expect(read.nodes[0]).toMatchObject({ executable: { ok: true }, historical: { ok: true } });
  expect(read.diagnostics[0]).toMatchObject(diagnostic);
  expect(decodeRouteArchive(malformed)).toMatchObject({ ok: false, diagnostic });
});

it('[V83.decodeHistory.decodeHistoryNode.fail.1] rejects mismatched node identities in a strict read', () => {
  expect(decodeHistoryNode({ executable: normal, historical }).ok).toBe(true);
  expect(decodeHistoryNode({ executable: normal, historical: { ...historical, nodeId: 'node:other' } }))
    .toMatchObject({ ok: false, diagnostic: { code: 'node-id-mismatch', path: [] } });
});

it('[V83.resolveIdentities.resolveNodeIds.fail.1] preserves the indexed historical part when only its ID matches', () => {
  const read = valueOf(readArchive({ ...emptyArchive,
    nodes: [{ executable: { ...normal, id: 'node:other' }, historical }],
  }));
  expect(read.nodes[0]).toMatchObject({ historical: { ok: true, value: historical },
    executable: { ok: false, diagnostic: { code: 'node-id-mismatch', path: ['nodes', 0, 'executable', 'id'] } },
  });
});

it('[V83.resolveIdentities.resolveNodeIds.fail.2] preserves the indexed executable when only its ID matches', () => {
  const read = valueOf(readArchive({ ...emptyArchive,
    nodes: [{ executable: normal, historical: { ...historical, nodeId: 'node:other' } }],
  }));
  expect(read.nodes[0]).toMatchObject({ executable: { ok: true, value: normal },
    historical: { ok: false, diagnostic: { code: 'node-id-mismatch', path: ['nodes', 0, 'historical', 'nodeId'] } },
  });
});

it('[V83.resolveIdentities.resolveDuplicates.fail.1] refuses both indistinguishable duplicate decks', () => {
  const read = valueOf(readArchive({ ...emptyArchive, decks: [route.deck, route.deck] }));
  expect(read.decks).toHaveLength(2);
  for (const [index, entry] of read.decks.entries()) {
    expect(entry).toMatchObject({ ok: false, diagnostic: { code: 'duplicate-id', path: ['decks', index, 'revision'] } });
  }
});

it('[V83.decodeDeck.checkEntries.fail.1] refuses a repeated CID within the same section', () => {
  expect(decodeDeckVersion(route.deck).ok).toBe(true);
  const entries = route.deck.entries;
  expect(decodeDeckVersion({ ...route.deck, entries: { ...entries, main: [...entries.main, entries.main[0]] } }))
    .toMatchObject({ ok: false, diagnostic: {
      code: 'duplicate-id', path: ['entries', 'main', entries.main.length, 'konamiId'],
    } });
});

it('[V83.decodeDeck.checkEntries.fail.2] counts registered copies across sections', () => {
  const entry = { konamiId: 90001, copies: 1 };
  const deck = { ...route.deck, mainTotal: 1,
    context: { ...route.deck.context, copyLimits: [{ konamiId: 90001, maximum: 1 }] },
    entries: { main: [entry], extra: [], side: [] },
  };
  expect(decodeDeckVersion(deck).ok).toBe(true);
  expect(decodeDeckVersion({ ...deck, entries: { ...deck.entries, side: [entry] } }))
    .toMatchObject({ ok: false, diagnostic: { code: 'copy-limit-exceeded', path: ['entries', 'side', 0, 'copies'] } });
});

it('[V83.decodeDeck.decodeDeckVersion.fail.1] does not fit a total that contradicts full registration', () => {
  expect(decodeDeckVersion(route.deck).ok).toBe(true);
  for (const delta of [-1, 1]) {
    expect(decodeDeckVersion({ ...route.deck, mainTotal: route.deck.mainTotal + delta }))
      .toMatchObject({ ok: false, diagnostic: { code: 'main-total-mismatch', path: ['mainTotal'] } });
  }
});

it('[V83.decodeDeck.decodeOpening.fail.1] does not accept the same instance in the deck and hand', () => {
  const { opening } = route;
  expect(decodeOpening(opening).ok).toBe(true);
  expect(decodeOpening({ ...opening, remaining: {
    ...opening.remaining, main: [opening.hand[0].card, ...opening.remaining.main],
  } })).toMatchObject({ ok: false, diagnostic: {
    code: 'duplicate-id', path: ['remaining', 'main', 0, 'instanceId'],
  } });
});

it('[V83.readArchive.decode.fail.1] isolates an opening whose initial registration contradicts the deck revision', () => {
  const archive = { ...emptyArchive, decks: [route.deck], openings: [route.opening] };
  expect(valueOf(readArchive(archive)).openings[0].ok).toBe(true);
  const { opening } = route;
  const registeredDeck = { registration: 'full', entries: { main: [], extra: [], side: [] } };
  const read = valueOf(readArchive({ ...archive, openings: [{ ...opening, registeredDeck }] }));
  expect(read.openings[0]).toMatchObject({ ok: false, diagnostic: {
    code: 'registration-mismatch', path: ['openings', 0, 'registeredDeck'],
  } });
  expect(read.decks[0].ok).toBe(true);
});

it('[V83.decodeChain.decodeRecordedChoice.fail.1] requires one opening origin per result [V83.decodeChain.decodeRecordedChoice.fail.2]', () => {
  const choice = { kind: 'cards', choiceKey: 'choose', cards: ['instance:a'], fromHand: ['self'] };
  expect(decodeRecordedChoice(choice).ok).toBe(true);
  expect(decodeRecordedChoice({ ...choice, fromHand: [] })).toMatchObject({ ok: false, diagnostic: {
    code: 'missing-entry', path: ['fromHand', 0],
  } });
  expect(decodeRecordedChoice({ ...choice, fromHand: ['self', 'opponent'] })).toMatchObject({ ok: false, diagnostic: {
    code: 'unexpected-field', path: ['fromHand', 1],
  } });
});

it('[V83.decodeHistory.decodeExecutableNode.fail.1] separates described procedures from automatic input [V83.decodeHistory.decodeExecutableNode.fail.2]', () => {
  const source = route.state.cards.find(card => card.instanceId === route.opening.hand[0].card.instanceId)!;
  const description = { kind: 'playerDescribed', domain: 'procedure',
    source: { instanceId: source.instanceId, location: source.location } };
  const described = { ...normal, lifecycle: { ...normal.lifecycle, description } };
  const manual = { mode: 'manual', committedAt: normal.id, playerChoice: '下級を出します。',
    evidenceNote: '効果の本文を読みました。', evidenceIds: [], remainingUnknowns: [] };
  expect(decodeExecutableNode({ ...described, processing: manual }).ok).toBe(true);
  expect(decodeExecutableNode(described)).toMatchObject({ ok: false, diagnostic: {
    code: 'invalid-choice', path: ['processing', 'mode'],
  } });
  for (const field of ['playerChoice', 'evidenceNote']) {
    expect(decodeExecutableNode({ ...described, processing: { ...manual, [field]: ' ' } }))
      .toMatchObject({ ok: false, diagnostic: { code: 'blank-description', path: ['processing', field] } });
  }
});

it('[V83.decodeGameState.decodeGameState.fail.1] rejects a Set turn after the saved board turn', () => {
  const state = route.state;
  const turn = state.turn;
  expect(decodeGameState(state).ok).toBe(true);
  expect(decodeGameState({ ...state, cards: [{ ...state.cards[0], setTurn: turn + 1 }, ...state.cards.slice(1)] }))
    .toMatchObject({ ok: false, diagnostic: { code: 'future-set-turn', path: ['cards', 0, 'setTurn'] } });
});

it('[V83.decodeGameState.decodeGameState.fail.2] rejects an unresolved link window without a chain', () => {
  const { state } = route;
  expect(decodeGameState(state).ok).toBe(true);
  expect(decodeGameState({ ...state, window: {
    id: 'window:orphan', kind: 'link', chainId: 'chain:missing', linkId: 'link:missing',
  } })).toMatchObject({ ok: false, diagnostic: { code: 'invalid-link-window', path: ['window'] } });
});

it('[V83.decodeChain.chainEntry.fail.1] validates the saved grant occurrence [V83.decodeChain.chainEntry.fail.2] [V83.decodeChain.chainEntry.fail.3]', () => {
  const node = activation(route.state, 'grant', route.state.cards[0]);
  const location = { zone: 'spellTrap', player: 'self', controller: 'self', slot: 0,
    occurrenceId: 'occurrence:grant', face: 'up', position: 'spellTrap' };
  const permissionSource = { instanceId: 'instance:grant', location };
  const permission = { source: { instanceId: permissionSource.instanceId,
    occurrenceId: location.occurrenceId }, effect: node.lifecycle.link.effect };
  const link = { ...node.lifecycle.link, handActivationPermission: permission };
  const chainInput = (entry: object) => ({ id: link.chainId, links: [{ status: 'pending', ...entry }] });
  expect(decodeChainState(chainInput({ link, permissionSource })).ok).toBe(true);
  for (const [input, suffix] of [
    [{ link }, []],
    [{ link: node.lifecycle.link, permissionSource }, []],
    [{ link, permissionSource: { ...permissionSource, instanceId: 'instance:different' } }, ['instanceId']],
    [{ link, permissionSource: { ...permissionSource, location: { zone: 'hand', player: 'self' } } },
      ['location', 'occurrenceId']],
    [{ link, permissionSource: { ...permissionSource, location: {
      ...location, occurrenceId: 'occurrence:different',
    } } }, ['location', 'occurrenceId']],
  ] as const) {
    expect(decodeChainState(chainInput(input))).toMatchObject({ ok: false, diagnostic: {
      code: 'permission-source-mismatch', path: ['links', 0, 'permissionSource', ...suffix],
    } });
  }
});

it('[V83.checkArchiveIndex.checkParentCycles.fail.1] keeps the historical view of an executable parent cycle', () => {
  const baseline = valueOf(readArchive(emptyArchive));
  expect(baseline.nodes[0].executable.ok).toBe(true);
  const loop = { ...normal, parentId: normal.id };
  const read = valueOf(readArchive({ ...emptyArchive, nodes: [{ executable: loop, historical }] }));
  expect(read.nodes[0]).toMatchObject({
    historical: { ok: true, value: historical },
    executable: { ok: false, diagnostic: { code: 'parent-cycle', path: ['nodes', 0, 'executable', 'parentId'] } },
  });
});

it('[V83.decodeDefinitions.decodeCardDefinition.fail.1] checks effect ownership [V83.decodeDefinitions.decodeCardDefinition.fail.2]', () => {
  const effect = definition([clause('do', { kind: 'choose' })]);
  const card = route.catalog.cards.find(card => card.konamiId === effect.konamiId)!;
  const catalog = (effects: unknown[]) => ({ ...route.catalog, cards: [{ ...card, effects }] });
  expect(decodeCatalog(catalog([effect])).ok).toBe(true);
  expect(decodeCatalog(catalog([{ ...effect, konamiId: 90002 }]))).toMatchObject({ ok: false, diagnostic: {
    code: 'effect-owner-mismatch', path: ['cards', 0, 'effects', 0, 'konamiId'],
  } });
  expect(decodeCatalog(catalog([effect, effect]))).toMatchObject({ ok: false, diagnostic: {
    code: 'duplicate-id', path: ['cards', 0, 'effects', 1, 'effectKey'],
  } });
});
