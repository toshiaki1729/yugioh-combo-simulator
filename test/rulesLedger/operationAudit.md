# 操作で生じる判定の監査（T112）

調べた実装の基準は `34c2e903b8af725cb9aa43f7972a59f66762f5cd` です。`src/core/operations/` の引き継ぎ 127 件を、実行例を付けた 125 件と、C13 で判定を組み立てる呼び出しに照合し直した 2 件に分けました。`checkRestrictions` の出口に 2 種類、`takeOne` の 2 箇所に「情報不足」の種類を 1 件ずつ追記しました。各事例の呼び出し元、実行モード、評価器は `verdictKinds.json` を参照してください。

| 対象 | 監査と照合 |
| --- | --- |
| `describeReplacement` の `K83.caf3f3fe7b65db8c71db` | 拒否として数えていた結果を `K83.4eb5b9e85d653b537050` に結び付けました。根拠を照合できる置換付きの移動を試算すると、移動後の盤面と「自動判定未対応」を返します。表側で除外する定義に裏側除外を渡した対照は拒否します。 |
| `judgeFieldEntries` の `K83.c8d90b078b124dbdd1d8` | 拒否として数えていた結果を `K83.02b1d62592298ade8e8e` に結び付けました。未確認の節の登場、版、節、根拠を残します。その節がない試算では判定を返しません。登場記録を削った場合、再生では記録不一致で拒否し、確定では再計算します。 |
| `checkFieldEntries` と `applyWithFieldEntries` | 制約の記録を省いた試算は `field-entry-missing` です。下書きで記録した節を直接確定に渡して削ると、先に束縛で `clause-missing` になります。制約が記録される前の後続処理でも制約は検査します。 |
| `checkRestrictions` の戻り値 | 禁止条件に合わない場合と例外が成立した場合は操作試算を続けます。禁止に該当する事実が確定していれば「条件を満たさない」です。確定した禁止がなく、必要な属性が確認できなければ元の `selector-fact-unknown` を保持します。型からは制約の出口で分ける 2 種類を読めなかったため、既存の行に `K112.restriction-unknown` と `K112.restriction-clear` を加えました。 |
| `takeOne` の 2 つの `failMissingOutcome` | 候補が保持した山札の一覧にない場合と、山札にあるものの保持した先頭候補に合わない場合を別にしました。候補表の上界では成立し得るとき、どちらも `layout-history-unknown`（「情報不足」）です。`K112.deck-availability-history-unknown` と `K112.deck-top-history-unknown` を既存の呼び出し行に加えました。 |

`マクロコスモス` の本文は「墓地へ送られるカードは墓地へは行かず除外される。」です。公式補足は魔法＆罠ゾーンで適用する効果とし、Q&A 23815 は「このカードを手札から捨てて」と「墓地へ捨てて」の発動可否を分けています。置換が実際に有効だったかの欠落は既存の `F-C86.12950.quick-response.r4.DiscardReplacement`（T103）を参照してください。[カード本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&request_locale=ja&cid=6682) [公式補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=6682&request_locale=ja) [Q&A 23815](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=23815&request_locale=ja)

`神芸学徒 グラフレア` の②は「このカードは１ターンに１度だけ戦闘では破壊されない。」です。公式補足は「モンスターゾーンで適用する永続効果です。」と記載し、カード ID 21421 を指定した個別 Q&A の検索は 0 件でした。戦闘が起こらない手順でも未対応表示で上書きする問題は既存の `F-B79-DormantBattleProtection`（T107）を参照してください。試算と再生で未確認の節を伝える対照には、戦闘限定の効果を使っていません。[カード本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&request_locale=ja&cid=21421) [公式補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=21421&request_locale=ja)

## 残存箇所の確認

`verdictResiduals.json` の `sites` 47 件を基準の行番号で確認しました。同じ行に別の形がある場合は重ねて数えます。17 ファイルの `objectArgument` 657 位置と `sharedSites` の 833 行 ID は、引数の出所と戻り値をたどる索引です。この領域の `knownDecisions` は 0 件です。

