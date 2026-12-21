# MAGI 合議決裁端末（Web UI）

n8n の「MAGI 決裁システム」用のフロントエンドです。
3つのユニット（MELCHIOR-1 / BALTHASAR-2 / CASPER-3）の審議の様子と、最終的な決議を表示します。

- Vite + React + TypeScript（外部UIライブラリなし、素の CSS）
- ブラウザ → Vite dev server（`/api/...`）→ n8n Webhook の順にプロキシするので、CORS 設定は不要です

## 起動方法

```bash
npm install
npm run dev
```

ブラウザで http://localhost:5173 を開きます。

n8n がなくても画面を確認できます。モックモードで開くには http://localhost:5173/?mock=1 を使ってください。

## 2つの動作モード

| モード | 使う Webhook | 挙動 |
| --- | --- | --- |
| **sequential**（既定） | `/webhook/magi-unit` を3回 | MELCHIOR → BALTHASAR → CASPER の順に1ユニットずつ問い合わせ、答えが返ったユニットからすぐ点灯します。決議は3つそろった時点で UI 側が計算します（n8n の集計ノードと同じルール） |
| **batch** | `/webhook/magi` を1回 | n8n が `/webhook/magi-unit` を3回順に呼び、まとめた結果を返します。UI は受け取ってから 0.4 秒間隔で順に点灯します |

どちらも n8n 内では1ユニットずつ順番に推論するので、全体の所要時間はほぼ同じです。違いは待ち時間の体感で、sequential では最初の結果が数十秒で出ます。

画面右上の `MODE` 欄に `SEQ` / `BATCH` と表示されます。URL の `?mode=batch` / `?mode=sequential` で一時的に切り替えられます。

## 外部参照（ウェブ検索）

審議の前に、ユニットごとの観点でウェブを検索し、その結果を判断材料として各ユニットに渡せます。小型モデルは知識が少なく古いため、外部の情報で理由を具体的にするのが目的です。

- 議題入力欄の「外部参照」で ON / OFF を切り替えます。初期値は OFF で、最後の選択はブラウザに保存されます
- sequential モード専用です（batch の `/webhook/magi` には組み込んでいません）
- ON のときの流れ：`/api/magi-search` を1回呼ぶ → 各ユニットの `/api/magi-unit` に、そのユニットの検索結果を `context` として渡す
- 検索語は n8n の Code ノードで作ります（モデルには考えさせません）。議題から記号を除いた先頭60字に、人格ごとの追加語を足します

  | ユニット | 観点 | 追加語 |
  | --- | --- | --- |
  | MELCHIOR-1 | データと費用対効果 | データ 統計 費用 |
  | BALTHASAR-2 | 安全とリスク | リスク 安全 影響 |
  | CASPER-3 | 人の受け止め方 | 評判 口コミ 体験談 |

- 1ユニットに渡すのは、上位5件・要約文200字まで・合計1500字までです。URL はモデルに渡さず、画面にだけ表示します
- 検索が失敗しても審議は止まりません。そのユニットは参考資料なしで審議します

> **注意**：外部参照 ON では、議題文がそのまま検索エンジンに送られます。社外秘の内容を含む議題では OFF にしてください。

### SearXNG の構築

検索エンジンにはセルフホストの SearXNG を使います。外部には公開せず、n8n と同じ Docker ネットワーク内に置いて `http://searxng:8080` で呼びます。

Docker Desktop と n8n を起動した状態で、次のコマンドを1回実行します。

```bash
npm run setup:searxng
```

[scripts/setup-searxng.mjs](scripts/setup-searxng.mjs) が次の処理を順に行います。何度実行しても問題ありません。`npm run setup:searxng -- --dry-run` で、実行せずに手順だけ確認できます。

1. `.env` に `SEARXNG_SECRET`（ランダム文字列）がなければ追加する
2. Docker ネットワーク `magi_net` がなければ作る
3. n8n のコンテナを `magi_net` につなぐ（n8n の再起動は不要）。コンテナは n8n のイメージから自動で探します。見つからない場合は `.env` に `N8N_CONTAINER=<コンテナ名>` を書いてください
4. `docker compose -f docker-compose.searxng.yml up -d` で SearXNG を起動する（初回はイメージを取得します）
5. n8n のコンテナ内から `http://searxng:8080/search?q=test&format=json` を呼び、JSON が返ることを確認する

