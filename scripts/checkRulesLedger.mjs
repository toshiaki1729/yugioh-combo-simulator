import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkVerdictHandoff } from './checkVerdictHandoff.mjs';

const directory = new URL('../test/rulesLedger/', import.meta.url);
const repo = fileURLToPath(new URL('../', import.meta.url));
const canonicalId = /^[BPX][0-9]{2}$/u;
const ledgerId = /^[A-Z][A-Z0-9]*(?:[.:-][A-Za-z0-9]+)*$/u;
const rowKinds = ['rule', 'verdict', 'composer', 'card'];
const scopes = ['unclassified', 'in', 'partial', 'unreachable'];

function isText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isStringList(value) {
  return Array.isArray(value) && value.every(isText) && value.length === new Set(value).size;
}

function testKey({ file, title }) {
  return JSON.stringify([file, title]);
}

function isTestList(tests) {
  return Array.isArray(tests) && tests.every(test =>
    isText(test?.title) && isText(test.file) && /^test\/[^\\]+\.test\.tsx?$/u.test(test.file))
    && tests.length === new Set(tests.map(testKey)).size;
}

function indexRules(snapshot, errors) {
  const entries = new Map();
  const aliases = new Map();
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(snapshot?.asOf) || !Array.isArray(snapshot.entries)) {
    errors.push('snapshot-format');
    return { entries, aliases };
  }
  for (const entry of snapshot.entries) {
    const { id, title, aliases: names, when, result, boundary, digest } = entry;
    if (!canonicalId.test(id) || entries.has(id) || !isStringList(names)
      || ![title, when, result, boundary].every(isText)) {
      errors.push(`snapshot-entry: ${id}`);
      continue;
    }
    const expected = createHash('sha256')
      .update(JSON.stringify({ id, title, aliases: names, when, result, boundary })).digest('hex');
    if (digest !== expected) errors.push(`snapshot-digest: ${id}`);
    entries.set(id, entry);
  }
  for (const { id, aliases: names } of entries.values()) {
    for (const alias of names) {
      if (!canonicalId.test(alias) || entries.has(alias) || aliases.has(alias)) {
        errors.push(`snapshot-alias: ${alias} -> ${id}`);
      } else aliases.set(alias, id);
    }
  }
  return { entries, aliases };
}

function indexRows(rows, rules, errors) {
  const indexed = new Map();
  for (const row of rows) {
    const { id, kind, scope, reason, ruleId, expected, locations, sources, tests } = row;
    if (!ledgerId.test(id) || indexed.has(id) || rules.aliases.has(id) || !rowKinds.includes(kind)
      || !scopes.includes(scope) || !isStringList(locations) || !isStringList(sources)
      || !isTestList(tests)) {
      errors.push(`row-format: ${id}`);
      continue;
    }
    indexed.set(id, row);
    if (kind === 'verdict' && !['origin', 'relay', 'decider'].includes(row.role)) {
      errors.push(`verdict-role: ${id}`);
    }
    if ((kind === 'rule' && !rules.entries.has(ruleId))
      || (rules.entries.has(id) && (kind !== 'rule' || id !== ruleId))) {
      errors.push(`row-rule: ${id} -> ${ruleId}`);
    }
    if ((scope === 'partial' || scope === 'unreachable') && !isText(reason)) {
      errors.push(`row-scope-reason: ${id}`);
    }
    if ((scope === 'in' || scope === 'partial') && !isText(expected)) {
      errors.push(`row-expected: ${id}`);
    }
    if (scope !== 'unclassified' && (!locations.length || !sources.length)) {
      errors.push(`row-location-or-source: ${id}`);
    }
  }
  for (const id of rules.entries.keys()) {
    if (!indexed.has(id)) errors.push(`missing-rule-row: ${id}`);
  }
  return indexed;
}

function indexFindings(findings, rows, errors) {
  const ids = new Set();
  const open = new Set();
  const retired = new Set();
  for (const finding of findings) {
    const { id, owner, rowIds, status, reproduction, expected, sources } = finding;
    if (!ledgerId.test(id) || ids.has(id) || rows.has(id) || !isStringList(rowIds) || !rowIds.length
      || !['open', 'closed', 'retired'].includes(status) || ![reproduction, expected].every(isText)
      || !isStringList(sources) || !sources.length) {
      errors.push(`finding-format: ${id}`);
      continue;
    }
    ids.add(id);
    if (!isText(owner) || !/^(?:T[1-9]\d*|new)$/u.test(owner)) {
      errors.push(`finding-owner: ${id}`);
    }
    const { decision, reason, closingTest } = finding;
    if (status === 'retired' && ![decision, reason].every(isText)) {
      errors.push(`finding-retirement: ${id}`);
    }
    const closes = isTestList([closingTest]) ? testKey(closingTest) : undefined;
    if (status === 'closed' && !closes) errors.push(`finding-closing-test: ${id}`);
    for (const rowId of rowIds) {
      const row = rows.get(rowId);
      if (!row) errors.push(`finding-row: ${id} -> ${rowId}`);
      else if (status === 'open') open.add(rowId);
      else if (status === 'retired') retired.add(rowId);
      else if (!closes || !row.tests.some(test => testKey(test) === closes)) {
        errors.push(`finding-closing-test-row: ${id} -> ${rowId}`);
      }
    }
  }
  return { open, retired };
}

