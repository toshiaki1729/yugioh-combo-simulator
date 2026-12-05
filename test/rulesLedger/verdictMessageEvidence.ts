const nodeUnknown = [
  'choice-not-recorded', 'definition-ambiguous', 'definition-missing', 'permission-zone-unknown',
  'set-turn-unknown', 'target-occurrence-unknown', 'trap-hand-method-unknown',
];
const nodeUnsupported = [
  'binding-unsupported', 'description-needs-manual', 'manual-required',
  'permission-condition-manual', 'premise-unsupported',
];
const nodeUnmet = [
  'declaration-repeated', 'effect-timing-invalid', 'hand-activation-placement',
  'permission-condition-unmet', 'response-originals-refused', 'response-source-invalid',
  'set-turn-invalid',
  'target-occurrence-mismatch', 'trap-hand-method-excluded', 'usage-limit-reached',
];
const operationUnknown = [
  'card-owner-unknown', 'deck-choice-origin-unknown', 'deck-selection-unknown', 'deck-size-unknown',
  'extra-deck-type-unknown', 'hand-choice-origin-unknown', 'hand-selection-unknown',
  'layout-history-unknown', 'material-host-type-unknown', 'monster-treatment-unconfirmed',
  'observation-missing', 'pendulum-type-unknown', 'placement-selector-unknown',
  'replacement-evidence-missing', 'selector-fact-unknown', 'summon-type-unknown',
];
const operationUnsupported = ['field-entry-unsupported', 'operation-unsupported', 'replacement-not-evaluated'];
const operationUnmet = [
  'reserved-hand-choice', 'reserved-hand-cost', 'reserved-summon-material',
  'restriction-violated', 'selector-mismatch', 'declaration-name-replaced',
];

export function expectedFailureStatus(family: 'node' | 'operation', code: string) {
  const [unknown, unsupported, unmet] = family === 'node'
    ? [nodeUnknown, nodeUnsupported, nodeUnmet] : [operationUnknown, operationUnsupported, operationUnmet];
  if (unknown.includes(code)) return '情報不足';
  if (unsupported.includes(code)) return '自動判定未対応';
  if (unmet.includes(code)) return '条件を満たさない';
  return 'ルール上不可能';
}
