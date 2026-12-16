import { branchKey, type BranchId, type Catalog, type NodeId } from '../../core';
import { viewSavedRevision, type LibraryRoute, type SavedRejudgment } from '../../library';
import { viewerMessages as words } from './viewerMessages';

interface MoveName {
  position: number;
  text: string;
}

// 何手目の、どの表示の手か。表示を読めない手も、何手目かだけは示す。
function nameMoves(route: LibraryRoute, id: BranchId) {
  const names = new Map<NodeId, MoveName>();
  const history = viewSavedRevision(route, id);
  if (!history.ok) return names;
  // 表示部を読めない手も、版の手順の並びから何手目かを特定する。
  const actions = route.book.revisions[branchKey(history.value.branch)]?.actions ?? [];
  history.value.actions.forEach((group, index) => {
    group.forEach((part, offset) => {
      const nodeId = actions[index]?.[offset];
      const position = index + 1;
      if (part.ok) {
        names.set(part.value.nodeId, { position, text: words.move(position, part.value.summary) });
      } else if (nodeId) {
        names.set(nodeId, { position, text: words.unknownMoveAt(position) });
      }
    });
  });
  return names;
}

function nameCards(konamiIds: readonly number[], catalogs: readonly Catalog[]) {
  return konamiIds.map(konamiId => {
    for (const catalog of catalogs) {
      const card = catalog.cards.find(row => row.konamiId === konamiId);
      if (card) return card.name;
    }
    return words.cardId(konamiId);
  }).join('・');
}

/**
 * 今の判定で確かめ直した結果を、画面に出す文の一覧にする。手の行は何手目かの順に並べ、
 * 再生が止まる理由とカードデータの変化をその前後に置く。記録した判定そのものは変えない。
 */
export function listRejudgmentLines(route: LibraryRoute, id: BranchId, report: SavedRejudgment,
  current: Catalog) {
  const names = nameMoves(route, id);
  const rows: MoveName[] = [];
  function add(nodeId: NodeId, describe: (move: string) => string) {
    const name = names.get(nodeId);
    rows.push({ position: name?.position ?? Number.MAX_SAFE_INTEGER,
      text: describe(name?.text ?? words.unknownMove) });
  }
  for (const { nodeId, previous, current: now } of report.changed) {
    const before = previous.judgment.status;
    const after = now.judgment.status;
    add(nodeId, move => (before === after
      ? words.changedOperations(move, after) : words.changed(move, before, after)));
  }
  for (const { nodeId } of report.wordingOnly) add(nodeId, words.wordingOnly);
  for (const { nodeId } of report.awaitingRecheck) add(nodeId, words.awaiting);
  for (const manual of report.manual) {
    if (manual.status === 'now-verifiable') add(manual.nodeId, words.manualVerifiable);
  }
  const lines = rows.sort((a, b) => a.position - b.position).map(row => row.text);
  if (report.blockedAt) lines.unshift(words.blockedAt(report.blockedAt.reason));
  for (const kind of ['added', 'removed', 'changed'] as const) {
    const ids = report.cardChanges.filter(row => row.kind === kind).map(row => row.konamiId);
    if (ids.length) lines.push(words.cardChanges[kind](nameCards(ids, [current, route.catalog])));
  }
  return lines;
}
