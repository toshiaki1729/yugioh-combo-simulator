import { queryResponseEligibility, type Catalog, type DecodeResult, type EffectDefinition,
  type GameState, type ResponseWindow } from '../core';
import type { CardLookup } from '../deck';
import { hasResponseTiming } from './effectCandidates';
import { describeRouteDiagnostic } from './board';
import { listBookResponsePoints, type BookResponsePoint } from './responsePoints';
import { getBookRevision, type BookBranchRef, type RouteBook } from './routeBook';

type Eligibility = ReturnType<typeof queryResponseEligibility>;

/** 各効果の根拠・不足情報と、そのカードで応答できるかどうかをまとめる。 */
export interface CardResponseAnswer {
  konamiId: number;
  kind: Eligibility['kind'] | 'manual-only';
  effects: Eligibility[];
}

/** 警戒するカードだけが印の根拠になる。 */
export interface WarnedResponsePoint extends BookResponsePoint {
  marked: boolean;
  cards: CardResponseAnswer[];
}

function evaluateCard(state: GameState, window: ResponseWindow, catalog: Catalog,
  konamiId: number, definitions: readonly EffectDefinition[]): CardResponseAnswer {
  const effects = definitions.map(effect =>
    queryResponseEligibility(state, window, effect, catalog, { player: 'opponent' }));
  let kind: CardResponseAnswer['kind'] = 'manual-only';
  if (effects.some(answer => answer.kind === 'can')) kind = 'can';
  else if (effects.some(answer => answer.kind === 'undecidable')) kind = 'undecidable';
  else if (effects.length) kind = 'cannot';
  return { konamiId, kind, effects };
}

/** 指定した枝の版を一度だけ再生し、各応答時点の盤面で警戒対象を判定する。 */
export function listWarnedResponsePoints(book: RouteBook, ref: BookBranchRef,
  warned: readonly number[], catalog: Catalog, getCard: CardLookup = () => undefined):
  DecodeResult<WarnedResponsePoint[]> {
  const warnings = [...new Set(warned)].map(konamiId => {
    const card = catalog.cards.find(row => row.konamiId === konamiId);
    return { konamiId, definitions: card?.effects.filter(hasResponseTiming) ?? [] };
  });
  const revision = getBookRevision(book, ref);
  if (!revision.ok) return revision;
  const actions = revision.value.actions.map(nodeIds => ({ nodeIds }));
  const history = { catalog, getCard, actions,
    nodes: revision.value.actions.flatMap(ids => ids.map(id => book.nodes[id]).filter(Boolean)) };
  const points: WarnedResponsePoint[] = [];
  const replay = listBookResponsePoints({ book, ref, session: { catalog, getCard } },
    (point, state) => {
      const cards = warnings.map(({ konamiId, definitions }) => {
        const answer = evaluateCard(state, state.window!, catalog, konamiId, definitions);
        const effects = answer.effects.map(effect => {
          if (effect.kind !== 'undecidable') return effect;
          let { reason } = effect;
          const missingFacts = effect.missingFacts.map(fact => {
            if (!fact.unnamedCardIds?.length) return fact;
            const described = describeRouteDiagnostic(history, state, fact);
            reason = reason.replace(fact.reason, described.reason);
            return described;
          });
          return { ...effect, reason, missingFacts };
        });
        return { ...answer, effects };
      });
      points.push({ ...point, cards, marked: cards.some(card => card.kind === 'can') });
    });
  return replay.ok ? { ok: true, value: points } : replay;
}

/** 分岐で求められた時点だけ、警戒対象に含まれない定義済みの応答も調べる。 */
export function queryUnwarnedResponses(state: GameState, window: ResponseWindow,
  catalog: Catalog, warned: readonly number[]): CardResponseAnswer[] {
  const excluded = new Set(warned);
  return catalog.cards.flatMap(card => {
    if (excluded.has(card.konamiId)) return [];
    const definitions = card.effects.filter(hasResponseTiming);
    return definitions.length ? [evaluateCard(state, window, catalog, card.konamiId, definitions)]
      : [];
  });
}
