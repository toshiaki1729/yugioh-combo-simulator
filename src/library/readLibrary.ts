import {
  branchKey, matchesRecord, refuseRecord, type DeckVersion, type Diagnostic,
  type HistoryNode, type NodeId,
} from '../core';
import { BASELINE_BRANCH_ID, refuseDamagedRoute, type BookRevision, type RouteBook }
  from '../moves';
import type { WarningEnvironment } from '../warnings';
import { decodeRecord, type DecodedRecord } from './decodeRecord';
import { refuseLibrary } from './libraryMessages';
import {
  getRecordRoute, recordKey, type LibraryDeck, type LibraryRecords, type LibraryRoute,
  type ReadLibrary, type RouteRecovery,
} from './records';
import { checkSavedBranches } from './savedBranches';

type RouteRecord = Extract<DecodedRecord, { kind: 'route' }>;
interface Reader {
  problems: Diagnostic[];
  decoded: Map<string, DecodedRecord>;
  preserved: Record<string, string>;
}

function readNodes(reader: Reader, route: RouteRecord, recovery: RouteRecovery) {
  const nodes: Record<NodeId, HistoryNode> = {};
  const partialNodes: (Partial<HistoryNode> & { id: NodeId })[] = [];
  for (const id of route.value.nodeIds) {
    const key = recordKey('node', route.id, id);
    const row = reader.decoded.get(key);
    const parts = row?.kind === 'node' ? row.value : undefined;
    const executable = parts?.executable;
    const historical = parts?.historical;
    if (executable?.ok && historical?.ok) {
      nodes[id] = { executable: executable.value, historical: historical.value };
      delete reader.preserved[key];
      continue;
    }
    partialNodes.push({ id, ...(executable?.ok && { executable: executable.value }),
      ...(historical?.ok && { historical: historical.value }) });
    if (!historical?.ok) {
      const failure = refuseLibrary('view-unavailable', ['records', key, 'historical']);
      reader.problems.push(failure.diagnostic);
      recovery.missingViews.add(id);
    }
    if (!executable?.ok) recovery.missingExecutables.add(id);
  }
  return { nodes, partialNodes };
}

function readRevisions(reader: Reader, route: RouteRecord, recovery: RouteRecovery) {
  const revisions: Record<string, BookRevision> = {};
  const { heads, revisionKeys, opening } = route.value;
  const required = new Set(revisionKeys);
  for (const [id, revision] of Object.entries(heads)) required.add(branchKey({ id, revision }));
  for (const key of required) {
    const address = recordKey('branch', route.id, key);
    const row = reader.decoded.get(address);
    if (row?.kind === 'branch' && row.value.branch.openingId === opening.id) {
      revisions[key] = row.value;
    } else {
      reader.problems.push(refuseLibrary('branch-unavailable', ['records', address]).diagnostic);
      recovery.revisionKeys.push(key);
    }
  }
  // 先端が空なら、アーカイブは手順を持つ版までさかのぼる。
  const visited = new Set<string>();
  let revision: string | undefined = heads[BASELINE_BRANCH_ID];
  while (revision !== undefined) {
    const key = branchKey({ id: BASELINE_BRANCH_ID, revision });
    const row: BookRevision | undefined = revisions[key];
    if (!row || row.branch.tip) break;
    if (visited.has(key)) {
      const address = recordKey('branch', route.id, key);
      reader.problems.push(refuseRecord('parent-cycle', ['records', address]).diagnostic);
      recovery.revisionKeys.push(key);
      delete revisions[key];
      break;
    }
    visited.add(key);
    revision = row.branch.previousRevision;
  }
  for (const key of Object.keys(revisions)) {
    delete reader.preserved[recordKey('branch', route.id, key)];
  }
  return revisions;
}

