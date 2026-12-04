const binding = new Set([
  'bindClauses.ts', 'applyClauses.ts', 'applyPremises.ts', 'bindFieldEntries.ts',
  'bindingReferences.ts', 'activationConditions.ts', 'activationTargets.ts',
  'evaluateConditions.ts', 'permissionConditions.ts',
]);
const owners = ['T111', 'T112', 'T113', 'T115', 'T116', 'T117'];
const successDispositions = new Set(['value', 'accepted', 'unchecked', 'administrative']);
const residualFamilies = [
  'opaque', 'dispatch', 'dynamicWrite', 'mutableAlias', 'getterDispatch', 'opaqueThrow',
  'objectArgument', 'enumCode', 'rejectedPromise', 'sharedFlow',
];

/** 個別の診断か公開結果を決める最も近い箇所で種類の担当を決める。 */
export function getVerdictKindOwner(decisionFile, decidingCallFile) {
  const file = decidingCallFile ?? decisionFile;
  if (file.startsWith('src/core/history/')) {
    return binding.has(file.slice('src/core/history/'.length)) ? 'T111' : 'T115';
  }
  if (file.startsWith('src/core/operations/')) return 'T112';
  if (/^src\/core\/(archive|route)\//u.test(file)) return 'T113';
  if (/^src\/core\/(decoding|state|catalog|judgment)\//u.test(file)) return 'T116';
  return 'T117';
}

function outcomeKey(value = {}) {
  const { channel, disposition, code, status, codeFrom } = value;
  return JSON.stringify([channel, disposition, code ?? null, status ?? null, codeFrom ?? null]);
}

function checkEvidence(rows, findings, retained, errors) {
  const evidence = new Map();
  for (const entry of retained) {
    const row = rows.get(entry.row);
    if (!row || (entry.retained !== false && row.scope === 'unclassified')) {
      errors.push(`verdict-evidence-row: ${entry.row}`);
    }
    for (const test of entry.tests) {
      if (!row?.tests.some(o => o.title === test.title && o.file === test.file)) {
        errors.push(`verdict-evidence-lost: ${entry.row} -> ${test.title}`);
      }
    }
    for (const id of entry.findings) {
      if (!findings.some(f => f.id === id && f.rowIds.includes(entry.row))) {
        errors.push(`verdict-evidence-finding: ${entry.row} -> ${id}`);
      }
    }
    evidence.set(entry.row, entry);
  }
  return evidence;
}

function checkLinks(kind, rows, evidence, findings, errors) {
  const file = id => rows.get(id)?.locations[0]?.split('#')[0];
  const deciding = file(kind.decisionRow);
  if (!deciding || (kind.callRow && !file(kind.callRow))) {
    errors.push(`kind-row: ${kind.id}`);
  } else if (kind.owner !== getVerdictKindOwner(deciding, file(kind.callRow))) {
    errors.push(`kind-owner: ${kind.id}`);
  }
  for (const id of [...(kind.deciderRows ?? []), ...(kind.sourceRows ?? [])]) {
    if (!rows.has(id)) errors.push(`kind-decider: ${kind.id} -> ${id}`);
  }
  for (const link of kind.relatedEvidence ?? []) {
    if (!evidence.get(link.row)?.tests[link.test]) errors.push(`kind-related-evidence: ${kind.id}`);
  }
  for (const link of kind.coverage) {
    const entry = evidence.get(link.row);
    const credited = [kind.decisionRow, kind.callRow, ...(kind.deciderRows ?? [])];
    if (!credited.includes(link.row)) errors.push(`kind-citation-row: ${kind.id} -> ${link.row}`);
    if (!entry?.tests[link.test] || !link.caller || !link.mode || !link.evaluator) {
      errors.push(`kind-citation: ${kind.id} -> ${link.row}`);
    }
    if (outcomeKey(kind.outcome) !== outcomeKey(link.outcome)) {
      errors.push(`kind-citation-outcome: ${kind.id}`);
    }
  }
  for (const id of kind.findings ?? []) {
    if (!findings.some(f => f.id === id && f.rowIds.some(row =>
      row === kind.callRow || row === kind.decisionRow))) errors.push(`kind-finding: ${kind.id}`);
  }
  if (kind.scope !== 'unclassified' && (!kind.classification || !kind.recording || !kind.callers
    || (!kind.coverage.length && !kind.findings?.length))) errors.push(`kind-evidence: ${kind.id}`);
}

function checkAssignments(deferred, assignments, errors) {
  const assigned = new Set();
  for (const owner of owners) {
    if (!assignments[owner].length && [...deferred.values()].includes(owner)) {
      errors.push(`verdict-handoff-owner-empty: ${owner}`);
    }
    for (const id of assignments[owner]) {
      if (assigned.has(id)) errors.push(`verdict-handoff-duplicate: ${id}`);
      if (!deferred.has(id)) errors.push(`verdict-handoff-extra: ${owner} -> ${id}`);
      else if (deferred.get(id) !== owner) errors.push(`verdict-handoff-owner: ${id} -> ${owner}`);
      assigned.add(id);
    }
  }
  for (const [id, owner] of deferred) {
    if (!assigned.has(id)) errors.push(`verdict-handoff-missing: ${owner} -> ${id}`);
  }
}

function checkRegister(kinds, audit, errors) {
  for (const id of audit.required) {
    if (!kinds.has(id) && !audit.retired.some(r => r.id === id)) errors.push(`kind-missing: ${id}`);
  }
  for (const entry of audit.retired) {
    const replaced = entry.successors?.length && entry.successors.every(id => kinds.has(id));
    if (kinds.has(entry.id) || (!replaced && !entry.removalEvidence?.trim())) {
      errors.push(`retired-kind-disposition: ${entry.id}`);
    }
  }
  for (const name of residualFamilies) {
    const family = audit.classes[name];
    if (family?.owner !== 'T110' || !family.limit || !family.disposition) {
      errors.push(`residual-disposition: ${name}`);
    }
  }
}

function checkIdentity(kind, exits, families, identities, errors) {
  const site = kind.callRow ?? kind.decisionRow;
  const branches = exits[site];
  const branch = kind.branch;
  const disposition = kind.outcome.disposition;
  const exitType = successDispositions.has(disposition) ? 'value' : disposition;
  const known = branches?.some(exit => exit.branch === branch && exit.value === exitType);
  if ((branches || branch !== undefined) && !known) errors.push(`kind-branch: ${kind.id}`);
  const key = JSON.stringify([site, known ? branch : null, outcomeKey(kind.outcome)]);
  if (identities.has(key)) errors.push(`kind-duplicate: ${kind.id}`);
  identities.add(key);
  const entry = families.get(site);
  if (!entry && !kind.inputCodeSite && kind.outcome.codeFrom === undefined) return;
  const expected = entry?.site;
  if (!expected || kind.inputCodeSite !== site || kind.outcome.code !== undefined
    || kind.outcome.codeFrom !== expected.codeFrom || kind.outcome.channel !== expected.channel
    || kind.outcome.disposition !== expected.disposition || expected.domain !== 'string') {
    errors.push(`kind-input-code: ${kind.id}`);
  } else entry.count++;
}

function checkDispositions(audit, rows, errors) {
  const accounted = new Set();
  for (const item of audit.kinds) {
    const links = [...(item.deciderRows ?? []), ...(item.sourceRows ?? [])];
    for (const id of [item.decisionRow, item.callRow, ...links]) {
      if (id) accounted.add(id);
    }
  }
  const grouped = new Set();
  for (const { owner, disposition, reason, rows: ids } of audit.dispositions) {
    if (!disposition || !reason?.trim() || !owners.includes(owner)) errors.push('row-disposition');
    for (const id of ids) {
      const file = rows.get(id)?.locations[0]?.split('#')[0];
      if (grouped.has(id) || !file || getVerdictKindOwner(file) !== owner) {
        errors.push(`row-disposition: ${id}`);
      }
      accounted.add(id);
      grouped.add(id);
    }
  }
  for (const row of rows.values()) {
    if (row.kind === 'verdict' && !accounted.has(row.id)) errors.push(`row-unaccounted: ${row.id}`);
  }
}

/** 判定の種類、その証拠、未分類の種類を引き継ぐ担当を照合する。 */
export function checkVerdictHandoff(rows, findings, handoff, audit) {
  if (handoff === undefined && audit === undefined) return [];
  if (!/^[0-9a-f]{40}$/u.test(handoff?.sourceCommit) || !handoff.owners
    || Object.keys(handoff.owners).length !== owners.length
    || !owners.every(owner => Array.isArray(handoff.owners[owner]))
    || !audit || !Array.isArray(audit.kinds)) return ['verdict-handoff-format'];
  const errors = [];
  const evidence = checkEvidence(rows, findings, audit.evidence, errors);
  const kinds = new Set();
  const identities = new Set();
  const deferred = new Map();
  const families = new Map();
  for (const site of audit.inputCodeSites ?? []) {
    if (families.has(site.row)) errors.push(`kind-input-code-site: ${site.row}`);
    families.set(site.row, { site, count: 0 });
  }
  for (const kind of audit.kinds) {
    if (kinds.has(kind.id)) errors.push(`kind-duplicate: ${kind.id}`);
    checkIdentity(kind, audit.exits ?? {}, families, identities, errors);
    kinds.add(kind.id);
    checkLinks(kind, rows, evidence, findings, errors);
    if (kind.scope === 'unclassified') deferred.set(kind.id, kind.owner);
  }
  for (const [site, entry] of families) {
    if (entry.count !== 1) errors.push(`kind-input-code-count: ${site}`);
  }
  checkRegister(kinds, audit, errors);
  checkAssignments(deferred, handoff.owners, errors);
  if (audit.dispositions) checkDispositions(audit, rows, errors);
  return errors;
}
