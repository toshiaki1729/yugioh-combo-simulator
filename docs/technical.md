# 展開ルート精査ツール 仕組みと開発者向けの情報

[README に戻る](../README.md) ／ [詳しい使い方](guide.md)

このページには、仕組みを詳しく知りたい方や開発者向けの情報をまとめています。使い方は[詳しい使い方](guide.md)をご覧ください。

<!-- 主な仕組みを、機能ができるたびに節を立てて書く。変える前に知っておくべき条件や、そう決めた理由を中心に。 -->

## 判定と記録の中核（`src/core/`）

`src/core/` は、ルートの記録の形式、その検証、記録から盤面を導く再生をまとめた TypeScript のコードです。画面にも保存先にも依存しません。次の段階の画面・保存・自動判定は、`src/core/index.ts` から公開している型と関数を使います。外から使うときは、個々のファイルではなく `src/core/index.ts` から import します。

`src/core/` では、React、DOM の API、`fetch`、Node.js の組み込みモジュール、タイマー、大域の状態を使いません。乱数も引数で受け取り、`Math.random` は呼びません。ブラウザでも将来のサーバーでも、同じ記録から同じ結果を出すためです。テストは Node で動きますが、型の設定に DOM のライブラリが含まれるため、それだけでは依存していない証明になりません。変更したときは、import と大域の参照を読んで確かめます。

外から来た JSON は、境界で一度だけ手書きのデコーダー（`decodeCatalog`、`readArchive` など）で復号します。スキーマのライブラリは、実行時の依存を増やさないために使っていません。想定内の失敗（入力の破損、記録の矛盾）は例外を投げず、`{ ok: false, diagnostic }` の形で返します。`Diagnostic` は、英語の安定したコード（例 `instance-not-in-origin`）、日本語の理由、記録の中の位置（`path`）、該当する手順（`nodeId`）と節（`clauseKey`）を持ちます。日本語の理由は、モジュールごとに 1 か所の表（`history/historyMessages.ts`、`operations/operationMessages.ts`、`route/routeMessages.ts`、`decoding/messages.ts`、`deck/openingMessages.ts` など）にまとめています。新旧の判定はコードと節のキーで比べ、理由の文は比べません。文言を直しただけで、過去の判定が「変わった」と報告されないようにするためです。

### モジュールの境界

| フォルダ | 受け持つこと | 主な型・関数 |
|---|---|---|
| `catalog/` | カードと効果の定義、出典。定義の読み込みと、記録がカタログにある CID を指しているかの照合 | `CardDefinition`・`EffectDefinition`・`EffectClause`・`ClauseAction`・`UsagePolicy`・`RestrictionDefinition`・`Evidence`・`decodeCatalog`・`checkCatalogReferences` |
| `deck/` | 構築の版（全登録・部分登録）と初手の作成 | `DeckVersion`・`Opening`・`OpeningRequest`・`createOpening` |
| `state/` | 盤面、カードの所在、個体、最初の盤面、デッキの中身についての知識 | `GameState`・`CardInstance`・`Location`・`FieldPlacement`・`createInitialState`・`startOpening`・`queryDeckPresence` |
| `operations/` | カードに依存しない共通の操作と、それを盤面に当てる reducer | `RecordedOperation`・`UsageTransition`・`ActiveRestriction`・`applyOperations` |
| `history/` | 手順の記録、チェーンと応答の機会、一手の確定、定義の節との照合、回数・宣言・制約の規則 | `HistoryNode`・`ExecutableNode`・`HistoricalView`・`LifecyclePoint`・`ChainLink`・`ResponseWindow`・`applyNode` |
| `judgment/` | 判定の状態と、新旧の判定の比較 | `Judgment`・`JudgmentStatus`・`Diagnostic` |
| `manual/` | 手動処理の記録、ラベル、再確認 | `ProcessingMode`・`getProcessingLabels`・`recheckManualNode` |
| `route/` | 枝、分岐、再生、着地点、着地点の比較、共有した手順の訂正 | `Branch`・`Landing`・`replayBranch`・`forkBranch`・`projectLanding`・`getArchivedLanding`・`compareLandings`・`correctSharedStep` |
| `archive/` | 保存の単位、保存と読み取り、新しい定義での再確認 | `RouteArchive`・`ArchiveIndex`・`createRouteArchive`・`readArchive`・`rejudgeBranch` |
| `decoding/` | デコーダーの部品と、復号の診断の文 | `Decoder`・`DecodeResult` |

ID の型（`InstanceId`・`OccurrenceId`・`NodeId`・`LinkId`・`WindowId`・`BranchId` など）は `identifiers.ts` にあり、`instance:` のような接頭辞の付いた文字列です。

### カード固有の処理を置かない

カード固有の発動条件・コスト・対象・解決時の処理・例外は、すべて `data/catalog/` の効果定義に書きます。コードは CID、カード名、効果のキー、節のキーで処理を分けません。特定のカードの効果のキーを鍵にした対応表も、CID を書いていなくてもカード固有のコードとみなします。共通の操作で表せない効果は、定義に未対応と記録し、プレイヤーが手動処理で記録を続けます（「手動処理」の節）。コードを変えるのは、他のカードも使える共通の操作を足すときだけです。

変更した後は、次のように確かめます。CID らしい 4 桁以上の数字は、最初のライフポイント（`8000`）のほかには出ないはずです。

```sh
grep -rnE "\b[0-9]{4,}\b" src/core
grep -rnE "(effectKey|clauseKey|choiceKey|optionKey|policyKey|groupKey|historyKey|\.key)\s*(===|!==|==)\s*['\"\`]" src/core
```

カード名、効果のキー、節のキーは、`data/catalog/*.json` から取り出して `src/core/` を検索します。節のキーには `summon`・`draw` のように操作の種類と同じ語があるため、一致したときは、そのキーで処理を分けていないかを読んで確かめます。

### 記録のモデル

#### 定義と記録した操作

カタログの効果定義（`EffectDefinition`）は、その効果が何を求めるかを表します。発動できるフェイズと機会（`timing`）、発動条件（`conditions`）、順に処理する節（`clauses`）、回数制限（`usage`）、定義の版（`revision`）、出典（`evidenceIds`）です。節（`EffectClause`）は、処理する時点（`phase` の `activation`・`resolution`・`procedure`）、必須かどうか（`isMandatory`）、プレイヤーの選択（`choices`）を持ちます。共通の操作で表せる節は `capability: 'supported'` と `action`（`ClauseAction`）を、表せない節は `capability: 'unsupported'` と原文（`sourceText`）を持ちます。

手順の記録（`ExecutableNode`）は、そのときに実際に起きたことを持ちます。選んだカード、払ったコスト、移動先、抽選の結果、回数の変化を、節ごとの結果（`ClauseOutcome`）と操作（`RecordedOperation`）として保存します。再生では、記録した操作を共通の reducer で盤面に当て、定義は記録が定義に合っているかの照合にだけ使います。試作品のように手の ID だけを保存し、今の候補の一覧から過去の手を導き直すと、定義を直したときに過去のルートの意味が変わってしまうためです。この形なら、定義を直しても過去の手順は当時のまま開け、変わった判定は再確認で報告できます。

効果は `EffectReference`（`konamiId`・`effectKey`・`printedLabel`・`domain`・`revision`）で指します。`effectKey` は英語の安定したキーです。`printedLabel` は ①② のような印刷された番号で、召喚手順と付与された効果では `null` です。`domain` は、モンスター効果・ペンデュラム効果・魔法罠の効果・召喚手順・付与された効果を区別します。

#### CID・個体・場に出た時点

- CID（`konamiId`）はカードの種類です。定義と結ぶためだけに使います。
- 個体（`InstanceId`、`CardInstance`）は、対局中の 1 枚です。初手を作るときに、デッキのすべてのカードを個体にします（`Opening` の `hand` と `remaining`）。同名のカードが 2 枚あっても、別の個体として追います。個体の正体（`CardIdentity`）は、CID が分かる `known`、部分登録の無名の枠で属性だけが分かる `anonymous`、未確定の抽選結果で候補の個体だけが分かる `unresolved` のどれかです。
- 場に出た時点（`OccurrenceId`、`FieldOccurrence`）は、個体が場に出るたびに新しく作る ID です（`createFieldOccurrenceId`）。場を離れて戻った同じ個体を、前の登場と区別します。対象、無効、場に出た時点ごとの回数制限、エクシーズ素材の重ね先（`{ zone: 'material', host }`）は、この ID を指します。離れた登場の ID は `retiredOccurrences` に残し、古い参照が戻ってきた個体を指さないようにします。

盤面（`GameState`）では、各個体の現在地は常に 1 つです。記録した移動元にないカードを動かす記録は、再生で拒否します。

#### 一手の流れ

一手の種類は、`ExecutableNode` の `lifecycle`（`LifecyclePoint`）で表します。一手は `applyNode(state, node, catalog, intent)` で盤面に当てます。一手のどこかが合わなければ、その一手は何も確定せず、元の盤面がそのまま残ります。

- `activate`: 発動を一手で確定します。チェーンのリンク（`ChainLink`。発動元の所在、効果の版、リンクの番号）、発動時の節（コスト・対象・宣言）、回数の仮押さえを記録し、そのリンクに応答する機会（`ResponseWindow` の `link`）を開きます。応答として発動したときは、`respondsTo` で応答先の機会を指します。
- `pass`: 開いている機会で両者がパスしたことを、一手で記録します。`actor` には最後にパスした側を入れます。
- `resolve`: 最後に積んだリンクから順に 1 つずつ解決します。解決時の選択（サーチ先など）は、この手で初めて記録します。解決に達する前に分かれた枝に、まだ決めていない選択が入らないようにするためです。各節は、`applied`・`skipped`・`failed` のどれかと理由、実際に行った操作を持ちます。
- `closeChain`: チェーンの終了を記録し、その直後の機会（`afterChain`）を開きます。サーチを終えた後に相手が応答する機会は、ここに付きます。
- `procedure`: チェーンを作らない召喚手順などです。直後の機会（`afterProcedure`）を開き、同時に発動する誘発効果の順番（`triggerOrder`）も記録します。
- `endTurn`: ターンを終えます。