function readRoute(reader: Reader, header: RouteRecord, deck: DeckVersion): LibraryRoute {
  const { id } = header;
  const { title, cardIds, nodeIds, revisionKeys, baseline, saveFormatVersion, catalogEvidence,
    deckVersionId,
    held, replacementOwners, ...fields } = header.value;
  const recovery: RouteRecovery = {
    replacementOwners,
    revisionKeys: [], missingHeads: {}, cardIds: [], missingViews: new Set(),
    missingExecutables: new Set(), blocked: new Map(),
  };
  const cards = cardIds.flatMap(konamiId => {
    const key = recordKey('card', id, String(konamiId));
    const record = reader.decoded.get(key);
    if (record?.kind === 'card') {
      delete reader.preserved[key];
      return [record.value];
    }
    if (!Object.hasOwn(reader.preserved, key)) {
      reader.problems.push(refuseRecord('missing-entry', ['records', key], String(konamiId))
        .diagnostic);
    }
    recovery.cardIds.push(konamiId);
    return [];
  });
  const catalog = { cards, evidence: catalogEvidence ?? fields.evidence };
  const revisions = readRevisions(reader, header, recovery);
  // 読めない現行版の参照は、個別に理由を表示するときに使う。
  const heads = { ...fields.heads };
  const unavailable = Object.entries(heads).filter(([id, revision]) =>
    !revisions[branchKey({ id, revision })]);
  recovery.missingHeads = Object.fromEntries(unavailable);
  for (const [id] of unavailable) Reflect.deleteProperty(heads, id);
  const { nodes, partialNodes } = readNodes(reader, header, recovery);
  const book: RouteBook = { ...fields, heads, deck, nodes, revisions };
  const damage = { baseline, partialNodes, blocked: recovery.blocked,
    hasMissingBranchHeads: unavailable.some(([id]) => id !== BASELINE_BRANCH_ID),
    held: new Map(held.map(({ id, reason }) => [id, reason] as const)) };
  const route = { id, title, book: { ...book, damage }, catalog };
  checkSavedBranches(route, recovery, reader.problems);
  if (!recovery.revisionKeys.length && !recovery.cardIds.length && !partialNodes.length
    && !recovery.blocked.size) return { id, title, book, catalog };
  const refusal = refuseDamagedRoute(route.book)!;
  reader.problems.push({ ...refusal.diagnostic, path: ['records', recordKey('route', id)] });
  return { ...route, recovery };
}

function readRoutes(reader: Reader, decks: LibraryDeck[], versions: Map<string, DeckVersion>) {
  const available = new Set(decks.map(row => row.draft.deckId));
  const routes: LibraryRoute[] = [];
  for (const [key, row] of reader.decoded) {
    if (row.kind !== 'route') continue;
    const { opening, deckVersionId } = row.value;
    const versionId = deckVersionId ?? opening.deck.revision;
    const deck = versions.get(recordKey('deckVersion', opening.deck.deckId, versionId));
    if (!available.has(opening.deck.deckId)) {
      reader.problems.push(refuseLibrary('deck-unavailable', ['records', key]).diagnostic);
    } else if (!deck || opening.deck.revision !== deck.revision
      || !matchesRecord(opening.registeredDeck.entries, deck.entries)
      || opening.registeredDeck.registration !== deck.registration) {
      reader.problems.push(refuseLibrary('version-unavailable', ['records', key]).diagnostic);
    } else {
      routes.push(readRoute(reader, row, deck));
      delete reader.preserved[key];
    }
  }
  return routes;
}

/** 利用できる記録だけを正本に戻す。参照元を読めない記録も次の書き出しに残す。 */
export function readLibrary(records: LibraryRecords): ReadLibrary {
  const problems: Diagnostic[] = [];
  const decoded = new Map<string, DecodedRecord>();
  const preserved = { ...records };
  const decks: LibraryDeck[] = [];
  const environments: WarningEnvironment[] = [];
  const versions = new Map<string, DeckVersion>();
  const deckVersionIds = new Map<DeckVersion, string>();
  for (const [key, raw] of Object.entries(records)) {
    const result = decodeRecord(key, raw);
    if (!result.ok) {
      problems.push({ ...result.diagnostic, path: ['records', key, ...result.diagnostic.path
        .slice(result.diagnostic.path[0] === 'records' ? 2 : 0)] });
      continue;
    }
    const row = result.value;
    decoded.set(key, row);
    if (row.kind === 'node') {
      if (!row.value.executable.ok) problems.push(row.value.executable.diagnostic);
      if (!row.value.historical.ok) problems.push(row.value.historical.diagnostic);
    }
    if (row.kind === 'environment') environments.push(row.value);
    else if (row.kind === 'deck') decks.push({ ...row.value, revision: row.revision });
    else if (row.kind === 'deckVersion') {
      versions.set(key, row.value);
      deckVersionIds.set(row.value, row.id);
    } else continue;
    delete preserved[key];
  }
  for (const { warnings, draft } of decks) {
    if (warnings.environmentId !== null
      && !environments.some(row => row.id === warnings.environmentId)) {
      problems.push(refuseLibrary('environment-unavailable',
        ['records', recordKey('deck', draft.deckId), 'warnings']).diagnostic);
    }
  }
  const routes = readRoutes({ problems, decoded, preserved }, decks, versions);
  const lockedRoutes = new Map(routes.filter(row => row.book.damage).map(row => [row.id, row]));
  // 読み取り専用のルートは、索引や無傷の記録も含めて原文のまま保存する。
  if (lockedRoutes.size) {
    for (const [key, raw] of Object.entries(records)) {
      const id = getRecordRoute(key);
      if (id !== undefined && lockedRoutes.has(id)) preserved[key] = raw;
    }
  }
  return { decks, environments, deckVersions: [...versions.values()], deckVersionIds,
    routes, problems, preserved,
    ...(problems.length && { originals: records }), ...(lockedRoutes.size && { lockedRoutes }) };
}
