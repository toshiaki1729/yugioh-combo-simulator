import {
  array, branchKey, decodeBaseline, decodeCardDefinition, decodeDeckVersion, decodeDiagnostic,
  decodeNodeId,
  isObject, literals, nullable, object, optional, readNodeParts, readPositive, readString,
  refuseRecord, SAVE_FORMAT_VERSION, uniqueArray, variants, type Decoder, type DecodeResult,
} from '../core';
import type { DeckDraft } from '../deck';
import { decodeWarningEnvironment, decodeDeckWarningSetting } from '../warnings';
import { bookHeaderFields, decodeBookEvidence, decodeBookRevision }
  from './bookCodec';
import { refuseLibrary } from './libraryMessages';
import { NODE_REVISION, parseRecordJson, readRecordKey, RECORD_VERSION } from './records';

// 入力途中の空欄は NaN。登録できない枚数も、入力値のまま開けるようにする。
const draftNumber: Decoder<number> = (input, path = []) => {
  if (typeof input === 'number' && Number.isFinite(input)) return { ok: true, value: input };
  if (input === '-0' || input === 'NaN' || input === 'Infinity' || input === '-Infinity') {
    return { ok: true, value: Number(input) };
  }
  return refuseLibrary('invalid-record', path);
};

const section = array(object({ konamiId: readPositive, copies: draftNumber }));
const draft: Decoder<DeckDraft> = object({
  deckId: readString, revision: readPositive, format: literals('MD', 'OCG'),
  registration: literals('full', 'partial'), partialMainSize: draftNumber,
  entries: object({ main: section, extra: section, side: section }),
  kindSlots: array(object({
    kind: literals('monster', 'spell', 'trap', 'spellTrap'), copies: draftNumber,
  })),
});

const header = object({
  title: readString, saveFormatVersion: literals(SAVE_FORMAT_VERSION), ...bookHeaderFields,
  deckVersionId: optional(readString),
  baseline: nullable(decodeBaseline), evidence: decodeBookEvidence,
  held: uniqueArray(object({ id: decodeNodeId, reason: decodeDiagnostic }), row => row.id),
  replacementOwners: uniqueArray(object({ evidenceId: readString, konamiId: readPositive }),
    row => row.evidenceId),
  catalogEvidence: optional(decodeBookEvidence),
  cardIds: uniqueArray(readPositive, id => id),
  nodeIds: uniqueArray(decodeNodeId, id => id),
  revisionKeys: uniqueArray(readString, key => key),
});

const decodeParts: Decoder<ReturnType<typeof readNodeParts>> = (input, path = []) => {
  if (!isObject(input)
    || Object.keys(input).some(key => key !== 'executable' && key !== 'historical')) {
    return refuseLibrary('invalid-record', path);
  }
  const parts = readNodeParts(input, path);
  return { ok: true, value: parts };
};

const decodeBody = variants('kind', {
  id: readString, recordVersion: literals(RECORD_VERSION), revision: readString,
}, {
  environment: { value: decodeWarningEnvironment },
  deck: { value: object({ name: readString, draft, warnings: decodeDeckWarningSetting }) },
  deckVersion: { value: decodeDeckVersion },
  route: { value: header },
  card: { value: decodeCardDefinition },
  branch: { value: decodeBookRevision },
  node: { value: decodeParts },
});

/** 手順だけは実行用・閲覧用の両方の復号結果を保つ。 */
export type DecodedRecord = Extract<ReturnType<typeof decodeBody>, { ok: true }>['value'];

function matchesIdentity(row: DecodedRecord, scope: string) {
  const { id, revision } = row;
  switch (row.kind) {
    case 'deck': return row.value.draft.deckId === id;
    case 'deckVersion': {
      if (row.value.deckId !== scope || row.value.revision !== revision) return false;
      if (id === revision) return true;
      const pair = parseRecordJson(id);
      return Array.isArray(pair) && pair.length === 2 && pair[0] === revision
        && typeof pair[1] === 'string';
    }
    case 'environment': return row.value.id === id && String(row.value.revision) === revision;
    case 'branch': return branchKey(row.value.branch) === id
      && row.value.branch.revision === revision;
    case 'card': return String(row.value.konamiId) === id && row.value.revision === revision;
    case 'route': return row.value.saveRevision === revision;
    case 'node': return decodeNodeId(id).ok && revision === NODE_REVISION;
  }
}

/** 参照先を別の記録で置き換えないよう、保存先と本文の識別子を照合する。 */
export function decodeRecord(key: string, raw: string): DecodeResult<DecodedRecord> {
  const address = readRecordKey(key);
  const path = ['records', key];
  if (!address) return refuseLibrary('invalid-record', path);
  const result = decodeBody(parseRecordJson(raw), path);
  if (!result.ok) return result;
  const row = result.value;
  if (row.kind !== address.kind || row.id !== address.id || !matchesIdentity(row, address.scope)) {
    return refuseLibrary('record-id-mismatch', path);
  }
  if (row.kind === 'node') {
    const { executable, historical } = row.value;
    if (executable.ok && executable.value.id !== row.id) {
      row.value.executable = refuseRecord('node-id-mismatch', [...path, 'executable']);
    }
    if (historical.ok && historical.value.nodeId !== row.id) {
      row.value.historical = refuseRecord('node-id-mismatch', [...path, 'historical']);
    }
  }
  return result;
}