判定器 6 では、魔法・罠カードの発動が無効になると、発動時に置いたカードはチェーンの処理が終わるまでその枠に残ります。この間は場のカードとして扱わず、場のカードをすべて破壊する効果も受けません。チェーン終了時に同じ登場が残っていれば、`closeChain` に持ち主の墓地への移動（`rule`・`send`）を 1 回記録します。ペンデュラムゾーンへの発動が無効になった場合も墓地へ送ります。

無効にした効果でそのカードを破壊・除外した場合や、そのままセットした場合は、終了時に重ねて送りません。場を離れて戻った個体にも前の登場の処理は及びません。すでに表側のカードの効果を発動した場合や、効果だけが無効になった場合は、この処理の対象外です。手動処理では、記録した発動の種類と配置から同じルールを適用し、効果の判定は「自動判定未対応」のままです。

無効は 3 種類を区別します（`LinkResolution`）。発動の無効（`activationNegated`）、リンクの効果の無効（`effectNegated`）、発動元のカードの効果の無効（`instanceNegated`。期間付きで `negatedEffects` に残ります）です。発動元を破壊しただけでは、リンクは無効にならずに解決します（発動元が場に残っていることを要する効果は、定義の `checkPresence` の節で確かめます）。無効の種類は、回数の確定と解放にも影響します。

#### 回数・宣言・制約

回数制限（`UsagePolicy`）は、数える範囲（`scope` のプレイヤー・グループ・カード名・個体・場に出た時点）、期間、上限、消費する時点（`consumeOn`）を定義に持ちます。発動時に回数を仮押さえし、`consumeOn` に応じて次のように扱います。

- `use`: 発動した時点で消費します。後で無効になっても戻りません。
- `successfulActivation`: 発動が無効になれば解放し、それ以外（効果の無効を含む）は解決時に確定します。
- `application`: 効果を通常どおり適用したときだけ消費し、無効になれば解放します。

公式 Q&A で「発動」と「使用」の数え方が異なるため、この区別を定義に持たせています。各手で起きた変化は、`UsageTransition` として記録に残ります。カード名の宣言は `declarations` に、効果で始まった制約は `restrictions`（`ActiveRestriction`）に入り、制約は定義の `duration` に従って切れます。

#### 枝・前提・着地点

手順は `parentId` で木になり、枝（`Branch`）は先端（`tip`）の手順を指します。初手から分岐点までの手順は複製せず、各枝が共有します。枝は、ID と版（`revision`）、初手（`openingId`）、MD か紙 OCG か（`context`）、分岐点（`fork`）、到達目標（`goal`）、マスカン候補（`criticalWindows`）、メモの番号（`memo`）、記録者の注記（`notes`。妨害の内容、未確認の条件、停止の理由）を持ちます。例のルートは `test/fixtures/routes/` にあります（メディウスの比較元のルートと 3 つの分岐、絢嵐十二獣のルート）。

分岐点（`ForkPoint`）は 2 種類です。

- 応答の機会（`window`）: リンクを積んで、相手が応答できる時点です。例のメディウスのルートでは、メディウス①の発動を共有し、手札誘発なしのルートと 3 種類の手札誘発の分岐を同じ機会から分けています。
- 選択（`choice`）: 同じ手で別の選択をする場合です。選択を含む一手を差し替えます。

`forkBranch` は、分岐した枝と、分岐点までの盤面を返します。その後の手は、呼び出し元が `applyNode` で足します。

前提（`BranchPremise`）は、その手から先の経路だけに入るカードや仮定です。相手の手札誘発は、`introduce` でその手の時点の相手の手札に加えます。無名のカードの属性について仮定を置くときは `assumeAttributes` を使い、仮定は着地点の未確認の条件に残ります。手順が参照できる個体は、初手、デッキ、自分の経路上の前提にあるものだけです。別の枝の前提で入れたカードを参照すると拒否します。

着地点（`Landing`）は、比較のために盤面を投影したものです（`projectLanding`）。場・手札・墓地・除外・エクストラデッキの各カード（当時の表示名と、手札ならその実験で使えるか）、消費した回数、宣言、制約、無効、手動処理をした手順、記録者の注記、比較元のルート（`baseline`）を持ちます。保存するときに先端の閲覧用の記録（`HistoricalView` の `landing`）に入れるので、カタログがなくても開けます（`getArchivedLanding`）。2 つの着地点の違いは、`compareLandings(before, after)` が、領域ごとのカード、素材、手札の使用可否、回数、制約、無効、手動処理、未確認の条件に分けて返します。比較元のルートは、保存の索引の `baseline` で、枝の版と先端まで固定します。

手順を直すときは、次の 2 つを分けています。

- 共有している手順の訂正（`correctSharedStep(archive, edit, revision, catalog)`）: 指定した手順を差し替えるか（`replace`）、その直前に手を挿入して（`insertBefore`）、そこを通る現行の枝を新しい版にします。子孫の手順は新しい ID にして再確認します。旧版の枝は `previousRevision` でたどれ、そのまま開けます。
- 別の手を試す（`forkBranch`）: 元の枝はそのまま残し、新しい枝を足します。

### 判定と状態

判定（`Judgment`）は、記録が読めるか・矛盾していないかとは別に、その手をルールに照らしてどう評価できるかを表します。状態（`JudgmentStatus`）は 5 つです。

| 状態 | 意味 | 例 |
|---|---|---|
| `合法` | この段階で照合した範囲（選択・処理・回数・宣言・制約が定義と合っているか）で矛盾がない | 解決の各節が定義どおり |
| `条件を満たさない` | 定義やルールの条件に反すると分かっている | 回数制限に達した、使わないと決めた手札をコストにした、制約に反する召喚 |
| `情報不足` | 判定に要る事実が記録から分からない。分からない事実を理由と `factKey` で示す | 種類の分からない無名のカードをコストにした、参照した定義の版がない |
| `自動判定未対応` | この段階では評価しない述語がある | 未対応の発動条件、対象の適法性（判定器の版 5 以前）、カード固有の対象条件（版 6）、`unsupported` の節 |
| `ルール上不可能` | 盤面の不変条件に反する。どの不変条件かを示す | 記録した移動元にないカードを動かした、残りがないデッキからドローした、埋まっているゾーンに置いた |

状態は次の順で決めます。

- 既知の違反（`ルール上不可能`・`条件を満たさない`）が 1 つでもあれば、その一手は確定せず、失敗として返します。同じ手の別の述語が `自動判定未対応` や `情報不足` でも、違反を優先します。
- 照合に要る事実が欠けて手を進められないとき（デッキの残りの枚数が分からないドローなど）は、`情報不足` の失敗として返します。
- 確定できた手には、参照した定義の版が見つからないこと、照合の途中で分からなかった事実、評価していない発動条件、未対応の節の順に、先に当てはまったものの状態を付けます。どれもなければ `合法` です（`history/bindClauses.ts` の `judgeBinding`）。
- 判定器の版 5 では、選んだ対象が選択条件（`selector`）を満たしても、その手は `自動判定未対応` です。選択条件を確かめる情報が足りなければ、`情報不足` として発動を受け付けません。版 6 からは、発動を確定するときに、選んだ対象を 1 枚ずつ選択条件と照合します。対象の情報が足りない場合は `情報不足` として記録し、発動を受け付けます。対象を確認できても、発動のタイミングが未確認なら `自動判定未対応` です。

各判定は、範囲（`scope` の `move`・`clause`・`condition`・`invariant`）と由来（`origin`）を持ちます。由来は、確定時に記録した判定（`recorded`）、再生や再確認で計算し直した判定（`recomputed`）、手動処理で確定した手の判定（`manual`）です。確定時の判定は閲覧用の記録（`HistoricalView` の `judgment`）に保存し、再生や再確認の結果で上書きしません。

失敗のコードから状態への対応は、`history/historyMessages.ts` の `failNode` と `operations/operationMessages.ts` の `failOperation` で決めています。コードを足すときは、ここで状態を選び、同じファイルの表に日本語の理由を足します。

#### 発動条件

判定器の版 5 から、定義のある効果を選んだときと確定するときに、`checkActivationConditions` で発動条件を照合します。確定時に使うのは、その手の前提を反映し、コストを支払う前の盤面です。付与された効果では、付与を受けて発動するカードを発動元とします。

`present` は指定枚数以上、`absent` は 0 枚で条件を満たします。`all` はすべて、`any` は少なくとも 1 つの条件を満たす必要があります。効果を選んだ時点で条件を満たさないと分かれば、コストを選ぶ前に理由を示して発動を止めます。

効果を選ぶ時点では、これから宣言するカード名を使う条件の判定を保留します。確定時と再判定時には、その手で宣言したカード名を使い、コストを支払う前の盤面で条件を照合します。非公開のカードや未収録の属性のために判定できない場合は、`情報不足` として記録を続けます。`summoned`・`respondsTo`・`unsupported` は `自動判定未対応` です。いずれも、その条件だけを理由に発動や誘発順の選択を止めません。

#### 判定器の版 6 と応答の照会

