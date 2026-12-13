import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const work = mkdtempSync(join(tmpdir(), 'combo-rules-ledger-'));
const report = join(work, 'vitest.json');
const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
const checker = fileURLToPath(new URL('./checkRulesLedger.mjs', import.meta.url));

try {
  const suite = spawnSync(process.execPath, [vitest, 'run', '--configLoader', 'runner',
    '--reporter=default', '--reporter=json', `--outputFile.json=${report}`], { stdio: 'inherit' });
  if (suite.error) throw suite.error;
  const check = existsSync(report)
    && spawnSync(process.execPath, [checker, report], { stdio: 'inherit' });
  if (check && check.error) throw check.error;
  process.exitCode = suite.status === 0 && check && check.status === 0 ? 0 : 1;
} finally {
  if (existsSync(report)) unlinkSync(report);
  rmdirSync(work);
}