最後に `OK: SearXNG answered JSON` と表示されれば完了です。まだであれば、n8n に `MAGI_workflow.json` をインポートして公開してください。

手動で行う場合は、上の1〜5に対応する `docker` コマンドを実行します。`.env` に `SEARXNG_SECRET` がないと、compose は起動前にエラーで止まります。

設定は [searxng/settings.yml](searxng/settings.yml) です。`search.formats` に `json` がないと `format=json` が 403 になります。SearXNG の設定項目はバージョンで変わることがあるため、更新時は公式ドキュメントを確認してください。

### 画面での表示

- **検索中**：中央の表示が「外部参照中（SEARCHING）」になり、各パネルの REF 欄に自分の検索語が1文字ずつ表示されます。経過時間は検索開始から数えます
- **検索完了**：REF 欄に取得件数（例：`5 RECORDS`）が出ます。失敗したユニットは `NO SIGNAL` です
- **結果**：審議記録の理由の下に参考資料の一覧が出ます。クリックすると新しいタブで開きます。モデルが参照したと申告した資料（`sources`、または理由中の `[番号]`）は強調し、それ以外は暗く表示します。理由の中の `[1]` などにマウスを乗せると、その資料が強調されます
- `/magi-search` 自体が失敗した場合は、3ユニットとも参考資料なしで審議し、決議の下に「外部参照失敗」と表示します
- 検索語と参考資料は履歴にも保存されます

UI が検索中に表示する検索語は、n8n と同じルールでブラウザ側でも作った予測値です（`src/config.ts` の `terms`）。追加語を変えるときは、n8n の「検索語生成」ノードの `ADD_TERMS` と一緒に変えてください。

## 添付資料参照（DOC REF）

見積書、要件定義書、契約書、収支計画書などのファイルを添付し、各ユニットの判断材料として渡せます。仕様、処理フロー、テスト結果は [docs/document-reference.md](docs/document-reference.md) にまとめています。

- 対応形式：PDF / XLSX / CSV / DOCX / TXT / MD（1ファイル10MBまで、最大5件）。画像・スキャン PDF（OCR）は対象外で、テキストが取れない場合は「NO TEXT」と表示します
- 解析はローカルの解析サービス（`magi-docparser`）で行い、**資料の内容は外部に送りません**。解析サービスは外部に出られない Docker ネットワーク上で動きます
- 議題と人格に合わせて、関連する箇所だけを選んで各ユニットに渡します（MELCHIOR は数値・費用、BALTHASAR はリスク・安全、CASPER は利用者・評判を重視）
- 表データの合計・平均・件数などは、コードで計算してから渡します（モデルに計算させません）。Excel の数式は保存済みの計算結果と併記し、計算結果がなければ「計算結果なし」と書きます
- 出典は `[D1]` のような ID で示します（ウェブ検索の資料は `[W1]`）。審議記録で、どのファイルのどこ（ページ、シートとセル範囲、行、見出し）を参照したかを確認できます
- 外部参照（WEB REF）とは独立して切り替えられ、両方を同時に使えます。sequential モード専用です

### 構築

Docker Desktop と n8n を起動した状態で、次の2つを実行します。

```bash
npm run setup:docparser   # 解析サービスを構築・起動し、n8n とつなぐ
restart.bat               # n8n に資料用の Webhook を登録する（./restart.sh / npm run restart でも可）
```

`setup:docparser`（[scripts/setup-docparser.mjs](scripts/setup-docparser.mjs)）は次の処理を順に行います。何度実行しても問題ありません。`-- --dry-run` を付けると手順だけ表示します。