| ファイル | `sites` の位置と確認した処理 |
| --- | --- |
| `applyOperations.ts` | 66、82、89、92、201。発動を無効にされた登場や別の登場への無効、指定した人の LP、宣言者と節の段階、試算の盤面と判定を確認しました。 |
| `applyShuffle.ts` | 10、28、31、37、38、52、63。全個体を含む順序、重複、非公開の順序、確定した先頭、候補が保持された割り当てにない場合を調べました。 |
| `applySummon.ts` | 113、153。召喚前の素材の所在、消費する通常召喚の回数、召喚扱いの根拠を確認しました。 |
| `chooseInstance.ts` | 40、47、56、84（2 件）、100、101、132、152、153。候補別の並びと結果 ID を交換し、公開相手だけに見える結果を後の操作で検査しました。 |
| `deckObservations.ts` | 20、23、59、101（2 件）、111。所在と結果 ID、観測した個体、候補の上界を分けて検査しました。矛盾した閲覧者の割り当てを渡した試算では移動を拒否します。 |
| `deckOrder.ts` | 17、24。抽選した枠に付ける結果 ID と、元の個体の ID を後のドロー・公開で区別しました。 |
| `fieldEntry.ts` | 60、65、104（2 件）、148、163、182。登場する前の制約、同じ登場のゾーン移動、登場後の暫定制約、実際に記録する制約、ピン留めした版を調べました。 |
| `negatedCardActivation.ts` | 11。未解決のリンク、終了後の処分、下位リンクの処分、評価器 5 と 7 の違いを確認しました。 |
| `operationMessages.ts` | 33（2 件）。属性の表示名です。判定の状態とコードを選ぶのはメッセージ表で、属性の表記は診断の文言だけに入ります。 |
| `relocateCard.ts` | 66、79、103。デッキの増減、移動先の持ち主、観測による拒否、場に残る個体と過去の登場を照合しました。 |
| `restrictions.ts` | 81、121。発生元、適用先、開始と失効の時点、例外、未確認の条件を比較しました。 |
| `decodeOperations.ts`、`effectPlacement.ts`、`fieldSpellReplacement.ts`、`moveRules.ts`、`operations.ts`、`takeDeckTop.ts` | `sites` の登録はありません。操作の復号、例外の根拠、フィールド魔法を置く前の移動、移動理由、操作が参照する個体、デッキ上の結果をたどりました。 |

`operationPreviewAudit.test.ts`、`operationDeckAudit.test.ts`、`operationMoveAudit.test.ts`、`operationRestrictionAudit.test.ts`、`operationSummonAudit.test.ts` は上の違いを検査します。試算では成功と拒否のどちらでも入力盤面を照合します。新規の盤面は初手、実際の下書き、または配置と割り当てを明記した準備盤面です。`fillMonsters` は使っていません。割り当て上限の事例は、上限に達した履歴から、候補表の内側にある具体的な一案を準備します。矛盾した割り当てを渡す事例は不正入力の境界を対象とします。

## 変異検査

初回の監査では、Vitest の変換に一度に 1 箇所だけ差し替える設定を渡して 126 回実行しました。選んだ 106 種類すべてで最後の実行時に公開結果の違いを検出しました。処理を削除すると後段から同じ診断が出る場合は、その箇所が返すコードを変更しました。候補の一部欠落、誤った処理段階、非公開の観測先、暫定の制約が残る場合など、初回の変更を通した対照を補いました。

