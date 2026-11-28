import { mkdir, writeFile } from 'node:fs/promises';
import { fetchSpecialSummonList, specialSummonPath } from './specialSummonList.mjs';

const source = 'https://dawnbrandbots.github.io/yaml-yugi/cards.json';
const destination = 'data-src/cards.json';
const messages = {
  saved: (total, pages) => `特殊召喚モンスター ${total} 件（${pages} ページ）の一覧を保存しました`,
  'list-fetch-error': '特殊召喚モンスターの一覧を取得または保存できませんでした。',
};

async function downloadCards() {
  const response = await fetch(source);
  if (!response.ok) {
    console.error(`Could not download ${source} (HTTP ${response.status})`);
    process.exitCode = 1;
    return false;
  }
  const data = new Uint8Array(await response.arrayBuffer());
  await mkdir('data-src', { recursive: true });
  await writeFile(destination, data);
  console.log(`Saved ${data.byteLength} bytes to ${destination}`);
  return true;
}

async function downloadList() {
  const result = await fetchSpecialSummonList(specialSummonPath);
  if (result.ok) console.log(messages.saved(result.total, result.pages));
  else {
    console.error(result.code, result.reason);
    process.exitCode = 1;
  }
}

const hasDownloadedCards = await downloadCards().catch(error => {
  console.error(`Could not download cards to ${destination}`, error.message);
  process.exitCode = 1;
  return false;
});
if (hasDownloadedCards) {
  await downloadList().catch(error => {
    console.error('list-fetch-error', messages['list-fetch-error'], error.message);
    process.exitCode = 1;
  });
}