1. 外部に出られない Docker ネットワーク `magi_doc_net` を作る
2. n8n のコンテナをそのネットワークにつなぐ（n8n の再起動は不要）
3. `docker compose -f docker-compose.docparser.yml up -d --build` で解析サービスを作って起動する（初回は Python のイメージとライブラリを取得します）
4. n8n のコンテナから解析サービスに届くことを確認する
5. 解析サービスからインターネットに出られないことを確認する

### 使い方

1. 議題を入力し、入力欄の下の「添付資料」にファイルをドロップします（「ファイルを選択」でも可）
2. 各ファイルが DOCUMENT LOADING → ANALYZING DOCUMENTS → DOCUMENT READY と進みます。失敗したファイルには理由が表示されます。× で個別に削除できます
3. 「添付資料 · DOC REF」を選びます

   | 選択 | 動作 |
   | --- | --- |
   | 不使用（OFF） | 添付資料を使いません |
   | 参照（ON） | 使える資料があれば使います。なければ資料なしで審議し、決議に「添付資料未参照」と表示します |
   | 必須（REQUIRED） | 使える資料がなければ審議を行わず、決議を「保留」にします |

4. 審議を開始すると、「資料照合中」の段階のあと、各パネルの DOC 欄に参照する箇所の数・文字数・ファイル名が出ます
5. 結果の審議記録で、参照された箇所が強調されます。理由の中の `[D3]` などにマウスを乗せると、その箇所が光ります

添付ファイルと解析結果はブラウザのメモリにだけ保持し、ページを閉じると消えます。履歴にはファイル名と出典の位置だけが残り、資料の本文は保存しません。

### 設定

`magi.config.json` の次の項目で調整します。変更後は `restart.bat` を実行してください。

| 項目 | 内容 |
| --- | --- |
| `context.numCtx` | Ollama の `num_ctx`（既定 4096）。資料を多く載せたいときは 8192 などに上げる（CPU では遅くなる） |
| `context.outputReserveTokens` / `tokensPerChar` | 出力用に空けるトークン数と、1文字あたりのトークン数の見積もり |
| `context.webMaxChars` / `docMaxChars` | ウェブ資料・添付資料それぞれの上限文字数（ユニットごと） |
| `documents.maxFiles` / `maxFileMB` | 添付の件数とサイズの上限（UI） |
| `documents.maxRefsPerUnit` / `maxCharsPerRef` | 1ユニットに渡す箇所の数と、1箇所の文字数の上限 |
| `documents.numericUnits` | 数値を優先して選ぶユニット（既定は MELCHIOR-1） |
| `units.<ID>.docTerms` | 人格ごとに重視する語 |

全体（人格プロンプト・議題・ウェブ資料・添付資料・出力）が `numCtx` に収まらないときは、関連性の低い箇所から外します。外した箇所は審議記録に「モデルには渡していません」と表示されます。解析サービス側の上限（ページ数、セル数、展開後のサイズなど）は `docker-compose.docparser.yml` の環境変数で変更できます。

### テスト

```bash
npm run test:workflow     # n8n のコードノード（Node.js のみ）
npm run test:docparser    # 解析サービス（初回のみ: python -m venv docparser/.venv で環境を作り、requirements.txt と pytest を入れる）
```

## .env の設定

`.env.example` を `.env` にコピーして編集します（`.env` がなくても既定値で動きます）。変更したら `npm run dev` を再起動してください。

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `N8N_BASE_URL` | `http://localhost:5678` | n8n の URL。dev server のプロキシ先として使い、ブラウザには公開されません |
| `N8N_UNIT_WEBHOOK_PATH` | `/webhook/magi-unit` | sequential モードの Webhook。テスト用 URL は `/webhook-test/magi-unit` |
| `N8N_WEBHOOK_PATH` | `/webhook/magi` | batch モードの Webhook。テスト用 URL は `/webhook-test/magi` |
| `N8N_SEARCH_WEBHOOK_PATH` | `/webhook/magi-search` | 外部参照の Webhook。テスト用 URL は `/webhook-test/magi-search` |
| `N8N_DOC_WEBHOOK_PATH` | `/webhook/magi-document` | 添付資料の解析の Webhook |
| `N8N_DOC_CONTEXT_WEBHOOK_PATH` | `/webhook/magi-document-context` | 添付資料の選別の Webhook |
| `SEARXNG_SECRET` | なし | SearXNG の秘密鍵（`docker-compose.searxng.yml` が読みます） |
| `N8N_CONTAINER` | 自動検出 | `setup:searxng` / `setup:docparser` / `restart.bat` が操作する n8n のコンテナ名 |
| `VITE_API_MODE` | `sequential` | `sequential` または `batch` |
| `VITE_USE_MOCK` | `false` | `true` にするとモックデータで動作し、n8n を呼びません |

