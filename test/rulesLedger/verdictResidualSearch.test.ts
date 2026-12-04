import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { makeVerdictProgram } from './verdictProgram';
import { compareResidualFiles, residualLimits, searchResidualFiles } from './verdictResidualSearch';
import { boundaryReasons } from './verdictBoundaries';
import { readVerdictProducers } from './verdictProducerInventory';
import residual from './verdictResiduals.json';
import handoff from './verdictHandoff.json';

it('reconciles the residual register with production files independently of the value-flow graph', () => {
  const files = searchResidualFiles(makeVerdictProgram(new Map()));
  expect(compareResidualFiles(residual.files, files)).toEqual([]);
  expect(files).toEqual(residual.files);
  expect(residual.sourceCommit).toBe(handoff.sourceCommit);
  const limits = { ...boundaryReasons, ...residualLimits };
  expect(residual.classes).toEqual(Object.fromEntries(Object.entries(limits).map(([key, limit]) =>
    [key, { owner: 'T110', limit, disposition: 'area-evidence-and-delta-review' }])));
  const shared: Record<string, string[]> = {};
  for (const [id, site] of readVerdictProducers()) if (site.semantic) (shared[site.file] ??= []).push(id);
  expect(shared).toEqual(residual.sharedSites);
  for (const site of residual.knownDecisions) {
    expect(files[site.file].sites[site.family]).toContain(site.position);
    expect(site.effect.trim()).not.toBe('');
  }
}, 90_000);

it('reports the policy change and new object, destructured, enum and rejection sites in changed files', () => {
  const file = 'src/core/history/checkSource.ts';
  const source = readFileSync(file, 'utf8');
  const old = "const materialGrant: Selector = { zones: ['material']";
  expect(source).toContain(old);
  const added = 'src/moves/residualExample.ts';
  const example = [
    'enum Codes { refused = "refused" }',
    'const policy = { allowed: false };',
    'function check({ allowed }: typeof policy) { return allowed; }',
    'function byFlag(flag: boolean) { return flag; }',
    'export function decide() {',
    '  if (!check(policy) && !byFlag(policy.allowed)) return Promise.reject({ code: Codes.refused });',
    '}',
  ].join('\n');
  const program = makeVerdictProgram(new Map([[file, source.replace(old, old.replace("'material'", "'graveyard'"))],
    [added, example]]));
  const files = searchResidualFiles(program, new Set([file, added]));
  const changes = compareResidualFiles({ [file]: residual.files[file] }, files);
  expect(changes).toEqual(expect.arrayContaining([
    `sharedFlow ${file} review`, `existing objectArgument ${file}:16:7`, `existing objectArgument ${file}:109:38`,
    `sharedFlow ${added} review`, `new enumCode ${added}:1:14`, `new enumCode ${added}:6:80`,
    `new objectArgument ${added}:2:7`, `new objectArgument ${added}:3:16`,
    `new objectArgument ${added}:6:14`, `new objectArgument ${added}:6:33`, `new rejectedPromise ${added}:6:57`,
  ]));
}, 90_000);