| ファイル | 差し替えた判定と盤面の更新 |
| --- | --- |
| `applyOperations.ts` | 試算の窓・節の段階・無効の扱い、素材の取り残し、取り除く素材の重ね先、支払う人と LP、LP が 0 の場合の拒否、宣言者と段階、制約の試算段階、無効を適用する登場・処分中の否定・期限、置換の根拠の位置と採用、登場の判定の採用。 |
| `fieldEntry.ts` | 未対応なしの出口、根拠 ID、保存済みの登場記録、必要な節の末尾と途中の検査、適用節の発見、同じ登場で以前から続く制約、暫定の制約の適用と除去。 |
| `applyShuffle.ts` | デッキの枚数の不明、個体の一覧、順序不明と標本の入力、割り当ての初期化、不完全な履歴の診断、指定した ID の検証、視点ごとの非公開、並びのリセット、候補の選び方、結果 ID の持ち主の記録。 |
| `takeDeckTop.ts` | 結果 ID の重複、候補の重複と欠落、デッキの一番上、割り当て上限の診断、相手ドローの評価器の境界、相手ドローの結果 ID の検査。 |
| `deckObservations.ts` | 所在の履歴不足、公開元の不明、観測する個体の欠落、割り当て上限の判断、矛盾した観測、実際に公開先に渡す値と範囲、移動時の観測先への反映。 |
| `moveRules.ts` | 移動理由、ペンデュラムゾーンと種類、戻す行き先、元の所在、P カードの墓地送りの変更、P カード以外の行き先、相手の効果による手札の使用、操作列に先立つ初手の検査。 |
| `negatedCardActivation.ts` | 未解決のリンク、旧版で処分を記録する境界、下位リンクからの処分、チェーン終了の時点。 |
| `relocateCard.ts` | 以前使った登場と現在の登場、素材の重ね先と種類、不明な種類、観測の矛盾、不明の持ち主と移動先、デッキ枚数、場を離れた登場の保存。 |
| `effectPlacement.ts` | 例外移動の効果・節・移動先・選択条件・発動者。 |
| `applySummon.ts` | 召喚元の所在、サイドデッキ、P 召喚元の表裏、モンスター扱いを決める節・処理・セレクター、残り通常召喚の回数、素材の所在。 |
| `restrictions.ts` | 適用先、開始した登場、開始・失効の時点、開始時の表側、失効時の段階、適用する人、未確認の条件、例外、制約を追加・除去する書き込み。 |
| `chooseInstance.ts`、`deckOrder.ts` | 選択枠の候補、結果 ID の対応の交換と表示名、デッキの上で選ぶ枠、既知の並びの交換、持ち主が分かったときの視点への反映。 |
| `fieldSpellReplacement.ts` | 新しいフィールド魔法を置く前に旧カードを送る操作、入れ替えるフィールドゾーンの側。 |

再確認では次の変異を 1 件ずつ適用し、各変異で引用先のテストが失敗することを確かめました。通常実行ではすべて合格しました。

| 変異 | 変更内容 | 失敗したテスト |
| --- | --- | --- |
| M3 | `special` の禁止からリンク召喚などを外す | `operationRestrictionAudit.test.ts` の `checks a Special Summon restriction against a Link Summon and Fusion treatment` |
| `treatedAs` | 融合召喚扱いを融合召喚の禁止に含める照合を外す | 同じテストの融合召喚扱いの試算 |
| M7 | モンスターゾーンの個体も捨てられるようにする | `operationMoveAudit.test.ts` の `checks accepted origins and destinations for each intrinsic move reason` |
| R4 | 相手のデッキの変更を自分のデッキへ書く | `operationDeckAudit.test.ts` の `changes only the affected player’s deck count and knowledge on a draw and return` |
| R7 | 相手への暫定制約を登場したカードのコントローラーに適用する | `operationRestrictionAudit.test.ts` の `applies a provisional field-entry restriction to the other player before the next operation` |
| R8 | 山札の一覧に候補がないとき、上界を調べずに `deck-outcome-invalid` を返す | `operationDeckAudit.test.ts` の `distinguishes a discarded deck assignment from a concrete impossibility` |
| R9 | 先頭を選べないとき、上界を調べずに `deck-outcome-invalid` を返す | `operationDeckAudit.test.ts` の `distinguishes a deck candidate from a feasible top card` |
| R10 | 手札から墓地への移動を除外として許可する | `operationMoveAudit.test.ts` の `checks accepted origins and destinations for each intrinsic move reason` |
| R11 | 除外から墓地に戻す操作を拒否する | 同じテストの墓地に戻す試算 |