モンスターゾーンで発動するモンスター効果は、コストを支払う前の発動元が表側表示かを確認します。発動元の裏側表示を求める `present` 条件を含む選択肢が成立する場合や、発動元を同じゾーンで表側にする必須コストがある場合は、裏側から発動できます。必須コストには、発動元だけを 1 枚選ぶ手順も含みます。コストの選択条件に裏側表示を重ねて指定する必要はありません。表側にするかどうかを選べる場合や、未対応の発動条件・発動手順に例外が含まれるか分からない場合は、判定を保留し、手動処理で記録できます。ほかの発動条件を満たさないと分かれば、発動元の表裏や所在が不明でも発動を拒否します。

手札から魔法・罠カードを発動するときは、自分の手札から自分の魔法＆罠ゾーンかフィールドゾーンに表側表示で置きます。配置前にそのカードが自分の手札を離れた場合は、手札に戻しても発動できません。ドロー結果の ID と元の個体の ID が同じカードを指す場合は、どちらで移動を記録しても同じ判定になります。手札を離れたのが発動したカードか別の 1 枚かを特定できない場合は、`情報不足` として記録します。どちらの可能性も残るため、後の手でカードを公開できます。応答の照会では、発動元の所在や表裏を確認できず、ほかに不成立の理由がない場合は `undecidable` を返します。

`checkResponseWindow(state, window, player, catalog)` は、指定した応答の機会に手札から応答できない理由を返します。機会が開いていれば戻り値は `undefined` です。チェーンと履歴、誘発順、手札からの発動を一律に禁じる制約を確認します。カードによって適用が変わる制約は、そのカードを選んだ時点で確認します。

`queryResponseEligibility(state, window, effect, catalog, { player })` は、指定した版のカードが手札にあると仮定し、その機会に発動できるかを返します。`kind` は `can`・`cannot`・`undecidable` のいずれかです。`code` と `reason` は判定の理由、`facts` は応答先・手札の仮定・参照した定義など、`missingFacts` は確認できなかった情報です。セット済みの個体について調べる場合は `{ player, source }` を渡します。

照会では元の盤面を保ち、指定した機会に発動する手を試算します。発動条件、使用回数、選択、コストを確かめた場合にだけ `can` を返します。`cannot` を返すのは、応答の機会が一致しない場合（誘発順・チェーン・デュエル終了を含む）、配置前の発動タイミングや応答先が条件に合わない場合、手札からの配置が必須の処理だけで不正と分かる場合、使用回数の上限に達した場合、コストを払う前の発動条件を満たさない場合、制約で発動元の発動が禁止されている場合、選択に左右されない必須コストを払えない場合、または記録されたセットターンでは発動できない場合に限ります。それ以外の理由で試算に失敗した場合や、手札からの発動を許可する効果や効果の付与元に候補があり、その候補を使った発動を確かめていない場合は `undecidable` を返します。`missingFacts` には確認できなかった情報と、関係する節や選択を示します。解決時の成否は判定の対象外です。発動時に対象を選ぶときも、確定時に同じ条件で各対象を照合します。対象の情報が足りない場合は、その旨を記録して確定を続けます。

デッキの条件は、片方のプレイヤーのメインデッキに指定の CID が 1 枚以上あるか、または 0 枚かを `queryDeckPresence` で調べます。複数の CID、属性、複数の領域、2 枚以上などを指定した条件は判定を保留します。`outsideDamageStep` はメインフェイズなどでは成立します。バトルフェイズでステップが分からない場合は判定を保留します。旧版の手は、手札からの発動を許可する効果の条件も含め、記録された版で再生します。

版 6 では、罠カードを手札から発動するとき、そのカードの定義にある発動元の配置と発動条件を確認します。セット済みの発動元が必須で、ほかのカードによる許可も除外できるときは `cannot` を返します。手札からの発動が許可されても、対象やタイミングの条件は満たす必要があります。

ほかのカードによる許可を調べるときは、場の表側表示のカードに加え、墓地や表側で除外されているカードも確認します。場以外では、カードを特定でき、その場所で適用される可能性のある永続効果の処理が未対応か未登録なら、判定を保留します。場以外で効果の定義が 1 件もないカードは、許可の根拠に含めません。発動元が場を離れても、解決済みの効果による許可は残ることがあります。

手動処理などで許可が残っている可能性があるときや、発動方法の記録が足りないときは判定を保留します。確認できない発動は「手動処理で記録する」で根拠を残せます。プレイヤーがこの方法で記述した発動を再生するときは、記録後に追加された効果の定義によって、その手を拒否しません。現在の定義での再確認は、記録の再生とは別に行います。

分岐では「警戒している誘発」を設定順に表示します。警戒していないカードは `queryUnwarnedResponses` で調べ、発動できる効果があれば「定義のある誘発」に、発動を確認できた効果がなく判定を保留した効果があれば「確かめられない誘発」に、カタログ順で表示します。空の一覧は省き、最後の「名前で探す」ではすべてのカードを検索できます。手順一覧で撃ち所を示すのは、警戒しているカードの発動を確認できたときだけです。

版 6 の応答条件は次のように定義します。

- `respondedResolution.actions` は、直前のリンクが参照する版の解決時の節を調べます。ドロー、移動（移動元・移動先・理由）、召喚（召喚元・方法）のいずれかが一致すれば成立します。発動時に宣言した選択肢はその記録に従い、解決時に選ぶ候補はどれも照合します。コストや別の効果の節は含めません。手動で記述した効果や未対応の節があり、一致する処理を確認できない場合は判定を保留します。
  - デッキからの特殊召喚は、召喚前からモンスターのカードが該当します。魔法・罠をモンスター扱いで特殊召喚する処理は含みません。召喚元での種類を選択条件や指定されたカードの定義から特定できない場合は、判定を保留します。
  - `summon.materials.choiceKey` が指す選択で、素材をどの領域から使えるかを確認します。デッキのカードを融合素材として墓地へ送る処理は `send` と `material` に該当します。儀式召喚のためにデッキのモンスターをリリースする処理は、墓地へ置かれても `release` だけに該当します。他の召喚方法の素材や、召喚方法の記録がない素材の移動については、墓地へ置かれることだけでは `send` と判定できません。儀式召喚の `summon.materials` は、素材をリリースする処理として扱います。素材をリリースせずに墓地へ送る・除外するなどして儀式召喚する効果は、素材の移動を別の `move` の節（`reason: 'send'` など）として書き、召喚の節には `materials` を付けません。
  - 発動時に選んだ対象を解決時に移動したり素材にしたりする場合は、対象を選んだときの領域を照合します。複数の領域から選べる対象で、どこから選んだかを記録から特定できない場合は、判定を保留します。
- `respondedFieldEffect` は、直前の効果の領域（`domains`）、発動した場所と表示形式（`source`）、その登場が場に残っているかを照合します。魔法・罠カード自体の発動はこの条件を満たしません。
- `controlsNoCards` は、発動するプレイヤーが場のカードを 1 枚もコントロールしていないときに成立します。セットされたカードも数えます。
- `outsideCounterTrapResponse` は、直前のリンクがカウンター罠のカードの発動なら成立しません。`assembleCatalog` は罠の種類をカードデータから補います。種類を特定できない罠カードの発動には `trap-subtype-unknown` を返します。
- `targetAvailable` には、コストを払う前から対象が必要な場合に、その対象を選ぶ発動時の節と選択項目（`clauseKey`・`choiceKey`）を指定します。対象の `selector.forEffectNegation` は、効果がすでに無効になっている登場と、デュアルモンスター以外の通常モンスター（トークンを含む）を除きます。個体の種類が分からない場合は判定を保留します。確定時には実際に選んだ個体を同じ条件で照合します。

### 手動処理

共通の操作で表せない節（`capability: 'unsupported'`）を含む手を、自動の手として確定しようとすると、`applyNode` は `manual-required`（`自動判定未対応`）で止まります。プレイヤーが処理した結果を記録するときは、同じ手に `processing: { mode: 'manual', … }`（`ProcessingMode`）を付けて確定し直します。手動の記録には、確定した手順（`committedAt`）、プレイヤーが選んだ内容（`playerChoice`）、根拠の説明（`evidenceNote`）と出典（`evidenceIds`）、残った不明点（`remainingUnknowns`）が要ります。

- 手動処理の手でも、実際の操作は節の結果に書き、同じ reducer で盤面に当てます。手動処理にしても、移動元にないカードの移動や回数の超過は拒否します。
- 手動処理かどうかは、確定したときの記録（`processing` と、どの効果のどの節を手動にしたかを示す `manualClauses`）として保存し、今のカタログから導き直しません。後で定義が自動の処理に対応しても、当時のラベルは変わりません。
- 保存するとき（`createRouteArchive`）、手動処理の手には `手動処理`、その手を経路に含む着地点には `手動処理を含む` のラベルを、閲覧用の記録に固定します。着地点は、手動処理をした手順の ID（`manualNodeIds`）も持ちます。手動処理より前に分かれた枝には付きません。ラベルは `getProcessingLabels` で選びます。
- `remainingUnknowns` は、着地点の未確認の条件に引き継ぎます。
- 新しいカタログで手動の節を自動で確かめられるようになったかは、`recheckManualNode` が `now-verifiable`・`not-verifiable` として別に報告します（`rejudgeBranch` の結果の `manual`）。元の手動処理のラベルは消しません。

速攻魔法を手札から発動できる許可のように、手の前提になる許可を自動で確かめられないときも、同じ手動処理で記録します（`manualPermission`）。

プレイヤーが効果や召喚手順を自分で記述する場合は、定義の有無にかかわらず `playerDescribed` を使えます。発動では `describePlayerEffect` に発動元のカード、手順 ID、効果の種類、任意の名前を渡し、結果を `link.effect` に入れます。`link.source` はコストを払う前の所在です。`playerDescribed` の `effectKey` は個体 ID、`revision` は記述を作った手順 ID です。カード名が不明なときは `konamiId` を `0` として区別します。チェーンを作らない手順は `lifecycle.description` に個体と所在を記録します。どちらも本人が所有する手札・場・墓地・除外・エクストラデッキのカードを指定します。場では本人がコントロールしている必要があります。

