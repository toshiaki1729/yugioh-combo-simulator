import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { convertCards } from './convertCards.mjs';
import { buildDeckRules } from './buildDeckRules.mjs';
import { decodeSpecialSummonList, specialSummonPath } from './specialSummonList.mjs';

const [input = 'data-src/cards.json'] = process.argv.slice(2);
const output = 'public/data/cards.ja.json';
const deckRulesOutput = 'data/deckRules.json';
const messages = {
  'list-not-found': '特殊召喚モンスターの一覧が見つかりません。モンスターの種類は未確認のまま収録します。',
};

async function buildCards() {
  const source = await readFile(input, 'utf8');
  const rows = JSON.parse(source);
  if (!Array.isArray(rows)) {
    console.error(`Expected an array in ${input}`);
    process.exitCode = 1;
    return;
  }
  let list;
  try {
    const decoded = decodeSpecialSummonList(JSON.parse(await readFile(specialSummonPath, 'utf8')));
    if (!decoded.ok) {
      console.error(decoded.code, decoded.reason);
      process.exitCode = 1;
      return;
    }
    list = decoded.value;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.warn('list-not-found', messages['list-not-found']);
  }
  const { file, stats } = convertCards(rows, new Date().toISOString(), list);
  const deckRules = buildDeckRules(rows, file.cards, source);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(file));
  await writeFile(deckRulesOutput, JSON.stringify(deckRules, null, 2) + '\n');
  console.log(JSON.stringify(stats, null, 2));
}

buildCards().catch(error => {
  console.error(`Could not build ${output} from ${input}`, error.message);
  process.exitCode = 1;
});
