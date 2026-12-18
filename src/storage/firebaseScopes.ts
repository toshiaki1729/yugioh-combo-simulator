import {
  collection, doc, documentId, getDoc, getDocs, query, where, type Firestore,
} from 'firebase/firestore/lite';
import { getDependencies } from '../library/publication';
import { getScope, readRecordKey, recordKey } from '../library/records';
import type { PendingChange } from '../library/store';
import { READ_BATCH, readPayloads } from './firebasePayloads';
import {
  collectImage, decodeManifest, InvalidManifestError, isDocumentId, listPages, type Head,
  type Manifest,
} from './firebaseRecords';

/** 所有者の公開世代と合計だけを持ち、各ルートの先頭は個別に取得する。 */
export interface Generation {
  id: string;
  bytes: number;
  count: number;
}

/** 各ルートと単独の記録の先頭。参照先の削除時には parents から逆引きする。 */
export interface ScopeHead extends Head {
  parents: string[];
  bytes: number;
  digest: string;
}

/** 読み込み中にログイン状態が変わっても参照先は切り替えない。 */
export function getSpace(database: Firestore, owner: string) {
  const root = doc(database, 'users', owner);
  return {
    head: doc(root, 'state', 'head'),
    heads: collection(root, 'heads'),
    records: collection(root, 'records'),
    manifests: collection(root, 'manifests'),
    receipts: collection(root, 'receipts'),
  };
}

/** 1 人分の保存先。 */
export type Space = ReturnType<typeof getSpace>;