発動・解決・召喚手順の各手に、行った操作と空欄でない `playerChoice`・`evidenceNote` を記録します。出典と残った不明点は空配列でも構いません。解決は元のリンクを指定し、確定時に `description: 'playerDescribed'` が付きます。判定は「自動判定未対応」で、定義を追加した後も再確認の結果は `not-verifiable` です。定義の版や使用回数は指定しません。新しい制約を追加する操作や、記述した効果を同時発動の順序（`triggerOrder`）に入れることはできません。

魔法・罠カード自体を発動するときは、`activation` に `sendToGraveyard`（チェーン終了時に墓地へ送る）か `stayOnField`（場に残す）を選びます。発動時には `place`・`rule` で自分のゾーンに表側で置きます。セット済みなら同じ枠で表にします。墓地へ送る場合は、同じ登場のカードがまだ場にあれば、チェーン終了時の操作にその移動が必要です。墓地などで魔法・罠の効果だけを発動するときは `effect` を選びます。

ペンデュラムモンスターを魔法カードとして発動するときは、`stayOnField` を選びます。`position` を `pendulum` にして、自分の魔法＆罠ゾーンの左端か右端に表側で置きます。

定義を参照する記録で指定した版が見つからない場合、自動の発動は節が空なら「情報不足」（`definition-missing`）で確定できます。参照先を確認できない節の操作を新たに確定しようとすると、自動でも手動でも拒否されます。手動にする節自体がないときは `manual-clause-mismatch` です。過去の記録の再生では、共通ルールを満たす記録済みの操作を適用し、見つからない版を「情報不足」として返します。

### 乱数と見えない情報

- 乱数は `RandomSource`（`(exclusiveMax) => number`）として引数で渡します。無作為の初手（`OpeningRequest` の `sampled`）は、引いた結果を `Opening` に保存し、再生では乱数を使いません。分岐や開き直しでも、保存した結果を使います。
- ドローとデッキの上からの除外は、結果ごとに `CardOutcome` を記録します。抽選した（`sampled`）、場面のために指定した（`specified`）、分からない（`unknown`）の 3 種類です。分からないドローは、デッキの 1 枚を減らしたうえで、その 1 枚になり得る個体の候補（`candidates`）を残します。「その他のカード」のような無名のカードにはしません。後で公開した（`reveal` の `observedInstanceId`）ときに、候補が絞られます。シャッフルも、結果が分かるか（`sampled`・`specified`）、分からないか（`unknown`）を記録します。
- 誰が何を知っているかは、プレイヤーごとのデッキの順序の知識（`deckKnowledgeByViewer`）と、各カードを知っているプレイヤー（`knownTo`）で持ちます。再生用の実際の順序（`recordedDeckOrder`）は、プレイヤーに公開した順序と別に持ちます。
- 指定したカードがデッキに残っているかは、`queryDeckPresence(state, konamiId, catalog, player, viewer)` が、ある（`present`）・ない（`absent`）・分からない（`undetermined`、`情報不足`）の 3 つで答えます。分からないドローが 2 回あると、1 回ずつでは正しく見えても、合わせると同じカードを二重に数えることがあります。そのため、個体の割り当て（`IdentityLayout`）の組をまとめて調べています。
- 割り当ての組の数は、視点ごとに `MAX_IDENTITY_LAYOUTS`（12）までにしています。超えた視点（`limitedViews`）では、各枠の候補を安全側に広げ、ある・ないを言い切れなければ `情報不足` と答えます。実際の履歴は、検証のために矛盾のない一案を残します。カードをデッキに戻す操作を繰り返すと組が指数的に増え、上限を置く前は 200 手の再生に 27 秒かかったためです。上限や割り当ての扱いを変えるときは、矛盾した記録を通さないこと、ある・ないを誤って答えないことを、`test/core/deckOutcomes.test.ts` などのテストで確かめます。
- 判定器 6 では、選んだ時点でプレイヤーが知っている情報を使います。特定の 1 枚を選ぶには、どの履歴でもそのデッキに残っている必要があります。同じカードの代表を選ぶには、必要な枚数が同時に残っており、個体を入れ替えても、どちらのプレイヤーから見てもドローであり得るカード名、予約、処理中の選択や未解決のリンクの対象、個体ごとの回数制限、既知の順序、後から公開できる結果が変わらないことが必要です。一度引いてデッキに戻しただけで、その後の位置も分からない場合、その履歴だけでは個体を区別しません。名前を指定しない選択では、部分登録の「その他」も、不明のドロー後に残ったデッキの枠も、正体を決めずに選べます。
- 手動処理の移動元、効果の引数、カードや対象の選択に同じ照合を使います。判定器 6 で新しい手を確定するときは、カードや対象の選択ごとに、自分のデッキ・相手のデッキ・デッキ以外のどこから選んだかを記録します。領域が混在する選択では、選んだカードの順に記録します。選択元のない旧記録は、記録した操作、当時の定義と選んだ時点の盤面から選択元を復元します。解決時の選択には、そのリンクの発動時に固定した効果の版を使います。訂正後の再判定にも元の選択元を引き継ぎ、選択で分岐するときは共通部分のカードと選択元の両方を照合します。選択の後にカードが移動した場合、召喚素材の所在は召喚する時点で確かめます。選択元が分かっていて現行の選択条件に合わないときは「条件を満たさない」になります。選択元を復元できないときや、選んだ個体が残っているか分からないときは「情報不足」、選んだ名前のカードが残っていないと分かるときは「条件を満たさない」で止まり、後続の手は再確認を待ちます。ドロー・デッキの上からの除外・公開は、記録した結果を観測として扱います。判定器 5 以前の記録は当時の規則で再生します。
- 部分登録のデッキでは、無名の枠も、分かっている種類（例 魔法・罠）ごとに枚数を持てます。種類が分からない無名のカードをコストにすると `情報不足` になります。初手のうち、その実験で使わないと決めた手札（`HandUse` の `reserved`）をコストや素材にすると `条件を満たさない` になります。

### 保存の形式・版・読み取りの役割

#### 保存の単位

保存の単位は `RouteArchive` です。索引（`index`。`ArchiveIndex`）、構築の版（`decks`）、初手（`openings`）、枝（`branches`）、手順（`nodes`）、出典（`evidence`）を持ちます。各手順（`HistoryNode`）は、再生用の記録（`executable`。`ExecutableNode`）と閲覧用の記録（`historical`。`HistoricalView`）を別々に持ちます。閲覧用の記録は、要約、当時の判定、ラベル、日本語の理由、先端なら着地点です。保存は `createRouteArchive(baseline, entries, alternatives)` で行い、比較元のルートを明示して、共有する手順と初手を枝ごとに複製せずに索引を作ります。

`readArchive(input)` は、まず索引を読み、次に各記録を 1 件ずつ別々に復号します。結果の `ReadArchive` は記録ごとに成功か失敗（`DecodeResult`）を持つので、壊れた記録は、それを使う経路だけを止めます。

- 再生用の記録が壊れた手順は、その手順と子孫の再生を止めますが、各手順の閲覧用の記録は開けます。
- 関係のない枝は、そのまま開けて再生できます。
- 読み取りではカタログを照合しません。今のカタログにない CID を含む記録も開けます。カタログとの照合は、取り込みや再確認のときに `checkCatalogReferences(record, catalog)` で行います。
- 全体を開けないのは、索引が読めないときと、保存形式の版が対応していないときだけです。

すべての記録がそろっている必要がある呼び出し元のために、1 件でも壊れていれば失敗する `decodeRouteArchive` もあります。

#### 読み取りの 3 つの役割

| 関数 | 使う定義 | 役割 |
|---|---|---|
| `readArchive(input)` | 使わない | 当時の要約・判定・ラベル・着地点を開く。着地点は `getArchivedLanding(view, branch)` で取り出す |
| `replayBranch(archive, ref, catalog)` | 各手順に記録した版 | 保存した初手と各手順の結果から、指定した版の枝の先端まで盤面を再生する |
| `rejudgeBranch(archive, ref, catalog)` | 渡したカタログの現行の版 | 各手順を現行の定義に結び直して評価し直し、当時の判定と比べる |

`rejudgeBranch` の結果（`BranchRejudgment`）は、判定・節・操作・回数が変わった手順（`changed`）、理由の文だけが変わった手順（`wordingOnly`）、前の手順が失敗したため評価できなかった子孫（`awaitingRecheck`）、最初に止まった箇所（`blockedAt`）、手動処理の再確認（`manual`）に分けて返します。当時の判定は書き換えません。

#### 版

次の版を、互いに独立して記録します。アプリのリリースの版とは連動しません。

- 保存形式の版: 索引の `saveFormatVersion` です。今は `'1'` で、`archive/decodeIndex.ts` の `SAVE_FORMAT_VERSION` と異なる版は読みません。保存の形を互換性のない形に変えるときに上げます。
- 構築の版: `DeckReference`（`deckId`・`revision`）です。初手は構築の版を指し、登録内容の写しを持ちます。
- 枝の版: `Branch` の `revision` です。訂正すると新しい版になり、旧版も開けます。
- 定義の版: 各効果の `revision` です。手順が参照する効果の版は `versions.definitions`（`EvaluationVersions`）に記録します。発動した効果の版はチェーンリンクの `effect` にも記録します。解決手順は、解決するリンクからその版を取得できるため、版一覧への再記録は任意です。節に `effect` がある場合は、そこに記録した版を使います。
- 判定器の版: 各手順の `versions.evaluator` です。新しく確定する手には `CURRENT_EVALUATOR_VERSION`（今は `'6'`）を入れ、再生では記録した値を使います。判定器の解釈を変えると保存済みの手の結果が変わる場合は、この版を上げ、古い版の手は古い解釈で再生します（例 `usesLegacySpellRules`）。版 4 から、本人は「使わない」と指定した手札のカードを召喚・セット・発動に使えません。コスト（`cause: 'cost'`）や召喚素材（`cause: 'summonMaterial'`）として手札を使うときは、移動の理由（`reason`）にかかわらず、この指定を確認します。相手のチェーンリンクの発動時や解決時に、その効果（`cause: 'effect'`）で動かす場合は、この制限を受けません。版 1〜3 の手順は、当時のコストと召喚素材の制限で再生します。版 4 以前の手順の再生では、効果自身の発動条件は照合しません。`rejudgeBranch` は現行版で再確認し、当時の判定を残したまま差を返します。
- ルールの版: 各手順の `versions.rules` です。記録はしますが、今の判定器はまだ解釈していません。
- 環境: `RulesContext`（MD か紙 OCG か、リスト名、適用日、枚数制限）を、構築の版・枝・出典・索引に記録します。