個人用の上書きは `.env.local` に書けます（git 管理外）。

### モック／本番の切り替え

- 既定値は `.env` の `VITE_USE_MOCK` で決まります
- URL で一時的に上書きできます：`?mock=1`（モック）、`?mock=0`（本番）
- 現在のモードは画面右上の `LINK` 欄に `MOCK` / `LIVE` と表示されます
- モック時は、フォームにシナリオ選択欄が出ます（承認2・否決1／全会一致／否決2・承認1／棄権あり／通信途絶／Webhook未登録）

## n8n 側の準備

n8n のワークフローは [MAGI_workflow.json](MAGI_workflow.json) の1つだけです。5つの Webhook がこの中にまとまっています。

| Webhook | ノード | 使う場面 |
| --- | --- | --- |
| `POST /webhook/magi-unit` | 単体議題受付 → 単体整形 → Ollama 推論 → 単体集計 → 単体回答 | sequential モード（既定）。1回の呼び出しで1ユニット分を審議 |
| `POST /webhook/magi-search` | 検索議題受付 → 検索語生成 → SearXNG検索 → 結果整形 → 検索回答 | 外部参照 ON のとき |
| `POST /webhook/magi` | 議題受付 → 議題整形 → MELCHIOR-1 → BALTHASAR-2 → CASPER-3 → 決議集計 → 決議回答 | batch モード。`/webhook/magi-unit` を3回順に呼ぶオーケストレータ |
| `POST /webhook/magi-document` | 資料受付 → 資料解析整形 → 資料解析 → 資料回答 | 添付時。1ファイルを解析サービスに渡す |
| `POST /webhook/magi-document-context` | 資料選別受付 → 資料選別整形 → 資料選別 → 資料選別回答 | DOC REF ON / REQUIRED の審議時。ユニットごとに資料を選ぶ |

1. `MAGI_workflow.json` を n8n にインポートします
2. ワークフローを公開します（n8n 2.x は右上の **Publish**、1.x は **Active** トグル）
   - 以前の分割版（`MAGI 単体審議` / `MAGI 外部参照` / `MAGI 決裁システム (Ollama)`）が残っていれば、非公開にするか削除してください。Webhook のパスが重なります
   - テスト URL を使う場合は、`.env` のパスを `/webhook-test/...` にして、エディタで「Execute workflow」（Listen）を押してから審議を開始します。sequential モードは1回の審議で3回呼ぶので、テスト URL には向きません
3. Ollama を起動し、`magi.config.json` に書いたモデルを pull しておきます

`/webhook/magi` は `{ "proposal", "rule", "contexts": { "MELCHIOR-1": "...", ... } }` を受け取れます（`contexts` は省略可。全ユニット共通の `context` も可）。内部から `http://localhost:5678/webhook/magi-unit` を呼ぶので、n8n のポートを変えた場合は「議題整形」ノードの `unit_webhook_url` も変えてください。

### 単体審議 Webhook の仕様

リクエスト：

```json
{ "proposal": "議題テキスト", "unit": "MELCHIOR-1" | "BALTHASAR-2" | "CASPER-3",
  "context": "[W1] タイトル\n要約文\n\n[W2] ...",
  "doc_context": "[D3] 見積書.pdf / p.2\n本文\n\n[D7] ..." }
```

`context`（ウェブ資料）と `doc_context`（添付資料）は省略できます。両方とも省略したときの動作は、外部参照の追加前とまったく同じです。どちらかがあるときだけ、次のように動きます。

