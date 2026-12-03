import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const source = new URL('../../OCG Rules/ocg-rules.json', import.meta.url);
const destination = new URL('../test/rulesLedger/ruleSnapshot.json', import.meta.url);

function normalizeText(value) {
  return value.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

const { asOf, tiers } = JSON.parse(readFileSync(source, 'utf8'));
const entries = tiers.flatMap(tier => tier.entries).map(entry => {
  const provision = {
    id: entry.id,
    title: normalizeText(entry.title),
    aliases: [...entry.aliases ?? []].sort(),
    when: normalizeText(entry.when),
    result: normalizeText(entry.result),
    boundary: normalizeText(entry.boundary),
  };
  const digest = createHash('sha256').update(JSON.stringify(provision)).digest('hex');
  return { ...provision, digest };
}).sort((left, right) => left.id.localeCompare(right.id, 'en'));

writeFileSync(destination, JSON.stringify({ asOf, entries }, null, 2) + '\n');