効果の定義を直すときは、`revision` を上げた定義を `effects` に置き、前の定義を `previousEffects` に移します。`replayBranch` は記録した版を `effects` と `previousEffects` の両方から探すので、保存済みのルートを当時の定義で再生できます。`rejudgeBranch` は、`effects` だけから同じ効果（`effectKey`・`domain`・`printedLabel` が同じもの）を探して結び直します。効果を消すと、それを参照した手順は再確認で `情報不足`（`definition-missing`）と報告されますが、閲覧用の記録は開けます。

出典（`Evidence`）は、種類（`kind`。カードの本文、補足、公式 Q&A、局面への当てはめ、MD での観察）、URL、取得日（`capturedOn`）か資料の版（`sourceRevision`）、前提（`premises`）、元にした出典（`derivedFrom`）、未確認かどうか（`isUnconfirmed`）を持ちます。紙 OCG の裁定を MD の場面に当てはめた判断は、MD の実機で確かめるまで、未確認として記録します。

### カードをデータだけで追加する手順

T17 で《セイクリッド・シェラタン》を `data/catalog/constellar.json` に追加したときの手順です。`src/` は変えていません。

1. カード検索 MCP（`ocg-cards`）で、カードの本文・補足・関係する Q&A を確かめ、CID と公式の URL を控えます。
2. テーマごとのファイル（`data/catalog/<テーマ>.json`。なければ新しく作ります）の `cards` に、`CardDefinition` を足します。`konamiId`・`name`・`aliases`・`attributes`（種類、種族、属性、レベル、カテゴリなど）・`revision`・`evidenceIds`・`effects` を書きます。
3. 効果ごとに `EffectDefinition` を書きます。`effectKey`（英語の安定したキー）、`printedLabel`、`domain`、`revision`（最初は `"1"`）、`timing`、`conditions`、`clauses`、`usage` です。発動条件は `Condition` で表します（「発動条件」の節）。節は処理の順に並べ、`phase`・`isMandatory`・`choices`・`action`・`evidenceId` を書きます。
4. 共通の操作（`ClauseAction`）で表せない節は、`capability: 'unsupported'` と原文（`sourceText`）にします。その節は、プレイヤーが手動処理で記録します。
5. 同じファイルの `evidence` に出典を足します。カードの本文と補足は `cardText`・`supplement`、個別の Q&A は `officialQa` です。定義から参照する出典の ID が、どれかのファイルにすべてあるようにします。
6. 読み込みを確かめます。`data/catalog/*.json` の `cards` と `evidence` をすべてまとめて `decodeCatalog` に渡し、`checkCatalogReferences(catalog, catalog)` が空になることを確かめます。`src/core/` はファイルを読まないので、ファイルを集めるのは呼び出し元です（テストでは `import.meta.glob`）。
7. 通常の入口でルートを作るテストを書きます。`startOpening` で初手を作り、`applyNode` で手を確定し、`createRouteArchive` で保存し、JSON にしてから `readArchive` で読み、`replayBranch` で再生します。定義と矛盾する記録が拒否されることも確かめます。T17 では、1 枚を手札に加える効果で 2 枚を加えた記録が `clause-quantity-invalid` で拒否され、定義の上限だけを 2 にすると同じ記録が通ることを確かめました（`test/core/dataOnlyExtension.test.ts`）。

`kind: 'option'` の選択肢には、`whenOption` で結び付いた処理の種類、カード、移動元・移動先、枚数が表示されます。これだけでは区別できない選択肢に、`optionLabels` でキーに対応する日本語の表示名を付けます。表示名だけを追加するときは、効果の `revision` は変えません。

既存の共通の操作では表せず、他のカードでも同じ処理が出てくる場合は、共通の操作（`ClauseAction` と `RecordedOperation` の種類、それを当てる reducer）を足します。そのカードのためだけの分岐は書きません。

### 次の段階に回したもの

段階 1 で作ったのは、記録の形式、その検証、盤面の再生までです。段階 2 では、カードデータの取り込み、デッキの登録、初手、展開の入力（相手が応答しない基準のルートを着地点まで）の画面を足しました（「展開の入力（`src/moves/`）」の節）。次のものは、まだ作っていません。

- 召喚をきっかけとする条件や、上記の応答条件・対象の選択条件で表せない効果の自動判定。
- 候補手やサーチ先の列挙、手の提案。展開の入力の候補は広めに出し、合わない選択はコアの判定で止めます。
- 着地点の比較、到達目標、「マスカン候補」の印（設計課題 13・14）。応答の機会からの枝（相手の手札誘発の発動）、選択の分岐、枝の一覧は、画面で作れます（「画面（`src/ui/route/`）」の節）。
- 妨害の数の自動集計、妨害どうしの依存の分析、知らないルートの探索、貫通する確率。
- 画面での途中の手の訂正と挿入（中核の `correctSharedStep` はあります）。
- 保存先、サーバー、本人確認、スマートフォンでの閲覧、ニューロンのデッキの取り込み。
- ターンの終了、相手のターン、バトルフェイズ、メインフェイズ 1 以外のフェイズ。
- 「その他」の 1 枚を特定のカードとみなす前提（`assumeAttributes` に CID を指定するもの）と、名前の分かるカードの欠けた事実をプレイヤーが確かめる入力。
- テルミナスなど、残りの代表的な初動のルート。
- ルールの版（`versions.rules`）の解釈。

## 日本語のカードデータとデッキのカタログ

`public/data/cards.ja.json` には、yaml-yugi から取得した日本語名とカードの種類・種族・属性などを CID ごとに収録します。`npm run fetch:cards` で元データを取得し、`npm run build:cards` で再生成します。手元の元データを使う場合は `npm run build:cards -- "元データのパス"` を実行します。

`loadAuthoredCatalog`（`src/catalog/loadAuthoredCatalog.ts`）は `data/catalog/*.json` を検証してまとめます。`assembleCatalog`（`src/catalog/assembleCatalog.ts`）には、使いたい CID の一覧、`createCardDb` の戻り値、検証済みの定義を渡します。効果がデッキ外のカードを参照できるよう、すべての登録済みの定義と出典を残します。

戻り値の `requested` で、指定した CID ごとに定義の由来を確認できます。`authored` は登録済みの定義、`base` はカードデータから作った効果のない定義、`missing` はどちらにもないカードです。`hasEffectDefinitions` は現在の `effects` が 1 件以上あるときだけ真になります。カードデータとの食い違いは `diagnostics` に記録し、判定には登録済みの定義を使います。

「特殊召喚」の分類には、[公式カードデータベースの検索結果](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=1&request_locale=ja&other=16&rp=100)を使います。`npm run fetch:cards` は全ページを照合し、取得元・確認日時・ページ数・総件数・CID の一覧を `data-src/official-special-summon.json` に保存します。

`cards.ja.json` の `specialSummonList` には、適用した一覧の確認日時（`checkedAt`）と総件数（`count`）を記録します。一覧がない場合は `null` です。この項目がない旧ファイルも読み込めます。`createCardDb` はどちらの場合も `specialSummonList` に `null` を返します。

基礎情報から作る定義の版は、カードデータの生成日時（`generatedAt`）です。確認できない項目は省き、カテゴリも推測せず、判定時に「情報不足」と扱えるようにします。

モンスターの種類を読み取れた行には `monsterTypes` を収録します。公式の一覧を適用したときは、掲載されたモンスターの種類の末尾に `special` を加え、種類を読み取れた全行の `hasCompleteMonsterTypes` を `true` にします。一覧を適用していない場合は `false` です。種類を読み取れない行では両方の項目を省きます。そのモンスターの基礎定義では `hasCompleteMonsterTypes` は `false` で、通常召喚できるかは未確認のままです。

## デッキの下書きと初手（`src/deck/`・`src/opening/`）

`src/deck/` は、画面で編集するデッキの下書き、その検証、コアの `DeckVersion` への変換をまとめたコードです。`src/opening/` は、変換した版から初手を作り、表示用に要約します。どちらも React・DOM・`crypto` の大域を使わないので、Node のテスト（`test/deck/`・`test/opening/`）で動きます。画面は `src/ui/deck/DeckWorkspace.tsx` が持ち、デッキの下書き・指定中の手札・作った初手を 1 つの state（`DeckWorkspaceState`）に置いて、操作ごとに一度だけ更新します。

