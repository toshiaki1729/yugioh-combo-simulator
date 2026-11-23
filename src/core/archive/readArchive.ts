import { decodeEvidence } from '../catalog/decodeEvidence';
import type { Evidence } from '../catalog/evidence';
import { decodeDeckVersion, decodeOpening } from '../deck/decodeDeck';
import type { DeckVersion, Opening } from '../deck/deck';
import { isObject } from '../decoding/decoder';
import type { Decoder, DecodeResult, RecordPath } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import { readNodeParts } from '../history/decodeHistory';
import type { ExecutableNode, HistoricalView } from '../history/history';
import type { Diagnostic } from '../judgment/judgment';
import { decodeBranch } from '../route/decodeRoute';
import type { Branch } from '../route/route';
import type { ArchiveIndex, RouteArchive } from './archive';
import { branchKey, deckKey, decodeArchiveIndex } from './decodeIndex';
import { checkArchiveIndex, checkEvidenceReferences } from './checkArchiveIndex';
import { resolveDuplicates, resolveNodeIds } from './resolveIdentities';

/** 配列の位置を保ち、壊れた手順にも当時の閲覧用記録からアクセスできる。 */
export interface ReadArchive {
  index: ArchiveIndex;
  diagnostics: Diagnostic[];
  decks: DecodeResult<DeckVersion>[];
  openings: DecodeResult<Opening>[];
  branches: DecodeResult<Branch>[];
  evidence: DecodeResult<Evidence>[];
  nodes: { executable: DecodeResult<ExecutableNode>; historical: DecodeResult<HistoricalView>;
    ancestry?: Pick<ExecutableNode, 'id' | 'parentId'> }[];
}

function readEntries<T>(
  input: Record<string, unknown>, key: string, diagnostics: Diagnostic[],
  read: (entry: unknown, path: RecordPath) => T, path: RecordPath,
): T[] {
  const entries = input[key];
  const position = [...path, key];
  if (!Array.isArray(entries)) {
    diagnostics.push(fail('invalid-array', position).diagnostic);
    return [];
  }
  return Array.from(entries, (entry, i) => read(entry, [...position, i]));
}

function getValues<T>(results: DecodeResult<T>[]): T[] {
  return results.flatMap(result => result.ok ? [result.value] : []);
}

function readOpenings(
  input: Record<string, unknown>, decks: DecodeResult<DeckVersion>[], diagnostics: Diagnostic[],
  path: RecordPath,
) {
  const revisions = new Map(getValues(decks).map(deck => [deckKey(deck), deck]));
  const decode: Decoder<Opening> = (entry, position = []) => {
    const result = decodeOpening(entry, position);
    if (!result.ok) return result;
    const deck = revisions.get(deckKey(result.value.deck));
    if (deck) {
      const snapshot = result.value.registeredDeck;
      // 両方とも同じ項目順で復号済みなので、入力のオブジェクトのキー順には依存しない。
      if (deck.registration !== snapshot.registration ||
        JSON.stringify(deck.entries) !== JSON.stringify(snapshot.entries)) {
        return fail('registration-mismatch', [...position, 'registeredDeck']);
      }
    }
    return result;
  };
  const entries = readEntries(input, 'openings', diagnostics, decode, path);
  return resolveDuplicates(entries, value => value.id, i => [...path, 'openings', i, 'id']);
}

/** 索引の版を先に確認し、それ以降の破損は該当する記録の結果として返す。 */
export const readArchive: Decoder<ReadArchive> = (input, path = []) => {
  if (!isObject(input)) return fail('invalid-object', path);
  const index = decodeArchiveIndex(input.index, [...path, 'index']);
  if (!index.ok) return index;
  const diagnostics: Diagnostic[] = [];
  const decks = resolveDuplicates(readEntries(input, 'decks', diagnostics, decodeDeckVersion, path),
    deckKey, i => [...path, 'decks', i, 'revision']);
  const openings = readOpenings(input, decks, diagnostics, path);
  const { baseline } = index.value;
  const branchEntries = readEntries(input, 'branches', diagnostics, decodeBranch, path);
  const branches = resolveDuplicates(branchEntries, branchKey, i => [...path, 'branches', i, 'id'],
    branch => branchKey(branch) === branchKey(baseline) && branch.tip === baseline.tip);
  const sources = readEntries(input, 'evidence', diagnostics, decodeEvidence, path);
  const evidence = resolveDuplicates(sources, entry => entry.id,
    i => [...path, 'evidence', i, 'id']);
  const nodes = resolveNodeIds(readEntries(input, 'nodes', diagnostics, readNodeParts, path),
    index.value.nodeIds, [...path, 'nodes']);
  const value = { index: index.value, decks, openings, branches, evidence, nodes, diagnostics };
  const parts = nodes.flatMap(node => [node.executable, node.historical]);
  for (const entry of [...decks, ...openings, ...branches, ...evidence, ...parts]) {
    if (!entry.ok) diagnostics.push(entry.diagnostic);
  }
  if (Array.isArray(input.evidence)) {
    // 出典の本文が壊れていても、識別子を読めれば参照先は存在する。
    const evidenceIds = new Set<string>();
    for (const source of input.evidence) {
      if (isObject(source) && Object.hasOwn(source, 'id') && typeof source.id === 'string') {
        evidenceIds.add(source.id);
      }
    }
    checkEvidenceReferences(value, evidenceIds, path);
  }
  checkArchiveIndex(value, path);
  return { ok: true, value };
};

/** 完全なアーカイブが必要な呼び出し元向けに、同じ読み取り結果をまとめる。 */
export const decodeRouteArchive: Decoder<RouteArchive> = (input, path) => {
  const read = readArchive(input, path);
  if (!read.ok) return read;
  const { index, decks, openings, branches, nodes, evidence, diagnostics } = read.value;
  if (diagnostics.length) return { ok: false, diagnostic: diagnostics[0] };
  return { ok: true, value: {
    index, decks: getValues(decks), openings: getValues(openings), branches: getValues(branches),
    evidence: getValues(evidence), nodes: nodes.flatMap(({ executable, historical }) => {
      if (!executable.ok || !historical.ok) return [];
      return [{ executable: executable.value, historical: historical.value }];
    }),
  } };
};
