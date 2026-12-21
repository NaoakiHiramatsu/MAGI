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
| **batch** | `/webhook/magi` を1回 | 3ユニット分の結果をまとめて受け取り、0.4 秒間隔で順に点灯します |

どちらも n8n 内では1ユニットずつ順番に推論するので、全体の所要時間はほぼ同じです。違いは待ち時間の体感で、sequential では最初の結果が数十秒で出ます。

画面右上の `MODE` 欄に `SEQ` / `BATCH` と表示されます。URL の `?mode=batch` / `?mode=sequential` で一時的に切り替えられます。

## .env の設定

`.env.example` を `.env` にコピーして編集します（`.env` がなくても既定値で動きます）。変更したら `npm run dev` を再起動してください。

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `N8N_BASE_URL` | `http://localhost:5678` | n8n の URL。dev server のプロキシ先として使い、ブラウザには公開されません |
| `N8N_UNIT_WEBHOOK_PATH` | `/webhook/magi-unit` | sequential モードの Webhook。テスト用 URL は `/webhook-test/magi-unit` |
| `N8N_WEBHOOK_PATH` | `/webhook/magi` | batch モードの Webhook。テスト用 URL は `/webhook-test/magi` |
| `VITE_API_MODE` | `sequential` | `sequential` または `batch` |
| `VITE_USE_MOCK` | `false` | `true` にするとモックデータで動作し、n8n を呼びません |

個人用の上書きは `.env.local` に書けます（git 管理外）。

### モック／本番の切り替え

- 既定値は `.env` の `VITE_USE_MOCK` で決まります
- URL で一時的に上書きできます：`?mock=1`（モック）、`?mock=0`（本番）
- 現在のモードは画面右上の `LINK` 欄に `MOCK` / `LIVE` と表示されます
- モック時は、フォームにシナリオ選択欄が出ます（承認2・否決1／全会一致／否決2・承認1／棄権あり／通信途絶／Webhook未登録）

## n8n 側の準備

| ファイル | ワークフロー名 | Webhook | 使うモード |
| --- | --- | --- | --- |
| `MAGI_unit_workflow.json` | MAGI 単体審議 (Ollama) | `POST /webhook/magi-unit` | sequential（既定） |
| `MAGI_decision_system.json` | MAGI 決裁システム (Ollama) | `POST /webhook/magi` | batch |

1. 使うモードのワークフローを n8n にインポートします（両方入れても問題ありません）
2. ワークフローを公開します（n8n 2.x は右上の **Publish**、1.x は **Active** トグル）
   - テスト URL を使う場合は、`.env` のパスを `/webhook-test/...` にして、エディタで「Execute workflow」（Listen）を押してから審議を開始します。sequential モードは1回の審議で3回呼ぶので、テスト URL には向きません
3. Ollama を起動し、使う3つのモデルを pull しておきます

### 単体審議 Webhook の仕様

リクエスト：

```json
{ "proposal": "議題テキスト", "unit": "MELCHIOR-1" | "BALTHASAR-2" | "CASPER-3" }
```

レスポンス：

```json
{ "unit": "MELCHIOR-1", "persona": "科学者", "model": "phi4-mini:latest",
  "vote": "承認" | "否決" | "棄権", "confidence": 80, "reason": "...", "thinking": "..." | null,
  "proposal": "...", "decided_at": "ISO8601" }
```

### モデル・プロンプトの変更

`MAGI_unit_workflow.json` は `MAGI_decision_system.json` から生成しています（人格プロンプト、モデル、Ollama の URL を共通にするため）。batch 側を編集したら、次のコマンドで作り直してください。

```bash
node n8n/build-unit-workflow.mjs
```

n8n 上で直接編集する場合は、「単体整形」ノードの先頭にある `OLLAMA_URL`、`KEEP_ALIVE`、`UNITS`（人格・モデル・プロンプト）を書き換えます。

### Ollama の接続先

n8n を Docker で動かしている場合、コンテナ内の `localhost` はコンテナ自身を指します。そのため Ollama の URL は `http://host.docker.internal:11434` にしています。n8n をホストで直接動かす場合は `http://127.0.0.1:11434` に変えてください。

### 速度とメモリ（keep_alive）

両方のワークフローとも、Ollama へのリクエストに `keep_alive: 0` を付けています。推論が終わったモデルはすぐメモリから外れ、メモリに載るモデルが常に1つになります。

メモリ 16GB・GPU なしの PC で、3つのモデルを最初から読み込む場合の実測値です。

| 設定 | 合計時間 |
| --- | --- |
| Ollama の既定（5分間保持） | 約 250 秒（メモリ不足でディスクとのやり取りが発生し、gemma4 の読み込みだけで約 110 秒） |
| `keep_alive: 0` | 約 135〜145 秒 |

メモリに余裕がある環境では、`'10m'` などにして保持したほうが、続けて審議するときに速くなります。

### 思考ログ（thinking）について

各ユニットの結果に `thinking`（文字列 または null）が含まれていれば、審議記録の中に「思考ログ」として表示します。これは Ollama の `message.thinking`、または `content` 内の `<think>…</think>` から取り出したものです。

- batch 側の集計コードは [n8n/aggregate.js](n8n/aggregate.js) です
- 思考に対応していないモデル（例：phi4-mini）に `think: true` を送るとエラーになります。そのため、リクエストに `think` は指定しません。対応モデル（gemma4 や qwen3 など）は、指定しなくても思考内容を返します
- 思考を出力すると、そのぶん生成に時間がかかります（gemma4 で 30〜40 秒ほど）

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

- **「回線未確立」になる**：使っているモードのワークフローがインポートされていないか、公開されていません。sequential モードには `MAGI_unit_workflow.json` が必要です
- **「通信途絶」になる**：n8n が起動しているか、`N8N_BASE_URL` が正しいか確認してください。dev server のコンソールに `[magi-proxy]` で始まるログが出ます
- **全ユニットが棄権になり、理由が `ECONNREFUSED`**：n8n から Ollama に届いていません。上の「Ollama の接続先」を確認してください
- **補足**：n8n はブラウザ由来の `Origin` ヘッダーが付いた Webhook リクエストを 500 で拒否します。このため、プロキシで `Origin` と `Referer` を外してから転送しています（`vite.config.ts`）

## 構成

```
vite.config.ts               /api/magi-unit, /api/magi → n8n のプロキシ（.env から読み込み）
MAGI_unit_workflow.json      n8n：単体審議ワークフロー（sequential）
MAGI_decision_system.json    n8n：一括審議ワークフロー（batch）
n8n/build-unit-workflow.mjs  batch 側から単体審議ワークフローを生成
n8n/aggregate.js             batch 側「決議集計」ノードのコード
src/config.ts                モック／モード切替、ユニット定義、演出間隔
src/api.ts                   API 呼び出し、レスポンスの正規化、決議計算、エラー分類
src/mock.ts                  モックシナリオ
src/history.ts               localStorage への履歴保存（try/catch 付き）
src/App.tsx                  状態管理（idle → deliberating → revealing → done / error）
src/components/              UnitPanel / Hub / Verdict / UnitLog / HistoryList / ProposalForm / Header
src/styles.css               デザイン一式
```

`npm run build` で `dist/` に静的ファイルを出力できます。ただし `/api/...` のプロキシは dev server にしかありません。ビルド版を配信する場合は、配信元のリバースプロキシで同じ転送を設定してください。
