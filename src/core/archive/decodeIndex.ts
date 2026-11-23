import type { ArchiveIndex } from './archive';
import { decodeRulesContext } from '../catalog/decodeEvidence';
import { decodeDeckReference } from '../deck/decodeDeck';
import type { DeckReference } from '../deck/deck';
import type { Decoder } from '../decoding/decoder';
import { object, optional, readString, uniqueArray } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import { branchId, nodeId } from '../decoding/vocabulary';
import { decodeBaseline } from '../route/decodeRoute';

const SAVE_FORMAT_VERSION = '1';
const version: Decoder<string> = (input, path = []) => input === SAVE_FORMAT_VERSION
  ? { ok: true, value: input } : fail('unsupported-save-version', path, SAVE_FORMAT_VERSION);

function deckKey(deck: DeckReference) {
  return JSON.stringify([deck.deckId, deck.revision]);
}

function branchKey(branch: { id: string; revision: string }) {
  return JSON.stringify([branch.id, branch.revision]);
}

/** 対応する保存形式の版を確認してから、各記録の参照を読む。 */
const decodeArchiveIndex: Decoder<ArchiveIndex> = object({
  saveFormatVersion: version, context: decodeRulesContext,
  decks: uniqueArray(decodeDeckReference, deckKey, ['revision']),
  openingIds: uniqueArray(readString, id => id), nodeIds: uniqueArray(nodeId, id => id),
  branches: uniqueArray(object({ id: branchId, revision: readString }), branchKey, ['revision']),
  baseline: decodeBaseline,
  rootOpenings: optional(uniqueArray(object({ nodeId, openingId: readString }),
    entry => entry.nodeId, ['nodeId'])),
});

export { branchKey, deckKey, decodeArchiveIndex, SAVE_FORMAT_VERSION };
