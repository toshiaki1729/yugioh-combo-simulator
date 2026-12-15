import {
  doc, getDoc, runTransaction, setLogLevel, type DocumentReference, type Firestore,
} from 'firebase/firestore/lite';
import { checkPublication } from '../library/publication';
import type { PendingChange } from '../library/store';
import type { LibraryRemote, PublishResult } from '../library/sync';
import { deletePayloads } from './firebasePayloads';
import { InvalidManifestError } from './firebaseRecords';
import {
  decodeGeneration, getSpace, readSnapshot, type Generation, type Snapshot, type Space,
} from './firebaseScopes';
import { buildStage, discardStage, stageChange, type Stage } from './firebaseStage';

const MAX_ATTEMPTS = 3;

function classifyFailure(error: unknown) {
  if (error instanceof InvalidManifestError) return 'damaged';
  if (error instanceof Error && 'code' in error) {
    if (error.code === 'permission-denied' || error.code === 'unauthenticated') return 'expired';
    if (error.code === 'resource-exhausted') return 'quota';
  }
  return 'offline';
}

function advanceHead(space: Space, receipt: DocumentReference, previous: Generation | undefined,
  stage: Stage, isActive: () => boolean) {
  return runTransaction(space.head.firestore, async transaction => {
    const accepted = await transaction.get(receipt);
    if (accepted.exists()) {
      return accepted.get('id') === stage.generation.id ? 'published' : 'duplicate';
    }
    const current = decodeGeneration((await transaction.get(space.head)).data());
    // 全基準版と参照先を調べた索引が、今も公開中の場合にだけ差し替える。
    if (current?.id !== previous?.id) return 'changed';
    if (!isActive()) return 'expired';
    for (const [key, head] of stage.heads) transaction.set(doc(space.heads, key), head);
    transaction.set(space.head, stage.generation);
    transaction.set(receipt, { id: stage.generation.id });
    return 'published';
  });
}

async function publishSnapshot(space: Space, snapshot: Snapshot, change: PendingChange,
  isActive: () => boolean, afterStage?: () => Promise<void>): Promise<PublishResult | undefined> {
  const receipt = doc(space.receipts, encodeURIComponent(change.id));
  const acknowledged = { kind: 'acknowledged', changeId: change.id } as const;
  if ((await getDoc(receipt)).exists()) return acknowledged;
  if (snapshot.orphan) return { kind: 'conflict' };
  const verdict = checkPublication(snapshot.image, change);
  if (verdict === 'conflict') return { kind: 'conflict' };
  if (verdict !== 'ok') return { kind: 'failed', code: verdict, definitive: true };
  if (!isActive()) return { kind: 'failed', code: 'expired', definitive: true };
  const stage = await buildStage(space, snapshot, change);
  if (!stage) return { kind: 'failed', code: 'quota', definitive: true };
  await stageChange(space, stage, afterStage);
  // 先頭の切り替えの応答が届かなければ、受領記録を照合するまで拒否とみなさない。
  let outcome;
  try {
    outcome = await advanceHead(space, receipt, snapshot.generation, stage, isActive);
  } catch (error) {
    return { kind: 'failed', code: classifyFailure(error) };
  }
  if (outcome === 'changed' || outcome === 'expired') {
    await discardStage(space, stage);
    if (outcome === 'expired') return { kind: 'failed', code: 'expired', definitive: true };
    return;
  }
  // 受領済みの変更は、不要な文書を取り除けなくても失敗に戻さない。
  try {
    if (outcome === 'duplicate') await discardStage(space, stage);
    else {
      await deletePayloads(space.records, stage.superseded);
      await deletePayloads(space.manifests, stage.oldPages);
    }
  } catch {
    return acknowledged;
  }
  return acknowledged;
}

/** 読み書きは常に開始時のアカウントに限定する。 */
export function createFirestoreRemote(database: Firestore, currentOwner: () => string | null,
  afterStage?: () => Promise<void>) {
  // 通信エラーのログにリクエストの本文を残さない。
  setLogLevel('silent');
  const expired = { kind: 'failed', code: 'expired' } as const;
  const busy = { kind: 'failed', code: 'offline' } as const;

  const read: NonNullable<LibraryRemote['read']> = async owner => {
    if (currentOwner() !== owner) return expired;
    const space = getSpace(database, owner);
    try {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const snapshot = await readSnapshot(space);
        if (currentOwner() !== owner) return expired;
        if (snapshot) return { kind: 'loaded', image: snapshot.image };
      }
      return busy;
    } catch (error) {
      return { kind: 'failed', code: classifyFailure(error) };
    }
  };

  const isAcknowledged: NonNullable<LibraryRemote['isAcknowledged']> = async (owner, id) => {
    if (currentOwner() !== owner) return expired;
    try {
      const receipt = doc(getSpace(database, owner).receipts, encodeURIComponent(id));
      const accepted = await getDoc(receipt);
      return currentOwner() === owner ? accepted.exists() : expired;
    } catch (error) {
      return { kind: 'failed', code: classifyFailure(error) };
    }
  };

  async function publish(owner: string, change: PendingChange): Promise<PublishResult> {
    const isActive = () => currentOwner() === owner;
    if (!isActive()) return { ...expired, definitive: true };
    const space = getSpace(database, owner);
    try {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const snapshot = await readSnapshot(space, change);
        if (!isActive()) return { ...expired, definitive: true };
        if (!snapshot) continue;
        const result = await publishSnapshot(space, snapshot, change, isActive, afterStage);
        if (!isActive() && result?.kind === 'acknowledged') return expired;
        if (result) return result;
        if (!isActive()) return { ...expired, definitive: true };
      }
      return { ...busy, definitive: true };
    } catch (error) {
      return { kind: 'failed', code: classifyFailure(error), definitive: true };
    }
  }

  return { read, publish, isAcknowledged } satisfies LibraryRemote;
}
