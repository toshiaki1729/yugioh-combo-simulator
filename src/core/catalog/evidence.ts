/** レギュレーション名・適用日が分かる場合だけ保存する。 */
export interface RulesContext {
  format: 'MD' | 'OCG';
  list?: string;
  effectiveDate?: string;
  /** リスト名だけでは決まらない、保存時点のカードごとの枚数制限。 */
  copyLimits?: readonly { konamiId: number; maximum: number }[];
}

/** 公式資料と、その資料を特定の局面に当てはめた判断を区別する。 */
export type Evidence = {
  id: string;
  kind: 'cardText' | 'supplement' | 'officialQa' | 'application' | 'mdObservation';
  url: string;
  context: RulesContext;
  premises: readonly string[];
  isUnconfirmed: boolean;
  derivedFrom: readonly string[];
} & ({ capturedOn: string } | { sourceRevision: string });