警戒する手札誘発の設定（設計課題 12）は、デッキをまたいで共有するため、`DeckWorkspace` の上の `src/ui/EditorWorkspace.tsx` が持ちます。設定の形（環境と、デッキの ID ごとの追加・解除）は `src/ui/deck/warningWorkspace.ts` の `WarningWorkspace` で、操作は `reduceWarnings` が `src/warnings/` の関数（`createWarningEnvironment`・`setEnvironmentWarning`・`setDeckWarning`・`resetDeckWarning`・`deleteWarningEnvironment` など）に振り分けます。このデッキで警戒する CID は `getEffectiveWarnings`（環境 ∪ 追加 − 解除）です。デッキの登録の中の「警戒する誘発」（`DeckWarnings`）が、環境の選択・作成・名前の変更・削除、環境の誘発とこのデッキでの変更の一覧、カード検索（`CardSearchPanel`）からの追加を描きます。`useDeckWarnings` は、設定を変えてこのデッキで警戒する CID が変わったとき、同じ操作で展開の入力に `setWarned` を送ります。

- 下書き（`DeckDraft`）: `deckId`（ページを開くたびに 1 つ作ります）、`revision`、ルールの形式（`MD`・`OCG`）、登録方法（`full`・`partial`）、部分登録のメインデッキの枚数、区分ごとの記名行（同じ区分の同じ CID は 1 行）、種類だけの枠を持ちます。`addCard`・`setCardCount` などの操作は、新しい下書きを返します。内容が変わったときだけ `revision` が 1 増え、何も変えない操作では増えません。下書きは保存しません。
- 検証: `validateDeckDraft(draft, getCard)` が、すべての問題を一度に返します。問題は英語のコード、日本語の理由、区分、CID か枠の位置を持ちます。メイン 40〜60 枚、エクストラ・サイド 15 枚、同名 3 枚の上限は `deckRules.ts` の `deckLimits` に、理由の文は `deckMessages.ts` にまとめています。入れられる区分は `getAllowedSections` が、カードデータの種類から決めます（融合・シンクロ・エクシーズ・リンクはエクストラ、それ以外はメイン、紙の OCG ならサイドも）。同名の上限は、日本語名が同じカードを CID が違ってもまとめて数えます。モンスターの種類がカードデータに無いカードはエクストラに入れられないこと、マスターデュエルのサイドデッキ、部分登録以外の種類だけの枠、正の整数でない枚数も問題にします。
- 変換: `convertDeckDraft(draft, getCard)` は、問題があれば `{ ok: false, problems }` を、無ければ `DeckVersion` を返します。`revision` は文字列にします。部分登録のメインは、記名行の後に種類だけの枠を並べ、すべてに `certainty: 'exact'` を付けます。この並びの位置が、初手の指定で枠を指す `entryIndex` になります。「魔法・罠」の枠は `kinds: ['spell', 'trap']` です。コアの `decodeDeckVersion` は、この検証の一部（区分内の重複、CID ごとの 3 枚、合計）しか確かめないため、アプリ側の検証を関門にしています。下書きを作るほかの入口（後で足すニューロンからの取り込みなど）も、同じ `convertDeckDraft` を通すようにします。
- 指定の初手: `createSpecifiedPicks(reference)` で、選択を作った版（`DeckReference`）に結び付けます。`listOpeningCandidates`・`pickOpeningCard`・`makeSpecifiedOpening` は、別の版の選択を `different-deck-version` で拒否します。種類だけの枠は位置で指すので、編集で位置がずれた選択を別の版に持ち越さないためです。画面は、下書きが変わった更新の中で、選択を新しい版の空の選択に置き換え（`src/ui/opening/openingWorkspace.ts` の `followDeckChange`）、「デッキを変更したため、手札の選択を取り消しました」と知らせます。
- ランダムの初手: `makeRandomOpening(deck, id, random)` は、`startOpening` を 1 回呼びます。本番の乱数は `createCryptoRandomSource()` で、`crypto.getRandomValues` の 1 バイトのうち、上限で割り切れる範囲だけを使います（範囲外は引き直す棄却法で、剰余の偏りを出しません）。引いた結果は `Opening` に記録し、後の再生では乱数を使いません。画面では、乱数を state の更新関数の外で一度だけ使います。開発時の StrictMode で更新関数が二度呼ばれても、引き直さないようにするためです。テストでは `App`・`DeckWorkspace` の `random` に、決まった値を返す乱数を渡します。
- 「使わない」: `toggleOpeningUse(opening, position)` は、手札のその 1 枚の `use`（`available`・`reserved`）だけを変えた新しい `Opening` を返し、`createInitialState` で最初の盤面を作り直します。ID・作り方・構築の版・個体・残りのデッキは変えず、乱数も使いません。
- 表示と変更前の版: `summarizeOpening(opening, current, getCard)` は、手札と残りの枚数を記録だけから数え、記録の `deck` と今の下書きの `deckId`・`revision` を比べて `isFromEarlierVersion` を返します。画面は、これが真のときに「この初手は変更前のデッキから作られています」と表示します。今の下書きに問題があっても、作った初手の表示と「使わない」の切り替えはできます。残しておく初手は、最後に作った 1 つだけです。

## 展開の入力（`src/moves/`）

`src/moves/` は、初手から一手ずつ記録する基準のルート（相手が応答しないルート）を組み立てるコードです。React・DOM・`crypto` の大域を使わないので、Node のテスト（`test/moves/`）で動きます。外からは `src/moves/index.ts` から import します。画面（`src/ui/route/`）は、ここが返す問い・候補・プレビュー・拒否の理由を描くだけで、ルールを持ちません。判定はすべてコアの `applyNode` に任せます。処理は `ClauseAction`・`ChoiceDefinition`・`LifecyclePoint` の種類などの語彙だけで分け、カードや定義のキーでは分けません。「カード固有の処理を置かない」の節の確認は、`src/moves` と `src/ui/route` にも行います。

### 経路のセッション

`RouteSession`（`routeSession.ts`）は、初手を作ったデッキの版（`deck`）、初手（`opening`）、その版のカード（メイン・EX・サイド）から集めたカタログ（`catalog`）、カードデータの参照（`getCard`）、確定した手順（`nodes`）、プレイヤー操作の区切り（`actions`）、今の盤面（`state`）、採番の位置（`counter`）を持ちます。`startRouteSession(deck, opening, catalog, getCard)` で始めます。画面では `DeckWorkspace` が、初手と一緒に作ったときのデッキの版を持ち（「使わない」の切り替えでも保ちます）、`src/ui/route/routeWorkspace.ts` の `createRouteWorkspace` がその版からカタログを組み立てます。今のデッキの下書きからは作り直しません。

- プレイヤー操作: 1 回の操作で、1 つ以上の手順を記録します（例: 解決と、アプリが足したパス・チェーンの終わり）。`commitPlayerAction` と `startActionRecording` は、手順を順に `applyNode(…, 'commit')` に通し、すべて通ったときだけまとめて確定します。保存するのは `applyNode` が返した `executable` です（コアが足した手動処理の記録や、場に出た時点の固定を含みます）。
- 判定: 画面に出す判定は、`applyNode` が返したものです。判定を返さない手順（定義のない召喚・セット、パス、チェーンの終わり）は、閲覧用の記録に `自動判定未対応` と、確かめた内容を理由（`moveMessages.checked`）として記録します。`合法` にはしません。
- 取り消し: `undoPlayerAction` は、最後のプレイヤー操作で記録した手順をすべて外し、その操作の前の盤面に戻します。戻した盤面は、残りの手順を初手から再生した盤面と同じです。
- ID: 手順・チェーン・リンク・応答の機会・個体・制約の ID は `node:move-1` のように、1 つの採番器（`createStepSequence`）から振ります。取り消しても採番の位置は戻さず、ID を使い回しません。分岐から始めるセッション（`startWindowFork`）は、保存済みのルート全体の最大値（`readRouteCounter`）の次から振ります。場に出た時点の ID は `createFieldOccurrenceId` で作ります。
- 着地点: `recordLanding` は、チェーンが残っておらず、発動順を指定した誘発効果も残っていないときだけ記録できます（`getLandingProblem`）。今の経路を `createRouteArchive` で保存し、JSON にしてから `readArchive`・`replayBranch`・`projectLanding` で着地点を求め、先端の閲覧用の記録に入れます。手順は増やしません。後の操作で先端が変わると、着地点の表示は消えます（`clearTipLanding`）。`getRouteArchive` は今の経路の保存形式を返します（次の段階の分岐とテストが使います）。
- 盤面の表示: `projectBoard` は、領域ごとのカード（枠・表裏・表示形式・素材の重ね先・表示名・相手に見せたか・手札の「使わない」）と、デッキの残りの内訳（名前あり・種類だけ・その他・不明）を返します。表示名は、カタログ、カードデータ、「その他」などの無名の枠、「不明なカード」の順に決めます（`getBoardCardName`）。

### 応答の機会と、アプリが足す手順

プレイヤーが入力するのは、召喚・セットなどの手順、効果の発動（発動時の選択とコスト）、リンクへのチェーン、各リンクの解決時の決定（サーチ先、ドローの結果など）、発動する誘発効果とその順、手動処理、着地点の記録です。アプリは次の手順を足します。

- 召喚の後（`afterProcedure`）やチェーンの後（`afterChain`）の機会に、手順や `open` の効果を入力すると、その前に両者のパス（`pass`）を足します。パスの `actor` は、リンクの機会なら最後のリンクの発動者、それ以外はターンプレイヤーでない側です（`buildWindowPass`）。
- 機会にそのまま応える発動（召喚を受けた誘発効果、チェーンの直後の発動、リンクへのチェーン）は、`respondsTo` にその機会を記録し、パスを足しません。どちらの時点でも発動できる効果では、「この機会に発動する」か「両者がパスした後に発動する」かを尋ねます（`chooseActivationWindow`）。
- 「チェーンを解決する」では、新しいリンクの機会のパスを 1 つ足し、新しいリンクから順に `resolve` を記録します。最後のリンクの後に、終了時の処理（場に残った発動元を墓地へ送る）を含む `closeChain` を足します（`recordEffect.ts` の `closeChain`）。
- 手順やチェーンの後に発動できる誘発効果があれば、発動する効果とその順を尋ね、手順の `triggerOrder` に記録します（`triggerDraft.ts`）。

