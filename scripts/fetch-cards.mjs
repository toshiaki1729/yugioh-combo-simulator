import { mkdir, writeFile } from 'node:fs/promises';

const source = 'https://dawnbrandbots.github.io/yaml-yugi/cards.json';
const destination = 'data-src/cards.json';

async function downloadCards() {
  const response = await fetch(source);
  if (!response.ok) {
    console.error(`Could not download ${source} (HTTP ${response.status})`);
    process.exitCode = 1;
    return;
  }
  const data = new Uint8Array(await response.arrayBuffer());
  await mkdir('data-src', { recursive: true });
  await writeFile(destination, data);
  console.log(`Saved ${data.byteLength} bytes to ${destination}`);
}

downloadCards().catch(error => {
  console.error(`Could not download cards to ${destination}`, error.message);
  process.exitCode = 1;
});
