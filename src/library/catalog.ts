import { branchKey, getKnownCardName, matchesRecord, rejudgeBranch, type BranchId,
  type BranchRejudgment, type CardDefinition, type Catalog, type DecodeResult } from '../core';
import type { CardLookup } from '../deck';
import { getBoardCardName, rejudgeBookRevision, type BookBranchRef } from '../moves';
import { readBookArchive } from '../moves/bookArchive';
import { listReplacementOwners, listRevisionCards } from './catalogCards';
import { refuseLibrary } from './libraryMessages';
import { recordKey, type LibraryRoute } from './records';
import { getSavedRevision } from './savedBranches';

/** 手の判定が変わらなくても、当時と異なるカードの基礎情報は区別する。 */
export interface SavedRejudgment extends BranchRejudgment {
  cardChanges: { konamiId: number; kind: 'added' | 'removed' | 'changed' }[];
}

// データの再生成だけで版が変わる。効果の変更は手ごとの再判定で調べる。
function getCardFacts(card: CardDefinition) {
  const { revision, evidenceIds, effects, previousEffects, ...facts } = card;
  return facts;
}

/** 保存時の定義を現行の判定に混ぜず、選んだ枝に関係するカードだけを比較する。 */
export function rejudgeSavedRevision(route: LibraryRoute, target: BranchId | BookBranchRef,
  current: Catalog, getCard: CardLookup = () => undefined): DecodeResult<SavedRejudgment> {
  const { book, catalog, recovery } = route;
  const revision = getSavedRevision(route, target);
  if (!revision.ok) return revision;
  if (recovery) {
    const blocked = recovery.blocked.get(branchKey(revision.value.branch));
    if (blocked) return { ok: false, diagnostic: blocked };
    const missing = revision.value.actions.flat().find(id => recovery.missingViews.has(id));
    if (missing) {
      return refuseLibrary('view-unavailable', ['records', recordKey('node', route.id, missing)]);
    }
  }
  const { branch } = revision.value;
  function recheck() {
    if (!branch.tip) return rejudgeBookRevision(book, target, current);
    const archive = readBookArchive(book);
    if (!archive.ok) return archive;
    return rejudgeBranch(archive.value, branch, current, identity => {
      if (identity.kind === 'known') {
        const name = getKnownCardName(current, identity.konamiId);
        if (name) return name;
      }
      return getBoardCardName({ catalog, getCard }, identity);
    });
  }
  const report = recheck();
  if (!report.ok) return report;
  const before = new Map(catalog.cards.map(card => [card.konamiId, card]));
  const after = new Map(current.cards.map(card => [card.konamiId, card]));
  const cardChanges: SavedRejudgment['cardChanges'] = [];
  const owners = recovery?.replacementOwners ?? listReplacementOwners(catalog);
  for (const konamiId of listRevisionCards(book, revision.value, owners)) {
    const prior = before.get(konamiId);
    const latest = after.get(konamiId);
    if (!prior && latest) cardChanges.push({ konamiId, kind: 'added' });
    if (prior && !latest) cardChanges.push({ konamiId, kind: 'removed' });
    if (prior && latest && !matchesRecord(getCardFacts(prior), getCardFacts(latest))) {
      cardChanges.push({ konamiId, kind: 'changed' });
    }
  }
  return { ok: true, value: { ...report.value, cardChanges } };
}