### 下書きの API

画面からの入力は、すべて下書き（`MoveDraft`）を通します。下書きは、入力の種類（`DraftRequest`: `procedure`・`activation`・`resolution`・`manualActivation`・`manualProcedure`）と、それまでの回答の列だけを持ちます。問いや候補、仮の盤面は保存しません。

- `startMoveDraft(request)` で始め、`answerMoveDraft(draft, answer)` で回答を 1 つ足し、`backMoveDraft(draft)` で 1 つ戻します。
- `readMoveDraft(session, draft, searchCards)` は、同じ盤面と回答の列から入力をたどり直し、次の問い（`question`）、止まった理由（`refusal`）、確定できる内容（`complete`）のどれかを、ここまでの操作と盤面（`preview`）と一緒に返します。`commitMoveDraft` は、同じたどり方で新しいセッションを返します。
- 問い（`DraftQuestion`）は、種類（`kind`）、見出しの材料（処理の種類・理由・発動元・節のキーなど）、選ぶ数（`minimum`・`maximum`）、候補（`DraftCandidate`）を持ちます。候補は個体の ID と所在、枠、効果の参照など、区別できる値を持ち、表示用の文は画面が語彙から組み立てます。名前で探す問いは、カードデータの検索（`search`）も持ちます。
- 回答（`DraftAnswer`）は、候補の選択（`select`）、カード名（`name`）、数（`amount`）、手動処理の説明（`notes`）、操作の列（`manual`）です。
- 受け付けない回答は、下書きに足さずに理由を出します（画面の `src/ui/route/moveFormState.ts` の `answerQuestion`）。画面の入力欄の状態は、下書き、選択、名前で探す文字、手動処理の説明と数の入力欄だけです。

### 組み立ての決まり

- 定義のない手順（`bareProcedures.ts`・`procedureDraft.ts`）: 通常召喚と裏側守備表示のセットは、通常召喚の回数を使います。レベル 5・6 は 1 体、7 以上は 2 体のリリースを求めます（`getTributeCount`）。魔法・罠のセットは、カードデータでフィールド魔法ならフィールドゾーンに置きます。シンクロ・エクシーズ・リンク召喚は、モンスター、素材、置くゾーンの順に尋ねます。置くゾーンは、素材が離れた後に空くゾーンから選べます。エクシーズの素材は新しい登場の下に重ね、ほかの素材は実際の行き先（墓地、場を離れるペンデュラムモンスターなら表側のエクストラデッキ）へ送ります。召喚するカードに `domain: 'procedure'` かつ `timing.opportunity: 'procedure'` の効果（例 `overlay-procedure`）があれば、その定義の選択と回数で組み立てます。なければ定義のない手順として記録し、素材の条件は確かめていないと表示します。
- 効果の候補（`effectCandidates.ts` の `listDraftEffects`）: 発動元の今の `effects` と、`grantSource` で付与された効果を挙げます（`previousEffects` と召喚手順は挙げません）。構造の合わない候補も、理由を付けて選べるようにします。
- 節（`clauseDraft.ts`）: 今の段階（発動時・解決時）の節を順にたどり、`whenOption`・`requiresApplied`・`subjectChoice` に従います。選択肢（`cards`・`targets`・`option`・`declareName`）は定義の数の範囲で尋ね、発動時に選んだものは解決時に尋ね直しません。選択肢のない引数（同名の個体のどれか、枠、表裏、表示形式、重ね先、素材の行き先、ドローの結果）は、尋ねて操作に記録します。架空の `RecordedChoice` は作りません。行わない強制の節は `skipped` と理由のコードを、任意の節は断れるようにし、一部だけ行えた節は `failed` と実際の操作を記録します。
- 操作（`draftActions.ts`）: `ClauseAction` の種類ごとに、選んだ個体に当てる処理（`buildSelected`）と、個体を選ばない処理（`buildUnselected`）の網羅的な `switch` で `RecordedOperation` を作ります。前の節の操作は次の節から見えます（サーチした個体を手札で公開する、など）。
- 回数: 使用回数の遷移は、コアの `getExpectedUsageTransitions`（検証と同じ計算）から、主体が合う方針ごとに求めます（`recordEffect.ts` の `buildDefinitionUsage`）。
- 場に出たときの節（`fieldEntryDraft.ts`）: コアの `getFieldEntryRequirements` が返す継続の節を、登場させた操作の直後に同じ手順へ入れます。
- 補助の定義（`auxiliaryDraft.ts`）: 解決でカードを召喚するとき、そのカードの `domain: 'procedure'` かつ `timing.opportunity: 'continuous'` の定義（例 融合素材）を、含める確認として提示します。選んだ定義の節は `clause.effect` を付けて入れ、`versions.definitions` に固定します。
- サーチと見えない情報（`draftSearch.ts`・`draftDeckTop.ts`）: サーチは、デッキのカードの名前か、カードデータの名前検索からカードを選び、同名が複数あれば個体を選びます。`queryDeckPresence` が `present` なら個体を選び、`absent` なら拒否し、`undetermined`（「その他」の中にあるかもしれない）なら `情報不足` で止まり、「このカードをデッキに登録すると、サーチできます。」と添えます。拒否された解決は、記録済みの発動とその機会を残します。ドローとデッキの上からの除外は、指定するか不明のままにするかを尋ね、不明なら新しい `resultId` と、あり得る個体の候補を記録します。

### 選択肢の表示名

`option` の選択肢は、`whenOption` で結び付いた節の処理（操作の種類、カード、移動元・移動先、枚数）から説明します（`draftOptions.ts` の `describeDraftOptions`）。キーのつづりは解釈しません。説明が同じになる選択肢があると `draft-option-labels` で止まり、定義の `optionLabels` に日本語の表示名を足すよう求めます。表示名があれば、それを使います。

### 手動処理の入力

- 定義によらない発動と手順（`describedDraft.ts`）: `manualActivation` は、発動元のカード、任意の名前、効果の種類（モンスターの効果、魔法・罠カードの発動〔処理の後に墓地へ送る・場に残す〕、魔法・罠の効果）から、コアの `describePlayerEffect` でプレイヤーが記述した効果（`playerDescribed`）を作り、定義のある効果と同じようにチェーンに積みます。発動時はコストなどの操作だけを入力し、解決時の操作は「チェーンを解決する」で同じ入力欄から入力します。リンクの機会は定義のある効果と同じように開くので、次の段階はそこから分岐できます。解決も手動処理として記録します。`manualProcedure` はチェーンを作らない手順で、`afterProcedure` の機会を開きます。
- 操作の列（`manualDraft.ts`・`manualOperations.ts`）: `manualClause` の問いで操作の種類（`manualMessages.kinds` の語彙: 召喚、移動、素材にする・取り除く、ドロー、デッキの上からの除外、公開、シャッフル、LP の支払い、カード名の宣言）を 1 つずつ選び、続く問いで、カード（今の所在から）、動かし方（`manualMessages.reasons`: 手札に加える・墓地へ送る・捨てる・除外する・デッキに戻す・リリース・破壊・セット）、コストか効果か、移動先などを尋ねます。同じ問いに「操作の入力を終える」（`finish`）、解決時の「一部を処理できなかった」（`failed`）、「最後の操作を外す」（`remove`）の回答もあります。
- プレビュー（`manualPreview.ts`）: 操作を足すたびに、列全体を最初から盤面に当て直します。コアは、場に出たときの節がそろっているかを呼び出しごとに確かめるためです。移動元にないカードの移動、回数の超過、「使わない」の手札の使用などは、その操作を足した時点で拒否します。
- 説明: 最後に「何をしたか」（`playerChoice`）と「根拠」（`evidenceNote`）を、空欄なら `manual-choice-empty`・`manual-basis-empty` で拒否して求めます。出典（`evidenceIds`、カタログの出典から選ぶ）と残った不明点（`remainingUnknowns`、1 行に 1 つ）は任意です。1 つの下書きでは、説明を 1 度だけ尋ねます（発動と解決は別の下書きです）。
- 定義の未対応の節: `capability: 'unsupported'` の節に着くと、同じ `manualClause` の問いを `code: 'manual-required'` 付きで出します。その節の前後の選択と定義どおりの節は残し、手順全体をコアが照合します。解決の節がすべて定義どおりなら、発動に手動の節があっても、解決は自動の手順として記録します。
- 要約は、記録した操作から作ります（`manualSummary.ts`。例「十二獣ラムを捨てました。」）。発動の手は、コストではなく発動を要約します（例「上級の効果を発動しました。」）。

### 画面（`src/ui/route/`）