- それぞれ上限文字数（`magi.config.json` の `context.webMaxChars` / `docMaxChars`）で切り詰め、`【` `】` を別の記号に置き換えます。旧形式の `[1]` は `[W1]` として扱います
- 全体が `numCtx` に収まらなければ、関連性の低い箇所から外します（`dropped_refs` で返ります）
- ユーザーメッセージに「参考資料（ウェブ検索結果）」「添付資料（ユーザー提供）」の見出しで資料を付けます
- 出力スキーマに `sources`（文字列の配列）を必須項目として追加します
- Ollama の `num_ctx` を `context.numCtx` にします

レスポンス：

```json
{ "unit": "MELCHIOR-1", "persona": "科学者", "model": "llama3.2:3b",
  "vote": "承認" | "否決" | "棄権", "confidence": 80, "reason": "...", "thinking": "..." | null,
  "used_context": true, "used_doc_context": true, "sources": ["W1", "D3"], "dropped_refs": [],
  "proposal": "...", "decided_at": "ISO8601" }
```

`sources` は、モデルが申告した資料 ID（`sources` と、理由中の `[W1]` `[D3]`）から、実際に渡した ID だけを残したものです。資料がないときは空配列です。

### 外部参照 Webhook の仕様

リクエスト：`{ "proposal": "議題テキスト", "units": ["MELCHIOR-1", "BALTHASAR-2", "CASPER-3"] }`（`units` は省略でき、省略時は3ユニットすべて）

レスポンス：

```json
{ "proposal": "...", "searched_at": "ISO8601",
  "units": {
    "MELCHIOR-1": { "query": "検索語",
      "results": [{ "id": "W1", "title": "...", "url": "https://...", "snippet": "...", "engine": "..." }],
      "context": "[W1] タイトル\n要約文\n\n[W2] ...", "error": null },
    "BALTHASAR-2": { "...": "..." }, "CASPER-3": { "...": "..." } } }
```

`error` が null 以外ならそのユニットの検索は失敗しています（SearXNG に接続できない、タイムアウト15秒、JSON 出力が無効で 403 など）。件数と文字数は、「結果整形」ノードの先頭にある定数で変更できます。追加語と SearXNG の URL は `magi.config.json` で変更します。

### モデル・プロンプトの変更（magi.config.json）

モデルの付け替えは [magi.config.json](magi.config.json) だけを編集します。

```json
{
  "ollamaUrl": "http://host.docker.internal:11434",
  "keepAlive": 0,
  "searxngUrl": "http://searxng:8080",
  "units": {
    "MELCHIOR-1": { "model": "llama3.2:3b", "temperature": 0.3, "persona": "科学者",
                    "searchTerms": "データ 統計 費用", "system": "人格プロンプト…" },
    "BALTHASAR-2": { "...": "..." },
    "CASPER-3": { "...": "..." }
  }
}
```

| 項目 | 内容 |
| --- | --- |
| `model` | Ollama のモデル名（例：`llama3.2:3b`、`qwen3:1.7b`）。事前に `ollama pull` しておく |
| `temperature` | 0〜2。大きいほど答えがばらつく |
| `think` | 省略可。`true` / `false` を書くとリクエストに `think` を付ける。思考に対応していないモデルに付けるとエラーになるので、通常は書かない |
| `persona` / `system` | 人格名と人格プロンプト |
| `searchTerms` | 外部参照で議題に足す追加語 |
| `ollamaUrl` / `searxngUrl` | n8n から見た Ollama と SearXNG の URL |
| `keepAlive` | 推論後にモデルをメモリに残す時間（下の「速度とメモリ」を参照） |

編集したら、再起動スクリプトを実行します。

| 環境 | コマンド |
| --- | --- |
| Windows | `restart.bat`（ダブルクリックでも可） |
| Git Bash / macOS / Linux | `./restart.sh` |
| どこでも | `npm run restart` |

次の処理を順に行います。`--dry-run` を付けると、何も変更せずに手順だけ表示します。

