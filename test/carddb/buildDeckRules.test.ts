import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const builderUrl = new URL('../../scripts/buildDeckRules.mjs', import.meta.url);
const cli = fileURLToPath(new URL('../../scripts/build-cards.mjs', import.meta.url));
const row = (id: number, name: string, status?: string, text?: string) => ({
  konami_id: id, name: { ja: name }, card_type: 'Spell', property: 'Field',
  ...(status && { limit_regulation: { ocg: status } }),
  ...(text && { text: { ja: text } }),
});

const rows = [
  row(12, '試験カードＢ', 'Limited', 'このカード名はルール上「試験カードＡ」として扱う。'),
  row(11, '試験カードＡ', 'Forbidden'),
  row(13, '試験カードＣ', 'Semi-Limited', 'このカードはルール上「試験カードＡ」としても扱う。'),
  row(14, '試験カードＤ', 'Not yet released'),
  row(15, '試験カードＥ', 'Unlimited',
    'フィールドに存在する限り、このカード名は「試験カードＡ」として扱う。'),
  row(19, '試験カードＦ', 'Unlimited', 'このカードはルール上「伝説の竜」としても扱う。'),
  row(18, '試験カードＧ'), row(17, '試験カードＧ', 'Unlimited'),
  row(16, '未収録', 'Limited', 'このカード名はルール上「不明」として扱う。'),
  row(16, '未収録', 'Semi-Limited'),
];

function node(source: string, ...args: string[]) {
  return spawnSync(process.execPath, ['--input-type=module', '--eval', source, builderUrl.href, ...args],
    { encoding: 'utf8' });
}

it('generates ordered OCG limits and evidence-backed name groups from source rows', () => {
  const result = node(`
    const { buildDeckRules } = await import(process.argv[1]);
    const input = process.argv[2];
    const rows = JSON.parse(input);
    const cards = rows.filter(row => row.konami_id !== 16).map(row =>
      ({ konamiId: row.konami_id, name: row.name.ja }));
    console.log(JSON.stringify(buildDeckRules([...rows].reverse(), cards, input)));
  `, JSON.stringify(rows));
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    list: expect.stringMatching(/^yaml-yugi-ocg-[0-9a-f]{64}$/),
    listEvidence: { source: 'https://dawnbrandbots.github.io/yaml-yugi/cards.json',
      fetchedOn: null, effectiveDate: null, officialSource: null },
    counts: { Limited: 2, Forbidden: 1, 'Semi-Limited': 2,
      'Not yet released': 1, Unlimited: 3, missing: 1 },
    copyLimits: [{ konamiId: 12, maximum: 1 }, { konamiId: 11, maximum: 0 },
      { konamiId: 13, maximum: 2 }, { konamiId: 14, maximum: 0 }],
    ruleNameGroups: [
      { nameId: 11, name: '試験カードＡ', aliases: [
        { konamiId: 12, retainsPrintedName: false, passage: rows[0].text!.ja,
          source: 'https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=12&request_locale=ja' },
        { konamiId: 13, retainsPrintedName: true, passage: rows[2].text!.ja },
      ] },
      { nameId: 18, samePrintedName: true, aliases: [
        { konamiId: 17, retainsPrintedName: true, passage: '試験カードＧ' },
      ] },
    ],
  });
});

it('refuses ambiguous name targets and conflicting limits for runtime CIDs', () => {
  const result = node(`
    const { buildDeckRules } = await import(process.argv[1]);
    const rows = JSON.parse(process.argv[2]);
    for (const [index, input] of rows.entries()) {
      const cards = input.map(row => ({ konamiId: row.konami_id, name: row.name.ja }));
      try { buildDeckRules(input, cards, JSON.stringify(input)); }
      catch (error) { console.log(index, error.message); }
    }
  `, JSON.stringify([
    [row(11, '試験カードＡ'), row(21, '試験カードＡ'), rows[0]],
    [row(12, '試験カードＢ', 'Limited', 'このカード名はルール上「試験カードＢ」として扱う。')],
    [rows[0]],
    [row(11, '試験カードＡ', 'Limited'), row(11, '試験カードＡ', 'Unlimited')],
  ]));
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.split(/\r?\n/).filter(Boolean)).toEqual([
    '0 CID 12 のルール上の名前「試験カードＡ」に対応するカードを一意に特定できません。',
    '1 CID 12 のルール上の名前「試験カードＢ」に対応するカードを一意に特定できません。',
    '2 CID 12 のルール上の名前「試験カードＡ」に対応するカードを一意に特定できません。',
    '3 CID 11 の紙の OCG の枚数制限が一致しません。',
  ]);
});

it('attaches dated evidence only to the recognised snapshot digest', () => {
  const result = node(`
    const { createRequire, syncBuiltinESMExports } = await import('node:module');
    const require = createRequire(process.argv[1]);
    const crypto = require('node:crypto');
    const { createHash } = crypto;
    const digest = '791667cf60699e88a7893a51019f48e829f9499eff88e96d84d84eb8e0321e47';
    crypto.createHash = () => ({ update: input => ({ digest: () =>
      input === 'snapshot' ? digest : createHash('sha256').update(input).digest('hex') }) });
    syncBuiltinESMExports();
    const { buildDeckRules } = await import(process.argv[1]);
    console.log(JSON.stringify(['snapshot', 'different'].map(input =>
      buildDeckRules([], [], input).listEvidence)));
  `);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject([
    { fetchedOn: '2026-11-28', effectiveDate: '2026-10-01',
      officialSource: 'https://www.yugioh-card.com/japan/event/limitregulation/?list=202610' },
    { fetchedOn: null, effectiveDate: null, officialSource: null },
  ]);
});

it('writes the pinned list output using the exact input bytes of the card build', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'combo-deck-rules-'));
  try {
    const input = JSON.stringify(rows.slice(0, 4), null, 2) + '\n';
    await mkdir(join(directory, 'data'));
    await writeFile(join(directory, 'input.json'), input);
    const result = spawnSync(process.execPath, [cli, 'input.json'], { encoding: 'utf8', cwd: directory });
    expect(result.status, result.stderr).toBe(0);
    const { createHash } = await import('node:crypto');
    const digest = createHash('sha256').update(input).digest('hex');
    expect(JSON.parse(await readFile(join(directory, 'data', 'deckRules.json'), 'utf8')))
      .toMatchObject({ list: `yaml-yugi-ocg-${digest}`,
        copyLimits: expect.arrayContaining([{ konamiId: 12, maximum: 1 }]) });
  } finally {
    await rm(directory, { recursive: true });
  }
});