リンク召喚の事例では、試験用モンスターに制約を持たせ、レベル 4 の通常モンスターのジェネティック・ワーウルフを素材にリンク・スパイダーを空いているエクストラモンスターゾーンへ出します。リンク・スパイダーの素材指定は「通常モンスター１体」です。炎の剣士については、幻想召喚師と簡素融合の解決で行う召喚操作を試算します。簡素融合の公式補足は「この効果で特殊召喚したモンスターは、融合召喚によって特殊召喚されたモンスターとして扱われます。」と記載しています。発動や支払いはこの試算の対象外です。[ジェネティック・ワーウルフ](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&request_locale=ja&cid=6960) [リンク・スパイダー](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&request_locale=ja&cid=13034) [マスタールール](https://www.yugioh-card.com/japan/howto/masterrule2020/) [幻想召喚師](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&request_locale=ja&cid=5249) [簡素融合の公式補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=16255&request_locale=ja)

除外と戻す操作では、個体と移動元を同じにして行き先だけを変えました。手札からの除外では表側除外と墓地を比較し、表側除外から戻すときは墓地と裏側除外を比較します。異次元からの埋葬の本文は「そのモンスターを墓地に戻す。」とし、公式補足は表側で除外されたモンスターを対象としています。[カード本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&request_locale=ja&cid=6941) [公式補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=6941&request_locale=ja)

移動理由の事例は、9 種類の理由、移動元と行き先の各 18 区分、原因 5 区分（指定なしを含む）の全 14,580 組です。表裏のある領域は分け、Ｐゾーン、素材、サイドデッキも含めます。期待の表 `moveReasonDomain.ts` は紙 OCG の規定・個別裁定を出発点にします。理由の適合は `checkMoveRules`、サイドデッキや一時除外からＥＸモンスターゾーンへの帰還など、別の判定で拒否する場合は `applyOperations` でも確認します。個別のカード効果や召喚手順による許可は、この表の判定と別です。[公式ルールブック](https://img.yugioh-card.com/japan/howto/data/rulebook_masterrule20200401_ver1.0.pdf) [ルール台帳](ruleSnapshot.json)

14,465 組は拒否・適合を検査し、115 組は指摘につなげました。通常のリリースにフィールド魔法やＰゾーンのカードを選べる現行の差は `F-T112-MOVE-TRIBUTE-ZONES` です。紙 OCG では拒否する３つの操作試算を期待失敗として実行します。魔法＆罠ゾーンの永続魔法・永続罠は、真竜導士マジェスティＭの手順が指定する場合を対照とします。フィールドゾーン・Ｐゾーンからの通常のリリースとＥＸデッキ内の破壊では、後続の行き先の検査でも拒否される組を指摘に含め、移動理由の検査を通ることを前提としません。[Q&A 6869](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=6869&request_locale=ja) [真竜導士マジェスティＭの公式補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=12934&request_locale=ja)

手札に加える効果で選べる融合・Ｓ・Ｘ・リンクモンスターを持ち主の裏側ＥＸデッキに戻す処理は `F-T112-MOVE-ADD-TO-HAND-EXTRA-REDIRECT` に記録しました。墓地、表側・裏側の除外、Ｘ素材からの移動について行き先を照合する期待失敗を追加しました。聖光の宣告者では実際に手札に加わらないため、続く手札１枚をデッキに戻す処理を行いません。表側ＥＸデッキの融合・Ｓ・Ｘ／Ｐモンスターは Q&A 21603 の効果で選べません。[Q&A 62](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=62&request_locale=ja) [Q&A 21715](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=21715&request_locale=ja) [ホルスの先導－ハーピの公式補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=19155&request_locale=ja) [オーバーレイ・ネットワークの公式補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=17254&request_locale=ja) [Q&A 21603](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=21603&request_locale=ja)

聖騎士と聖剣の巨城は一時除外から次のスタンバイフェイズに表側でフィールドゾーンへ戻ります。戻る先が空の操作試算を対照に加えました。既存のカードがあれば墓地へ置く処理は公式補足に記載されています。フィールドゾーンへ裏側で戻る処理とＰゾーンへ戻る処理は `F-T112-MOVE-RETURN-ZONE-AUTHORITY` に、ＥＸデッキ内の破壊は `F-T112-MOVE-EX-DESTRUCTION-AUTHORITY` に根拠未確認として残しました。魔法＆罠ゾーンへの帰還、ＥＸモンスターゾーンから一時除外したモンスターがメインモンスターゾーンに戻る処理にも公式例があります。[聖騎士と聖剣の巨城の公式補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=19140&request_locale=ja) [Q&A 23241](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=23241&request_locale=ja) [亜空間物質回送装置の公式補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=20245&request_locale=ja) [Q&A 20754](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=20754&request_locale=ja) [Q&A 23996](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=23996&request_locale=ja)

次の変異は `operationMoveAudit.test.ts` の `checks accepted origins and destinations for each intrinsic move reason` を失敗させました。

| 変異 | 検出した変更 |
| --- | --- |
| G1 | 手札から除外する操作を捨てる操作として許可する |
| G2 | モンスターゾーンから手札へのリリースを許可する |
| G3 | 手札から墓地へのリリースを拒否する |
| G4 | 手札のカードを破壊して墓地へ送る操作を拒否する |
| G5 | 素材をモンスターゾーンからデッキに戻す操作を拒否する |
| G7 | 除外されたモンスターをモンスターゾーンに戻す操作を拒否する |
| G8 | 手札のＰモンスターを効果で裏側のＥＸデッキに置く操作を許可する |
| G9 | モンスターゾーンのカードを破壊して除外する操作を許可する |
| R19 | 手札のカードをデッキに置く操作を拒否する |
| H1 | 場のＰモンスターを表側で除外する移動を「送る」操作として許可する |
| H2b | 手札から墓地に戻す操作を許可する |
| H3b | 魔法＆罠ゾーンからメインモンスターゾーンへの配置を許可する |
| J1、K1 | リリースの移動元から魔法＆罠ゾーン、ＥＸモンスターゾーンを狭める |
| J2、J3、K2、K5 | 破壊の移動元からフィールドゾーン、魔法＆罠ゾーン、ＥＸモンスターゾーンを狭める |
| K3 | 一時除外から魔法＆罠ゾーンに戻る操作を拒否する |

K4 では `refuses an ordinary Tribute from fieldSpellUp to graveyard (F-T112-MOVE-TRIBUTE-ZONES)` と裏側の対照が期待失敗から成功に変わるため、変異の試験全体が失敗します。

同じテストで R14 も検出しました。場のＰモンスターを裏側のＥＸデッキに送る操作は拒否されたまま、診断が `move-action-invalid` から `pendulum-must-enter-extra` に変わります。Ｐゾーンのカードを破壊して裏側のＥＸデッキへ移そうとしたときは、B13 の行き先の検査にあたる `pendulum-must-enter-extra` を照合し、移動理由の拒否に変える変異も検出します。

単一の領域を追加または削除する変異は、領域を照合する 18 箇所と `Location` の 11 種類で 198 件を実行し、164 件を検出しました。表側でフィールドゾーンへ戻す対照により、帰還先からフィールドゾーンを外す変異も検出しました。残る 34 件について、元の判定式と変異した判定式の差を同じ全領域で照合しました。

| 残った理由 | 件数 | 確認した範囲 |
| --- | ---: | --- |
| 判定式の結果が同じ | 16 | 表側表示を持たない領域を表側限定の分岐に追加した場合や、先に通る分岐と重複した場合です。 |
| 別の操作判定が先に拒否 | 17 | サイドデッキに関する 16 件と、除外からＥＸモンスターゾーンへ戻す１件です。 |
| 紙 OCG の根拠を保留 | 1 | ＥＸデッキ内の破壊を除く変異です。`F-T112-MOVE-EX-DESTRUCTION-AUTHORITY` に対応します。 |

`field-entry-record-mismatch` の実行証拠は `applyNode` の再生です。確定と操作試算では保存済みの登場記録との照合を行いません。`applySummon` 内の素材予約の実行証拠は `applyOperation` です。`applyNode` では前置検査が同じコードを返します。`method` が `special` 以外の操作に `asMonster` または `treatedAs` を付けた記録は、下書きで作られず、復号と直接の試算で拒否される不正入力です。

ペンデュラム召喚の対照は、紫毒の魔術師（スケール 1）と調弦の魔術師（スケール 8）がそろった盤面で、レベル 4 の慧眼の魔術師を空いているエクストラモンスターゾーンへ出します。裏側表示の場合も同じ枠を指定して、召喚元の違いを検査します。[マスタールール改訂版](https://www.yugioh-card.com/japan/howto/masterrule2020/)

## 判定を付けない経路と担当境界

`applyOperations` の `value` は操作列を試算した盤面で、一手の権限や効果全体を判定しません（T108・T110）。内部の空の結果は該当の検査を通過した結果です。`operation-unsupported` は段階を省いた宣言・制約の試算、または操作として扱えない種類に対する拒否です（T88・T103・T110）。`replacement-not-evaluated` は盤面での置換の有効性を、`field-entry-unsupported` は登場時の未確認の永続効果と後の判定への影響を調べていません（T103・T107）。[未判定の経路](verdictProducers.md)

`applyClauses` と `bindFieldEntries` が動作を確定・再生する際に結果を扱い直す箇所は T111 の記録を保持しました。`checkResponseWindow`、`responseKnowledge`、チェーンの管理、`checkSource.ts:16` の `materialGrant` は T115 です。復号で操作に含まれる形を読む共通部は T116、訂正・再判定の表示は T113、下書きと手札の表示は T117 の担当を保持しました。引用した事例でこれらの入り口を実行しなかった場合は `coverage` に含めていません。
