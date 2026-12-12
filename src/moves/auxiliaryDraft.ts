import type { ClauseOutcome, EffectDefinition, GameState, LocatedCard } from '../core';
import { walkClauses } from './clauseDraft';
import { describeClause, describeDraftOptions } from './draftOptions';
import { cardCandidate, locate, pick } from './draftQuestions';
import type { DraftCandidate, DraftDiagnostic, Walk } from './draftTypes';
import { pinEffect, type EffectFrame } from './effectCandidates';
import { moveMessages } from './moveMessages';

/** 他の定義の選択や依存関係は独立させ、操作した盤面だけを呼び出し元と共有する。 */
export function* walkRelatedClauses(frame: Pick<EffectFrame, 'session' | 'state' | 'actor'
  | 'phase' | 'step' | 'identityPremises' | 'selectedInstances' | 'operations' | 'searchCards'
  | 'auxiliary' | 'manual' | 'activationPoint'>,
  definition: EffectDefinition, source: LocatedCard): Walk<ClauseOutcome[]> {
  const child: EffectFrame = { ...frame, effect: definition, source, link: undefined,
    legend: {}, choices: [], activation: [], preceding: [],
    get state() { return frame.state; }, set state(value) { frame.state = value; } };
  const pin = pinEffect(definition);
  const outcomes = yield* walkClauses(child);
  return outcomes.map(row => ({ ...row, effect: row.effect ?? pin }));
}

/** 召喚する個体の定義から、素材などの確認を召喚の直前に記録する。 */
export function* includeSummonCheck(frame: EffectFrame, card: GameState['cards'][number]):
  Walk<void> {
  const { identity } = card;
  if (frame.phase !== 'resolution' || identity.kind !== 'known') return;
  const definition = frame.session.catalog.cards.find(row => row.konamiId === identity.konamiId);
  const included = frame.auxiliary ??= new Set();
  const candidates = [];
  for (const effect of definition?.effects ?? []) {
    if (effect.domain !== 'procedure' || effect.timing.opportunity !== 'continuous'
      || included.has(effect)) continue;
    const entries = effect.clauses.filter(entry => entry.phase === frame.phase);
    if (!entries.length) continue;
    const options: DraftCandidate[] = [];
    let diagnostic: DraftDiagnostic | undefined;
    for (const choice of entries.flatMap(entry => entry.choices)) {
      if (choice.kind !== 'option') continue;
      const result = describeDraftOptions(effect, choice);
      if (result.ok) options.push(...result.value);
      else diagnostic ??= result.diagnostic;
    }
    const pin = pinEffect(effect);
    const description = entries.map(entry => ({ ...describeClause(entry),
      ...(entry.sourceText && { sourceText: entry.sourceText }) }));
    candidates.push({ ...cardCandidate(frame, card), id: JSON.stringify(pin), definition: effect,
      effect: pin, effectLabel: pin.printedLabel ?? undefined, description, options, diagnostic,
      conditions: effect.conditions });
  }
  if (!candidates.length) return;
  const [selected] = yield* pick(frame, 'auxiliaryEffect', candidates, 0, 1,
    moveMessages.auxiliaryEffect);
  if (!selected) return;
  included.add(selected.definition);
  const outcomes = yield* walkRelatedClauses(frame, selected.definition, locate(card));
  frame.clause!.before.push(...outcomes);
}
