import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { convertCards } from './convertCards.mjs';

const [input = 'data-src/cards.json'] = process.argv.slice(2);
const output = 'public/data/cards.ja.json';

async function buildCards() {
  const rows = JSON.parse(await readFile(input, 'utf8'));
  if (!Array.isArray(rows)) {
    console.error(`Expected an array in ${input}`);
    process.exitCode = 1;
    return;
  }
  const { file, stats } = convertCards(rows, new Date().toISOString());
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(file));
  console.log(JSON.stringify(stats, null, 2));
}

buildCards().catch(error => {
  console.error(`Could not build ${output} from ${input}`, error.message);
  process.exitCode = 1;
});