`RouteSection` が、盤面（`RouteBoard`）、入力欄（`MoveForm`）、手順の一覧（`MoveList`）、着地点（`RouteLanding`）を並べます。画面から作るルートは、`createRouteWorkspace` が始める枝の正本（`RouteBook`）を `bookWorkspace.ts` の `BookWorkspace` に持ち、枝の一覧（`BranchTree`。`book.heads` の今の版だけを、分岐元の枝の下に並べます）と、開いている枝の見出しを先に出します。枝を開くたびに、デッキの版のカード・`listBookIntroducedCardIds` の手札に仮定したカード・警戒する誘発の CID からカタログを組み立て直し、`openBookBranch` で再生します。再生できない枝は `viewBookRevision` の記録だけを表示します（`HistoricalBranchView`）。応答できる時点は、開いた枝ごとに `listWarnedResponsePoints` で 1 回だけ求め、その時点を開いたノードを含む操作の後ろに出します（`ResponsePointRow`。`can` の誘発だけ名前を出し、`undecidable` は折りたたみに理由を出し、`cannot` は出しません）。「ここから分岐する」は `startWindowForkDraft` の仮の正本と下書きを持ち、相手の発動を `commitBookDraft` で確定したときだけ、その正本を採用します。「やめる」は仮の正本を捨てます。相手が発動するカードの問い（`cardGroups` を持つ問い）は `ResponseCardOptions` が描き、名前で探す欄は `CardSearchPanel` を使います。記録・取り消し・着地点は `commitBookDraft`・`undoBookAction`・`recordBookLanding` を通します（`bookActions.ts`）。`book` を持たない `RouteWorkspace`（画面の部品のテスト）は、これまでどおり 1 本の `RouteSession` だけを入力します。警戒する誘発は、初手を作ったときのこのデッキの設定で始め、設定が変わると `setWarned`（`rewarnInBook`）で、開いている枝と版のまま、カタログを組み直して再生し、応答できる時点を求め直します（分岐の下書きの途中なら、その下書きは捨てます）。記録した選択は、開いた枝ごとに `listBookChoices` で手ごとに求め（`choiceForks.ts`）、操作の下に出します（`ChoiceForkRows`）。分岐できる選択には「別の選択で分岐する」を置き、`startChoiceForkDraft` の仮の正本と下書きで入力し、`commitBookDraft` が `complete` を返したときだけ新しい枝を採用して開きます。分岐できない選択は、ボタンの代わりに診断の理由を出します。Medius の無誘発ルート（54 手）では、手ごとの選択を求めるのに、開くたびに約 0.3 秒かかります（Node での計測）。状態は `DeckWorkspace` が持つ `RouteWorkspace` で、操作は `routeWorkspace.ts` の `reduceRoute` に振り分け、操作ごとのハンドラ関数で一度に更新します。入力欄の段は、`moveFormState.ts` の `MoveForm`（操作を選ぶ前・方法を選ぶ段・手動処理の種類を選ぶ段・下書きの段）です。下書きの段は、描くたびに `readMoveDraft` で読み直し、問いの種類に合う部品（候補の一覧、手動処理の操作の編集〔`ManualEditor`〕、説明の入力〔`TextAnswerSteps`〕、記録する内容〔`SummaryStep`〕）を出します。見出しと候補の文は、問いの種類・処理の種類・ゾーン・枚数から組み立て（`questionLegends.ts`・`actionWords.ts`・`candidateRows.ts`）、カードごとの文は持ちません。効果の候補のうち、下書きが `isCardActivation` を付けたものは「（カード名）を発動する」（印刷された番号があれば「（カード名）を発動する（①の効果）」）と表示し、カードの種類からは決めません。発動条件を満たさないと分かった候補は、下書きが付けた理由を行に出し、選んで「次へ」を押すと、下書きが返した `refusal` の理由を入力欄に出して効果の問いにとどまります（判定の決まりは「発動条件」の節）。カードの発動の候補のうち、発動元がすでに魔法＆罠ゾーンかフィールドゾーンに表側表示で存在するものには、下書き（`effectCandidates.ts`）が `card-activation-face-up`（`ルール上不可能`）の理由を付け、同じように効果の問いで止めます。判定に使うのは `isCardActivation` の印と発動元の今の所在だけです。チェーンの一覧（`chainRows.ts`）は、`isCardActivationLink` が真のリンクを「チェーン 1: （カード名）の発動」と表示し、解決するときは「…を処理します」と書きます。チェーンのリンクを選ぶ問いの候補も、`isCardActivation` が付いたものは同じ「チェーン 1: （カード名）の発動」と書きます。

画面の候補の一覧（`candidateRows.ts`・`candidateFilter.ts`・`QuestionOptions`）:

- 1 つだけ選ぶ問いで、下書きが `groupedCandidates` を返したときは、それを描きます。まとめた行は代表の個体の ID で答え、名前を「不明なカード（34 枚）」の形にします（`questionMessages.copiesOf`）。下書きがまとめた問いでは、デッキの行を画面側でまとめ直しません。手札などを画面側でまとめた行も、同じ形にします。複数選ぶ問いでは、まとめない `candidates` を 1 枚ずつ出します。
- 行の理由は、拒否の `diagnostic`、無ければ選べるが確かめられなかった `finding` の順に出します。
- 一覧に実際に出る行（`listDisplayedRows`。ゾーンごとに分けるときは、出さないゾーンの行を除く）が `CANDIDATE_FILTER_THRESHOLD`（12）を超える問いには、「候補を絞り込む（カード名・ゾーン）」の欄を付けます。入力は下書きの段の `filterText` に持ち、問いが変わると空に戻します。行の名前・補足・ゾーンに、空白で区切った語をすべて含む行と、選んである行を残します（`filterCandidateRows`）。名前で探して見つけた行は絞り込みません。
- 止めた理由の文（`describeDraftReason`）は、下書きの `status` が `情報不足` なら「情報不足: （理由）」にします。
- 下書きが置き場所を決めた（`preview.automaticPlacement`）ときはその文を、問いが見出しの文（`legendText`）を持つときはその文を、そのまま出します。
- 段が変わった後のフォーカスは、選んであるラジオボタン、無ければ最初に操作できるもの（入力欄・閉じた折りたたみの見出し・ボタン）に移します（`focusTargets.ts`）。閉じた折りたたみの中の候補と、使えないボタンには移しません。

盤面と着地点は、自分の領域をすべて出した後に、相手のカードがある相手の領域だけを「相手の墓地」のような見出しで出します（`zoneRows.ts` の `isOpponentSide`。場のカードはコントロールする側、場の外のカードは領域の持ち主で分けます）。相手のカードが無い盤面の表示は変わりません。候補や操作の場所（`candidateRows.ts` の `describePlace`）も、相手の側の場所には「相手の」を付けます。着地点の「エクストラデッキ」は、表側のカードの後に、`Landing.faceDownExtraCount` の枚数を「裏側 {n} 枚」の 1 行で出します（`zoneRows.ts`）。枚数を持たない古い着地点では、表側のカードだけを出します。

### 共通の操作を足したとき

新しい `ClauseAction` の種類を足すときは、コア（定義の型と復号、`RecordedOperation` と reducer、節の照合）を先に直し、次に組み立てに足します。

1. `draftActions.ts`: 個体を選ぶ処理（`selector` を持つ）なら `buildSelected`、選ばない処理なら `buildUnselected` の `switch` に、その種類の操作を作る分岐を足します。操作に必要で定義の選択肢にない引数は、`pick`・`pickOperand` で尋ねて操作に記録します。どちらの `switch` も網羅的なので、足し忘れは型の検査で分かります。
2. `draftOptions.ts` の `describeClause`: 選択肢の説明に使う値（移動先・枚数など）を `OptionPart` に入れます。
3. 手動処理でも使う操作なら、`manualMessages.ts` の `kinds` に語を足し、`manualOperations.ts` の `buildManualOperation` と `manualSummary.ts` の `summarizeManual` に分岐を足します。
4. 画面の語: `src/ui/route/actionWords.ts`（見出しの動詞）、`questionMessages.ts`（語彙）、`operationRows.ts`（手動処理の操作の一覧の 1 行）に足します。
5. テストは、小さな合成のカタログで、その種類の節を持つ効果の発動から解決までを `test/moves/` に書きます。

## 開発

Node.js 20・22、または 24 以上を使います（CI と同じ 22 を推奨）。

```sh
npm install
npm run dev
npm test
npm run build
npm run lint:style
```

Vite + React 18 + TypeScript の静的 SPA。テストは Vitest（画面は happy-dom）。

`npm run lint:style` は、`src/` と `scripts/` のコードの可読性の規約（行の長さ、関数の長さ、ファイルの長さ、入れ子の深さなど）を機械的に確かめます。違反 0 件を保ちます。規則と上限の一覧は `npm run lint:style -- --rules` で表示できます。

### 公開

まだ公開していません。公開先は、サーバー保存・本人確認の保存先と合わせて決めます。`master` への push と PR では、`.github/workflows/check.yml` でテスト・可読性の検査・ビルドだけを行います。フッターのソースへのリンクは、ビルド時に `VITE_SOURCE_URL`（`https://` で始まる URL）を渡したときだけ出ます。渡さないときは、リンクの代わりにライセンスを表示します。

### バージョンとリリース

バージョンは `package.json` の `version` だけで管理し、リリースのたびに `v1.0.2` のようなタグを付けます。

1. `master` を最新にし、未コミットの変更がない状態で `npm version patch` を実行します（機能追加のときは `minor`、互換性のない変更のときは `major`）。`package.json` と `package-lock.json` の書き換え、`v1.0.2` というメッセージでのコミット、タグ付けが一度に行われます（メッセージの形式は `.npmrc` で指定しています）。
2. `git push --follow-tags` で、コミットとタグをリモートに送ります。
3. `gh release create <付けたタグ> --verify-tag --generate-notes`（例 `v1.0.2`）で GitHub の Release を作成します。`--verify-tag` を付けると、タグがリモートに届いていないときに止まります（付けないと、新しいタグが既定のブランチの先頭に作られます）。前回のタグ以降にマージされた PR の一覧が、変更履歴として自動で入ります。

`master` に直接 push できないリポジトリ（保護されたブランチ）では、この手順のままでは進められません。版を上げる変更を PR で取り込み、取り込まれたコミットにタグを付けます。その手順と、途中で止まったときの続け方は、`/kata:release` に書いてあります。

画面のフッターには、ビルド時の `VITE_APP_VERSION` の値が表示されます。指定が無いときは `git describe --tags` から求め、タグの位置のコミットなら `v1.0.2`、それ以降のコミットなら `v1.0.2+3`（タグから 3 コミット後）のように表示します。タグが無いときは `package.json` のバージョンを表示します。公開のビルドでは、タグと履歴をすべて取得してください（ワークフローでは `fetch-depth: 0`）。
