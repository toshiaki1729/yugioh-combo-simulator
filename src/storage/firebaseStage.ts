import { doc } from 'firebase/firestore/lite';
import { exportLibrary, MAX_EXPORT_BYTES } from '../library/envelope';
import { getDependencies } from '../library/publication';
import { getScope } from '../library/records';
import type { PendingChange } from '../library/store';
import { EXPORT_METADATA_BYTES } from '../library/storeChanges';
import { deletePayloads, verifyPayloads, writePayloads } from './firebasePayloads';
import { InvalidManifestError, listPages, prepareStage, type Manifest } from './firebaseRecords';
import {
  getManifestDigest, getScopeId, type ScopeHead, type Snapshot, type Space,
} from './firebaseScopes';

function getEmptySize() {
  const metadata = { exportedAt: '', appVersion: ' '.repeat(EXPORT_METADATA_BYTES) };
  const empty = exportLibrary({}, metadata);
  if (!empty.ok) throw new Error(empty.diagnostic.code);
  return new TextEncoder().encode(empty.value).length;
}

// 各項目の後ろに区切りを 1 文字ずつ数え、最後の 1 文字だけ差し引く。
const MAX_CONTENT_BYTES = MAX_EXPORT_BYTES - getEmptySize() + 1;

function measureScope(manifest: Manifest, snapshot: Snapshot, staged: Map<string, string>) {
  const encoder = new TextEncoder();
  let bytes = 0;
  for (const [key, { documentId }] of manifest) {
    if (!documentId) continue;
    const value = staged.get(documentId) ?? snapshot.image.records[key];
    if (value === undefined) continue;
    bytes += encoder.encode(JSON.stringify({ [key]: value })).length - 1;
  }
  return bytes;
}

function groupEntries(change: PendingChange) {
  const groups = new Map<string, PendingChange['entries'][number][]>();
  for (const entry of change.entries) {
    const scope = getScope(entry.key);
    const group = groups.get(scope) ?? [];
    group.push(entry);
    groups.set(scope, group);
  }
  return groups;
}

/** 変更したルートと単独の記録ごとに新しい索引を作る。ほかの先頭は動かさない。 */
export async function buildStage(space: Space, snapshot: Snapshot, change: PendingChange) {
  const createId = () => doc(space.records).id;
  const heads = new Map<string, ScopeHead>();
  const pages = new Map<string, string>();
  const records = new Map<string, string>();
  const superseded: string[] = [];
  const oldPages: string[] = [];
  let count = snapshot.generation?.count ?? 0;
  let bytes = snapshot.generation?.bytes ?? 0;
  for (const [scope, entries] of groupEntries(change)) {
    const address = await getScopeId(scope);
    const previous = snapshot.heads.get(address);
    if (!previous) count++;
    const existing = snapshot.manifests.get(address) ?? new Map();
    const stage = prepareStage(existing, entries, createId, change.id, change.guards);
    const size = measureScope(stage.manifest, snapshot, stage.records);
    bytes += size - (previous?.bytes ?? 0);
    const header = entries.find(row => row.key === scope);
    let parents = previous?.parents ?? [];
    if (header) {
      const keys = header.value === null ? [] : getDependencies(scope, { [scope]: header.value });
      parents = await Promise.all(keys.map(getScopeId));
    }
    const digest = await getManifestDigest(address, parents, [...stage.pages.values()]);
    heads.set(address, { ...stage.head, bytes: size, parents, digest });
    for (const [key, value] of stage.pages) pages.set(key, value);
    for (const [key, value] of stage.records) records.set(key, value);
    superseded.push(...stage.superseded);
    oldPages.push(...listPages(previous));
  }
  if (bytes < 0) throw new InvalidManifestError();
  if (bytes > MAX_CONTENT_BYTES) return;
  const generation = { id: createId(), count, bytes };
  return { heads, generation, records, pages, superseded, oldPages };
}

/** 公開前に検査する文書と、公開後に削除する旧版の文書。 */
export type Stage = NonNullable<Awaited<ReturnType<typeof buildStage>>>;

/** 採用されなかった試行で新規作成した文書だけを取り除く。 */
export async function discardStage(space: Space, stage: Stage) {
  await deletePayloads(space.records, [...stage.records.keys()]);
  await deletePayloads(space.manifests, [...stage.pages.keys()]);
}

/** すべての本文と索引の照合を終えてから先頭を切り替える。 */
export async function stageChange(space: Space, stage: Stage, afterStage?: () => Promise<void>) {
  try {
    await writePayloads(space.records, stage.records);
    await writePayloads(space.manifests, stage.pages);
    await afterStage?.();
    await verifyPayloads(space.records, stage.records);
    await verifyPayloads(space.manifests, stage.pages);
  } catch (error) {
    await discardStage(space, stage);
    throw error;
  }
}