1. `magi.config.json` の内容を `MAGI_workflow.json` に反映する（`npm run apply-config`）
2. n8n 上の現在のワークフローを `backups/` に書き出す（n8n のエディタで直接編集した内容を失わないため。`backups/` は git 管理外）
3. `MAGI_workflow.json` を n8n に取り込み（同じ ID のワークフローを上書き）、公開する
4. n8n のコンテナを再起動し、起動するまで待つ
5. `/webhook/magi-unit`、`/webhook/magi-search`、`/webhook/magi-document` が登録されているか確認する

n8n のコンテナは自動で探します。見つからない場合は `.env` に `N8N_CONTAINER=<コンテナ名>` を書いてください。審議中に実行すると、その審議は途中で切れます。

ワークフローへの反映だけを行う場合は、次のコマンドを使います（n8n には手動で取り込みます）。

```bash
npm run apply-config            # MAGI_workflow.json の「単体整形」「検索語生成」ノードを書き換える
npm run apply-config -- --check # 反映漏れがないか確認だけする
```

UI は `magi.config.json` を直接読むので、待機中のパネルに出るモデル名や、検索中に表示する検索語も自動で揃います。`npm run dev` は再起動不要で、保存した時点で反映されます。

n8n 上で直接ノードを編集した場合は、n8n からエクスポートした JSON で `MAGI_workflow.json` を置き換え、`magi.config.json` も同じ値に直してください。そうしないと、次に再起動スクリプトを実行したときに n8n 側の変更が上書きされます（上書き前の状態は `backups/` に残ります）。

### Ollama の接続先

n8n を Docker で動かしている場合、コンテナ内の `localhost` はコンテナ自身を指します。そのため Ollama の URL は `http://host.docker.internal:11434` にしています。n8n をホストで直接動かす場合は `http://127.0.0.1:11434` に変えてください。

### 速度とメモリ（keep_alive）

`magi.config.json` の `keepAlive` が、Ollama へのリクエストの `keep_alive` になります。

- `0`：推論が終わったらすぐモデルをメモリから外します。3ユニットが別々のモデルでメモリが足りないときに有効です。メモリ 16GB・GPU なしの PC で3つの異なるモデルを使った実測では、Ollama の既定（5分保持）が約250秒、`0` が約135〜145秒でした
- `"5m"` など：その時間だけメモリに残します。**3ユニットが同じモデルの場合はこちらが速くなります**（`0` だと1回の審議で同じモデルを3回読み込み直すため）

### 思考ログ（thinking）について

各ユニットの結果に `thinking`（文字列 または null）が含まれていれば、審議記録の中に「思考ログ」として表示します。これは Ollama の `message.thinking`、または `content` 内の `<think>…</think>` から取り出したものです。

- 思考に対応していないモデル（例：llama3.2、phi4-mini）に `think: true` を送るとエラーになります。そのため、既定ではリクエストに `think` を付けません。対応モデル（qwen3 など）は、指定しなくても思考内容を返します
- 思考を出力すると、そのぶん生成に時間がかかります

## 画面と挙動

- **審議中**：問い合わせ中のユニットのパネルが点滅し、スキャンラインが流れます。順番待ちのユニットは暗く表示されます（batch モードでは3つとも点滅します）。中央の六角形に経過時間と、回答済みのユニット数が表示されます
- **応答待ち**：fetch にタイムアウトは付けていません（ローカル LLM で数分かかる想定）。止めたいときは「審議中断」ボタンを押してください。ただし n8n 側の処理は止まりません
- **結果表示**：承認＝青緑、否決＝赤、棄権＝グレーでパネルが点灯し、3つそろうと決議が大きく表示されます
- **理由と確信度**：パネルにマウスを乗せると理由をプレビューできます。クリックすると下の「審議記録」が開き、全文、思考ログ、ユニットごとの所要時間（sequential モード）が表示されます
- **履歴**：最新30件を localStorage（キー `magi.history.v1`）に保存します。履歴をクリックすると、その結果を演出付きで再表示します
- **エラー表示**

  | 表示 | 原因 |
  | --- | --- |
  | 通信途絶 | n8n に接続できない |
  | 回線未確立 | Webhook が未登録（404） |
  | 応答なし | n8n がエラーを返した |
  | 信号解読不能 | レスポンスの JSON が不正 |

  sequential モードで途中のユニットが失敗した場合、それまでに返ったユニットの結果は表示されたまま残ります。