async function getDigest(value: string) {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** 記録キーは文書 ID の長さや文字種の制限を超え得る。原文は索引に残す。 */
export function getScopeId(key: string) {
  return getDigest(getScope(key));
}

/** 本文を失った場合も索引の行の欠落や参照先の変化を検出する。 */
export function getManifestDigest(address: string, parents: string[], pages: string[]) {
  return getDigest(JSON.stringify([address, parents, pages]));
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** 初回以外は、保存形式を判別できなければ更新を拒む。 */
export function decodeGeneration(data?: Record<string, unknown>): Generation | undefined {
  if (!data) return;
  const { id, count, bytes } = data;
  if (!isDocumentId(id) || !isCount(count) || !isCount(bytes)) throw new InvalidManifestError();
  return { id, count, bytes };
}

function decodeScope(data: Record<string, unknown>): ScopeHead {
  const { id, pages, parents, bytes, digest } = data;
  if (!isDocumentId(id) || !isDocumentId(digest) || !isCount(pages) || !pages || !isCount(bytes)
    || !Array.isArray(parents) || !parents.every(isDocumentId)) throw new InvalidManifestError();
  return { id, pages, parents, bytes, digest };
}

async function getPublicationScopes(change: PendingChange) {
  const wanted = new Set(change.entries.map(row => getScope(row.key)));
  for (const entry of change.dependencies ?? []) wanted.add(entry.key);
  for (const { key, value } of change.entries) {
    if (value === null) continue;
    for (const parent of getDependencies(key, { [key]: value })) wanted.add(parent);
  }
  return new Set(await Promise.all([...wanted].map(getScopeId)));
}

async function readHeads(space: Space, queue?: Set<string>) {
  const heads = new Map<string, ScopeHead>();
  if (!queue) {
    const all = await getDocs(space.heads);
    for (const row of all.docs) heads.set(row.id, decodeScope(row.data()));
    return heads;
  }
  const ids = [...queue];
  for (let index = 0; index < ids.length;) {
    const group = ids.slice(index, index + READ_BATCH);
    index += group.length;
    const rows = await getDocs(query(space.heads, where(documentId(), 'in', group)));
    for (const row of rows.docs) {
      const head = decodeScope(row.data());
      heads.set(row.id, head);
      const additional = head.parents.filter(parent => !queue.has(parent));
      for (const parent of additional) queue.add(parent);
      ids.push(...additional);
    }
  }
  return heads;
}

// 記録の参照元をすべて読む代わりに、今回更新しない参照元が残っているかだけ確かめる。
async function hasOtherChildren(space: Space, change: PendingChange, removed: string[]) {
  const ids = await Promise.all(removed.map(getScopeId));
  const scopes = new Set(change.entries.map(row => getScope(row.key)));
  const changed = new Set(await Promise.all([...scopes].map(getScopeId)));
  for (let index = 0; index < ids.length; index += READ_BATCH) {
    const group = ids.slice(index, index + READ_BATCH);
    const condition = where('parents', 'array-contains-any', group);
    const queryResult = await getDocs(query(space.heads, condition));
    if (queryResult.docs.some(row => !changed.has(row.id))) return true;
  }
  return false;
}

function hasValidParents(key: string, parents: string[]) {
  const address = readRecordKey(key)!;
  const [first, second] = parents;
  switch (address.kind) {
    case 'environment': return parents.length === 0;
    case 'deck': return !parents.length || (parents.length === 1
      && readRecordKey(first)?.kind === 'environment');
    case 'deckVersion': return parents.length === 1 && first === recordKey('deck', address.scope);
    case 'route': {
      const pin = readRecordKey(second);
      return parents.length === 2 && pin?.kind === 'deckVersion'
        && first === recordKey('deck', pin.scope);
    }
    default: return false;
  }
}

// 本文の有無にかかわらず、索引の記録キーと参照先だけで削除範囲を確定できるようにする。
async function readParents(heads: Map<string, ScopeHead>, manifests: Map<string, Manifest>) {
  const live = new Map<string, string>();
  const documents = new Set<string>();
  for (const [address, manifest] of manifests) {
    const [first] = manifest.keys();
    const scope = getScope(first);
    const header = manifest.get(scope);
    if (!header || await getScopeId(scope) !== address) throw new InvalidManifestError();
    for (const [key, { documentId }] of manifest) {
      if (getScope(key) !== scope) throw new InvalidManifestError();
      if (documentId === null) continue;
      if (documents.has(documentId) || !header.documentId) throw new InvalidManifestError();
      documents.add(documentId);
    }
    if (header.documentId) live.set(address, scope);
    else if (heads.get(address)!.parents.length) throw new InvalidManifestError();
  }
  const parents: Record<string, string[]> = {};
  for (const [address, scope] of live) {
    const keys = heads.get(address)!.parents.map(id => {
      const parent = live.get(id);
      if (!parent) throw new InvalidManifestError();
      return parent;
    });
    if (!hasValidParents(scope, keys)) throw new InvalidManifestError();
    parents[scope] = keys;
  }
  return parents;
}

/** 項目を削除する前は全索引で文書の重複を調べ、本文は対象と参照先だけを取得する。 */
export async function readSnapshot(space: Space, change?: PendingChange) {
  const generation = decodeGeneration((await getDoc(space.head)).data());
  const selected = change && await getPublicationScopes(change);
  const removed = change?.entries.filter(row => row.value === null && getScope(row.key) === row.key)
    .map(row => row.key) ?? [];
  const heads = await readHeads(space, removed.length ? undefined : selected);
  if (removed.length && selected) {
    for (const address of selected) {
      for (const parent of heads.get(address)?.parents ?? []) selected.add(parent);
    }
  }
  const ids = [...heads.values()].flatMap(listPages);
  const pages = await readPayloads(space.manifests, ids);
  const manifests = new Map<string, Manifest>();
  const manifest: Manifest = new Map();
  for (const [address, head] of heads) {
    const keys = listPages(head);
    if (keys.some(key => !pages.has(key))) continue;
    const digest = await getManifestDigest(address, head.parents, keys.map(key => pages.get(key)!));
    if (digest !== head.digest) throw new InvalidManifestError();
    const part = decodeManifest(keys, pages);
    manifests.set(address, part);
    if (selected && !selected.has(address)) continue;
    for (const [key, row] of part) manifest.set(key, row);
  }
  const documents = [...manifest.values()].flatMap(row => row.documentId ?? []);
  const records = await readPayloads(space.records, documents);
  const orphan = change && removed.length > 0 && await hasOtherChildren(space, change, removed);
  if (decodeGeneration((await getDoc(space.head)).data())?.id !== generation?.id) return;
  const count = generation?.count ?? 0;
  const partial = change && !removed.length;
  if (manifests.size !== heads.size || (partial ? heads.size > count : heads.size !== count)) {
    throw new InvalidManifestError();
  }
  // 公開済みの記録の索引は削除後も残る。基準版があるのに索引にないなら照合できない。
  if (change?.entries.some(row => row.value === null && row.baseRevision !== null
    && !manifest.has(row.key))) {
    throw new InvalidManifestError();
  }
  const parents = await readParents(heads, manifests);
  const image = { ...collectImage(manifest, records), parents };
  return { generation, heads, manifests, orphan, image };
}

/** 同一の公開世代で読み終えた記録。 */
export type Snapshot = NonNullable<Awaited<ReturnType<typeof readSnapshot>>>;
