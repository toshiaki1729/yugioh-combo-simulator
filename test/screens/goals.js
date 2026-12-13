// kata screens の --script に渡す、目標と比較の画面の確認（T59）。ビルドした本物のカードデータで、
// S12 の絢嵐十二獣の無誘発ルートを着地点まで入力し、うららの枝を作って着地させ、S21 の目標、
// 妨害の内訳、マスカン候補を記録して比較を開く。期待した状態にならなければ例外を投げる。
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await sleep(25);
  }
  throw new Error(`待ちきれません: ${label}`);
}
const nameOf = element => (element.getAttribute('aria-label') ?? element.textContent).trim();
async function click(name, scope = document) {
  const button = await until(() => [...scope.querySelectorAll('button')]
    .find(row => nameOf(row) === name && !row.disabled), name);
  button.click();
  await sleep(30);
}
function setValue(input, value) {
  const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
async function type(label, value, scope = document) {
  const input = await until(() => [...scope.querySelectorAll('input, textarea')].find(row =>
    row.labels?.[0]?.textContent === label || row.getAttribute('aria-label') === label), label);
  setValue(input, value);
  await sleep(30);
}
const step = () => document.querySelector('.MoveForm-step');
async function pick(matches) {
  const isMatch = typeof matches === 'string' ? text => text.startsWith(matches) : matches;
  const input = await until(() => [...(step()?.querySelectorAll('input[type=radio], '
    + 'input[type=checkbox]') ?? [])].find(row => isMatch(row.closest('label')?.textContent ?? '')),
  String(matches));
  if (!input.checked) input.click();
  await sleep(30);
}
async function answer(matches) {
  await pick(matches);
  await click('次へ', step());
}
const legend = () => step()?.querySelector('legend')?.textContent ?? '';
async function skipTriggers() {
  if (legend() === '発動する誘発効果を順に選んでください') await click('次へ', step());
}
async function commit() {
  await click('この内容で記録する');
}
// 解決するリンクが無くなるまで、選んである答えで進めて記録する。
async function resolveAll() {
  await click('チェーンを解決する');
  for (let count = 0; count < 20 && document.querySelector('.ChainView-row'); count++) {
    const commitButton = [...document.querySelectorAll('button')]
      .find(row => nameOf(row) === 'この内容で記録する');
    if (commitButton) await commit();
    else await click('次へ', step());
  }
}

// デッキ（モルモラット 3 枚・ラム・スエン、EX にワイルドボウとブルホーン）と、モルモラットと「その他」4 枚の初手。
const deckSearch = await until(() => {
  const field = document.querySelector('.DeckWorkspace input[type=search]');
  return field && !field.disabled && field;
}, 'カードデータ');
(await until(() => [...document.querySelectorAll('input[type=radio]')]
  .find(row => row.closest('label')?.textContent === '一部のカードだけ登録する'), '登録方法')).click();
setValue(deckSearch, '十二獣');
for (let count = 0; count < 3; count++) await click('十二獣モルモラットをメインに追加');
await click('十二獣ラムをメインに追加');
await click('十二獣ワイルドボウを EX に追加');
await click('十二獣ブルホーンを EX に追加');
setValue(deckSearch, '絢嵐たるスエン');
await click('絢嵐たるスエンをメインに追加');
await click('手札を指定する');
await click('十二獣モルモラットを手札に加える');
for (let count = 0; count < 4; count++) await click('その他を手札に加える');
await click('この 5 枚で初手を作る');

// S12 の無誘発ルート。
await click('通常召喚・セットする');
await answer('通常召喚する');
await answer('十二獣モルモラット');
await answer('モンスターゾーン 1');
await answer('十二獣モルモラットの①の効果');
await commit();
await click('効果を発動する');
await commit();
await click('チェーンを解決する');
await click('次へ', step());
await answer(text => text === '十二獣ラムカード名で指定');
await skipTriggers();
await commit();
async function xyz(monster, material, zone) {
  await click('エクストラデッキから召喚する');
  await answer('エクシーズ召喚');
  await answer(monster);
  await answer(material);
  await answer(zone);
  await answer('表側攻撃表示');
  await skipTriggers();
  await commit();
}
await xyz('十二獣ワイルドボウ', '十二獣モルモラットモンスターゾーン 1', 'モンスターゾーン 1');
await click('効果を発動する');
await answer('十二獣ワイルドボウ');
await answer('十二獣モルモラットから付与された効果');
await click('操作の入力を終える');
await answer('十二獣モルモラット素材');
await type('何をしたか', '素材のモルモラットが与えた効果として発動しました。');
await type('根拠', '素材を取り除いても、発動した効果は処理します。');
await click('次へ', step());
await commit();
await click('チェーンを解決する');
await click('次へ', step());
await answer('デッキから特殊召喚する');
await click('次へ', step());
await answer(text => text === '十二獣モルモラットカード名で指定');
await answer('十二獣モルモラットデッキ・1 枚目');
await answer('モンスターゾーン 2');
await answer('表側攻撃表示');
await skipTriggers();
await commit();
await xyz('十二獣ブルホーン', '十二獣モルモラットモンスターゾーン 2', 'モンスターゾーン 2');
await click('効果を発動する');
await answer('十二獣ブルホーン');
await answer('十二獣ブルホーンの②の効果');
await answer('十二獣モルモラット素材');
await commit();
await click('チェーンを解決する');
await click('次へ', step());
await answer(text => text === '絢嵐たるスエンカード名で指定');
await commit();
await click('着地点を記録する');

// S21 の目標。
const goals = () => document.querySelector('.GoalSection');
async function addCard(opener, query, card, zone = '場') {
  await click(opener, goals());
  const panel = await until(() => goals().querySelector('.GoalPicker-panel'), opener);
  (await until(() => [...panel.querySelectorAll('input[type=radio]')]
    .find(row => row.closest('label')?.textContent === zone), zone)).click();
  await sleep(30);
  setValue(panel.querySelector('input[type=search]'), query);
  await click(`追加する（${card}）`, panel);
}
await click('段階を追加する');
await addCard('条件を追加する（理想）', '十二獣ブルホーン', '十二獣ブルホーン');
await addCard('条件を追加する（理想）', '絢嵐たるスエン', '絢嵐たるスエン', '手札');
await click('段階を追加する');
await addCard('条件を追加する（妥協）', '十二獣ワイルドボウ', '十二獣ワイルドボウ');
await addCard('候補を追加する（妥協の条件 1）', '十二獣ブルホーン', '十二獣ブルホーン');
await type('妨害の内訳', 'ブルホーンの効果で 1 回（除去か無効のどちらか1回）');
await click('妨害の内訳を記録する');

// うららの枝。
await click('相手の手札誘発を受ける枝を作る（十二獣モルモラットの①の効果の発動に）');
await answer('灰流うらら');
await answer('灰流うららの①の効果');
await commit();
await until(() => document.querySelector('.RouteSection-notice')?.textContent === '枝を作りました',
  '枝の作成');
await resolveAll();
await xyz('十二獣ワイルドボウ', '十二獣モルモラットモンスターゾーン 1', 'モンスターゾーン 1');
await click('着地点を記録する');
await type('妨害の内訳', 'ワイルドボウだけ\n妨害なし');
await click('妨害の内訳を記録する');
await click('マスカン候補にする');
await until(() => document.querySelector('.BranchTree-mark'), 'マスカン候補の印');
const branch = '灰流うらら（十二獣モルモラットの①の効果に）';
await click(`無誘発ルートと比べる（${branch}）`);
const heading = await until(() => [...document.querySelectorAll('.Comparison h4')]
  .find(row => row.textContent === `${branch}と無誘発ルートの比較`), '比較');
const texts = [...heading.parentElement.querySelectorAll(':scope > .Comparison-block h5')]
  .map(row => row.textContent);
const expected = ['目標', '妨害の内訳', '手札', '後続', '違う領域', '相手に与えたドロー', '仮定'];
if (JSON.stringify(texts) !== JSON.stringify(expected)) throw new Error(`見出し: ${texts}`);
const goalsText = heading.parentElement.textContent;
if (!goalsText.includes('理想に届きました') || !goalsText.includes('妥協に届きました')) {
  throw new Error('目標の結果がありません');
}
// 無誘発ルートの側の使用回数は、無誘発ルートの手順の記録から名前を付ける（開いている枝によらない）。
if (!goalsText.includes('十二獣ブルホーンの②の効果: 1 回')
  || !goalsText.includes('灰流うららの①の効果（相手）: 1 回')) {
  throw new Error('使用回数の名前が各側の手順と合っていません');
}
// 撮影する範囲に比較が入るよう、デッキの登録と初手の欄、盤面だけを隠す（横幅の確認には影響しない）。
for (const selector of ['.DeckWorkspace', '.OpeningSection', '.RouteBoard']) {
  document.querySelector(selector).style.display = 'none';
}
document.activeElement?.blur();