- `prefers-reduced-motion` が有効な環境では、点滅やスキャンなどのアニメーションを止めます

## トラブルシューティング

- **「回線未確立」になる**：使っているモードのワークフローがインポートされていないか、公開されていません。`MAGI_workflow.json` をインポートして公開してください
- **「通信途絶」になる**：n8n が起動しているか、`N8N_BASE_URL` が正しいか確認してください。dev server のコンソールに `[magi-proxy]` で始まるログが出ます
- **全ユニットが棄権になり、理由が `ECONNREFUSED`**：n8n から Ollama に届いていません。上の「Ollama の接続先」を確認してください
- **REF 欄が全ユニット `NO SIGNAL` になる**：SearXNG が起動していないか、n8n と同じネットワークにつながっていません。`npm run setup:searxng` を実行してください（最後に接続確認まで行います）。詳しい原因は審議記録の参考資料欄に表示されます
- **「外部参照失敗」と出る**：`MAGI_workflow.json` がインポートされていないか、公開されていません
- **添付ファイルが「解析サービスに接続できません」になる**：解析サービスが起動していないか、n8n とつながっていません。`npm run setup:docparser` を実行してください（最後に接続確認まで行います）
- **添付ファイルが「資料解析の Webhook が未登録です」になる**：`restart.bat` を実行して、最新の `MAGI_workflow.json` を n8n に取り込んでください
- **PDF が「NO TEXT」になる**：スキャン画像の PDF です。テキストを含む PDF にするか、内容を TXT / DOCX にしてください
- **補足**：n8n はブラウザ由来の `Origin` ヘッダーが付いた Webhook リクエストを 500 で拒否します。このため、プロキシで `Origin` と `Referer` を外してから転送しています（`vite.config.ts`）

## 構成

```
vite.config.ts               /api/magi-* → n8n のプロキシ（.env から読み込み）
MAGI_workflow.json           n8n：ワークフロー（magi-unit / magi-search / magi / magi-document / magi-document-context）
magi.config.json             モデル・人格プロンプト・検索の追加語・資料の予算と重み語・URL（UI とワークフローの共通設定）
n8n/apply-config.mjs         magi.config.json を MAGI_workflow.json に反映（npm run apply-config）
n8n/test-workflow.mjs        ワークフローのコードノードのテスト（npm run test:workflow）
docparser/                   添付資料の解析サービス（Python。parsers.py：形式ごとの抽出、selector.py：選別、tests/）
docker-compose.docparser.yml 解析サービス（外部に出られない内部ネットワークのみ）
scripts/setup-docparser.mjs  解析サービスのセットアップ（npm run setup:docparser）
docs/document-reference.md   添付資料参照機能の仕様書・テスト結果
restart.bat / restart.sh     設定を反映して n8n に取り込み・公開・再起動（scripts/restart.mjs）
docker-compose.searxng.yml   SearXNG（内部ネットワークのみ）
scripts/setup-searxng.mjs    SearXNG のセットアップ（npm run setup:searxng）
searxng/settings.yml         SearXNG の設定
src/config.ts                モック／モード切替、ユニット定義（magi.config.json を読む）、演出間隔
src/api.ts                   API 呼び出し、レスポンスの正規化、決議計算、エラー分類
src/mock.ts                  モックシナリオ
src/history.ts               localStorage への履歴保存（try/catch 付き）
src/App.tsx                  状態管理（idle → searching → docref → deliberating → revealing → done / error）
src/components/              UnitPanel / Hub / Verdict / UnitLog / HistoryList / ProposalForm / DocumentDrop / Header
src/styles.css               デザイン一式
```

`npm run build` で `dist/` に静的ファイルを出力できます。ただし `/api/...` のプロキシは dev server にしかありません。ビルド版を配信する場合は、配信元のリバースプロキシで同じ転送を設定してください。
