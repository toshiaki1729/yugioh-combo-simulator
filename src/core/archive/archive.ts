import type { Evidence, RulesContext } from '../catalog/evidence';
import type { DeckReference, DeckVersion, Opening } from '../deck/deck';
import type { HistoryNode } from '../history/history';
import type { BranchId, NodeId } from '../identifiers';
import type { BaselineReference, Branch } from '../route/route';

/** 個々の手順を読む前に、必要な記録と比較元の版を特定する。 */
export interface ArchiveIndex {
  saveFormatVersion: string;
  context: RulesContext;
  decks: readonly DeckReference[];
  openingIds: readonly string[];
  nodeIds: readonly NodeId[];
  rootOpenings?: readonly { nodeId: NodeId; openingId: string }[];
  branches: readonly { id: BranchId; revision: string }[];
  baseline: BaselineReference;
}

/** 配列の各要素を個別に復号し、破損した枝以外の記録を開けるようにする。 */
export interface RouteArchive {
  index: ArchiveIndex;
  decks: readonly DeckVersion[];
  openings: readonly Opening[];
  branches: readonly Branch[];
  nodes: readonly HistoryNode[];
  evidence: readonly Evidence[];
}