function checkCitations(report, rows, aliases, errors, kinds) {
  if (!report?.success || !Array.isArray(report.testResults) || !report.numPassedTests) {
    errors.push('vitest-report');
    return;
  }
  const seen = new Set();
  const passed = new Set();
  const reported = new Map();
  const tests = report.testResults.flatMap(results => {
    const file = relative(repo, results.name).replaceAll('\\', '/');
    return results.assertionResults.map(assertion => ({ ...assertion, file }));
  });
  for (const { file, title, status } of tests) {
    const key = testKey({ file, title });
    reported.set(key, (reported.get(key) ?? 0) + 1);
    if (status === 'passed') passed.add(key);
    for (const [, id] of title.matchAll(/\[([A-Z][A-Z0-9]*(?:[.:-][A-Za-z0-9]+)*)\]/gu)) {
      const row = rows.get(aliases.get(id) ?? id);
      const at = `${id} -> ${file} -> ${title}`;
      if (!row) errors.push(`citation-row: ${at}`);
      else if (status !== 'passed') errors.push(`citation-status: ${at} -> ${status}`);
      else if (!row.tests.some(test => testKey(test) === key)) {
        errors.push(`citation-unlisted: ${at}`);
      } else seen.add(JSON.stringify([row.id, key]));
    }
  }
  for (const { id, row, witness } of kinds) {
    if (witness && (!passed.has(testKey(witness)) || reported.get(testKey(witness)) !== 1)) {
      errors.push(`kind-witness-missing: ${id ?? row} -> ${witness.file} -> ${witness.title}`);
    }
  }
  for (const row of rows.values()) {
    for (const test of row.tests) {
      const key = testKey(test);
      const at = `${row.id} -> ${test.file} -> ${test.title}`;
      if (reported.get(key) > 1) {
        errors.push(`citation-ambiguous: ${at}`);
      } else if (!seen.has(JSON.stringify([row.id, key]))) {
        errors.push(`citation-missing: ${at}`);
      }
    }
  }
}

/** 台帳の参照を照合し、実行結果があれば引用したテストの合格も確かめる。 */
export function checkRulesLedger(snapshot, ledger, report, verdictHandoff, audit) {
  const errors = [];
  const rules = indexRules(snapshot, errors);
  if (!Array.isArray(ledger?.rows) || !Array.isArray(ledger.findings)) {
    return { errors: [...errors, 'ledger-format'], unclassified: 0 };
  }
  const rows = indexRows(ledger.rows, rules, errors);
  if (!audit && (verdictHandoff || ledger.rows.some(row => row.kind === 'verdict'))) {
    const baseline = readVerdictAudit();
    if (verdictHandoff || baseline.evidence.some(entry => rows.has(entry.row))) {
      audit = baseline;
      const file = new URL('verdictHandoff.json', directory);
      verdictHandoff ??= JSON.parse(readFileSync(file, 'utf8'));
    }
  }
  errors.push(...checkVerdictHandoff(rows, ledger.findings, verdictHandoff, audit));
  const { open, retired } = indexFindings(ledger.findings, rows, errors);
  for (const { id, kind, role, scope, tests } of rows.values()) {
    if ((scope !== 'in' && scope !== 'partial') || tests.length || open.has(id)) continue;
    if (retired.has(id)) {
      errors.push(`row-with-retired-findings-without-test: ${id}`);
    } else if (kind !== 'verdict' || role === 'origin') {
      errors.push(`row-without-test-or-finding: ${id}`);
    }
  }
  if (report !== undefined) {
    const cited = [...(audit?.kinds ?? []), ...(audit?.inputCodeSites ?? []),
      ...(audit?.retired ?? [])];
    checkCitations(report, rows, rules.aliases, errors, cited);
  }
  const otherRows = [...rows.values()].filter(row => row.kind !== 'verdict');
  const unclassified = [...otherRows, ...(audit?.kinds ?? [])]
    .filter(item => item.scope === 'unclassified').length;
  return { errors, unclassified };
}

// 同じ台帳を単体検査する場合も、分類済みの根拠の消失を検出する。
/** 種類表の照合に必要な、独立して保存した台帳と引き継ぎ時点の記録を読む。 */
export function readVerdictAudit() {
  const read = name => JSON.parse(readFileSync(new URL(name, directory), 'utf8'));
  const register = read('verdictKindRegister.json');
  return { ...register, kinds: read('verdictKinds.json'), evidence: read('verdictEvidence.json'),
    classes: read('verdictResiduals.json').classes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const snapshot = JSON.parse(readFileSync(new URL('ruleSnapshot.json', directory), 'utf8'));
  const ledger = JSON.parse(readFileSync(new URL('ledger.json', directory), 'utf8'));
  const handoffFile = new URL('verdictHandoff.json', directory);
  const verdictHandoff = JSON.parse(readFileSync(handoffFile, 'utf8'));
  const report = process.argv[2] && JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const audit = readVerdictAudit();
  const result = checkRulesLedger(snapshot, ledger, report ?? null, verdictHandoff, audit);
  const { errors, unclassified } = result;
  console.log(`ルール台帳の未分類の項目は ${unclassified} 件です。`);
  if (errors.length) {
    console.error(`ルール台帳の照合に失敗しました。\n${errors.join('\n')}`);
    process.exitCode = 1;
  }
}
