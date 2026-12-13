import { startRouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from '../moves/scene';

export function paperScene(...args: Parameters<typeof scene>) {
  const route = scene(...args);
  const deck = { ...route.deck, context: { format: 'OCG' as const } };
  return valueOf(startRouteSession(deck, route.opening, route.catalog, route.getCard));
}
