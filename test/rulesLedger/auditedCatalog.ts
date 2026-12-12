import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';
import { valueOf } from '../core/helpers/branchRoute';

// T86・T87 の目録は試行用に追加したカードを含まない。
export const auditedCatalog = valueOf(loadAuthoredCatalog(import.meta.glob([
  '/data/catalog/*.json', '!/data/catalog/trial-cards.json', '!/data/catalog/hand-traps.json',
], { eager: true, import: 'default' })));
