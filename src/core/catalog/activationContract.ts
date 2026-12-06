import type { Condition, Selector } from './definitions';

/** 発動時に確かめる処理の個体を、選択またはコストの節に結び付ける。 */
export type ActivationBinding =
  | { kind: 'target'; clauseKey: string; choiceKey: string }
  | { kind: 'payment'; clauseKey: string };

/** 発動前または支払い後の盤面で、発動に必要な処理と条件を確認する。 */
export type ActivationRequirement = (
  | { kind: 'none' }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'condition'; condition: Condition }
  | { kind: 'process'; clauseKey: string; binding?: ActivationBinding | { kind: 'unbound' } }
  | { kind: 'processGroup'; order: 'ordered' | 'simultaneous'; clauseKeys: readonly string[] }
  | { kind: 'distinctProcesses'; clauseKeys: readonly string[] }
  | { kind: 'distinctNames'; selector: Selector;
      minimum: number | Extract<ActivationBinding, { kind: 'target' }> }
  | { kind: 'freeMonsterZones'; minimum: number; side: 'actor' | 'other' }
  | { kind: 'unrestricted'; clauseKey: string }
  | { kind: 'all' | 'any'; requirements: readonly ActivationRequirement[] }
  | { kind: 'option'; clauseKey: string; choiceKey: string;
      options: Readonly<Record<string, ActivationRequirement>> }
  | { kind: 'if'; test: ActivationRequirement; then: ActivationRequirement;
      otherwise: ActivationRequirement }
) & { at?: 'beforeCosts' | 'afterCosts' };

/** 強制・任意の区別と、発動時に求める適用可能性の根拠。 */
export interface ActivationContract {
  obligation: 'mandatory' | 'optional';
  requirement: ActivationRequirement;
  evidenceIds: readonly string[];
}

