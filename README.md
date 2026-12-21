# MAGI 合議決裁端末（Web UI）

n8n の「MAGI 決裁システム」ワークフロー（`MAGI_decision_system.json`）用のフロントエンドです。
3つのユニット（MELCHIOR-1 / BALTHASAR-2 / CASPER-3）の審議の様子と、最終的な決議を表示します。

- Vite + React + TypeScript（外部UIライブラリなし、素の CSS）
- ブラウザ → Vite dev server（`/api/magi`）→ n8n Webhook の順にプロキシするので、CORS 設定は不要です

## 起動方法

```bash
npm install
npm run dev
```

ブラウザで http://localhost:5173 を開きます。

n8n がなくても画面を確認できます。モックモードで開くには http://localhost:5173/?mock=1 を使ってください。

## .env の設定

`.env.example` を `.env` にコピーして編集します（`.env` がなくても既定値で動きます）。変更したら `npm run dev` を再起動してください。

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `N8N_BASE_URL` | `http://localhost:5678` | n8n の URL。dev server のプロキシ先として使い、ブラウザには公開されません |
| `N8N_WEBHOOK_PATH` | `/webhook/magi` | Webhook のパス。テスト用 URL を使うときは `/webhook-test/magi` |
| `VITE_USE_MOCK` | `false` | `true` にするとモックデータで動作し、n8n を呼びません |

個人用の上書きは `.env.local` に書けます（git 管理外）。

### モック／本番の切り替え

- 既定値は `.env` の `VITE_USE_MOCK` で決まります
- URL で一時的に上書きできます：`?mock=1`（モック）、`?mock=0`（本番）
- 現在のモードは画面右上の `LINK` 欄に `MOCK` / `LIVE` と表示されます
- モック時は、フォームにシナリオ選択欄が出ます（承認2・否決1／全会一致／否決2・承認1／棄権あり／通信途絶／Webhook未登録）

## n8n 側の準備

1. `MAGI_decision_system.json` を n8n にインポートします
2. 次のどちらかの方法で接続します
   - **本番 URL**：ワークフローを **Active** にします（`N8N_WEBHOOK_PATH=/webhook/magi`）
   - **テスト URL**：`N8N_WEBHOOK_PATH=/webhook-test/magi` にして、エディタで「Listen for test event」を押してから審議を開始します。テスト URL は1回呼ぶごとに Listen し直す必要があります
3. Ollama を起動し、ワークフローで使う3つのモデルを pull しておきます

### 思考ログ（thinking）について

レスポンスの各ユニットに `thinking`（文字列 または null）が含まれていれば、審議記録の中に「思考ログ」として表示します。これは Ollama の `message.thinking`、または `content` 内の `<think>…</think>` から取り出したものです。

- n8n 側では「決議集計」ノードで `thinking` を出力します。コードは [n8n/aggregate.js](n8n/aggregate.js) です
- 思考に対応していないモデル（例：phi4-mini）に `think: true` を送るとエラーになります。そのため、リクエストに `think` は指定しません。対応モデル（gemma4 や qwen3 など）は、指定しなくても思考内容を返します
- `think: false` を指定すると思考内容は返りません

## 画面と挙動

- **審議中**：3つのパネルが点滅し、スキャンラインが流れます。中央の六角形に経過時間が表示されます
- **応答待ち**：fetch にタイムアウトは付けていません（ローカル LLM で数分かかる想定）。止めたいときは「審議中断」ボタンを押してください。ただし n8n 側の処理は止まりません
- **結果表示**：MELCHIOR → BALTHASAR → CASPER の順に 0.4 秒間隔でパネルが点灯します（承認＝青緑、否決＝赤、棄権＝グレー）。そのあと決議が大きく表示されます
- **理由と確信度**：パネルにマウスを乗せると理由をプレビューできます。クリックすると下の「審議記録」が開いて全文が出ます
- **履歴**：最新30件を localStorage（キー `magi.history.v1`）に保存します。履歴をクリックすると、その結果を演出付きで再表示します
- **エラー表示**

  | 表示 | 原因 |
  | --- | --- |
  | 通信途絶 | n8n に接続できない |
  | 回線未確立 | Webhook が未登録（404） |
  | 応答なし | n8n がエラーを返した |
  | 信号解読不能 | レスポンスの JSON が不正 |

- `prefers-reduced-motion` が有効な環境では、点滅やスキャンなどのアニメーションを止めます

## トラブルシューティング

- **「回線未確立」になる**：ワークフローが Active になっていません。テスト URL を使う場合は、Listen を押し忘れていないか確認してください
- **「通信途絶」になる**：n8n が起動しているか、`N8N_BASE_URL` が正しいか確認してください。dev server のコンソールに `[magi-proxy]` で始まるログが出ます
- **補足**：n8n はブラウザ由来の `Origin` ヘッダーが付いた Webhook リクエストを 500 で拒否します。このため、プロキシで `Origin` と `Referer` を外してから転送しています（`vite.config.ts`）

## 構成

```
vite.config.ts           /api/magi → n8n のプロキシ（.env から読み込み）
src/config.ts            モック切替フラグ、ユニット定義、演出間隔
src/api.ts               本番API呼び出し、レスポンスの正規化、エラー分類
src/mock.ts              モックシナリオ
src/history.ts           localStorage への履歴保存（try/catch 付き）
src/App.tsx              状態管理（idle → deliberating → revealing → done / error）
src/components/          UnitPanel / Hub / Verdict / UnitLog / HistoryList / ProposalForm / Header
src/styles.css           デザイン一式
```

`npm run build` で `dist/` に静的ファイルを出力できます。ただし `/api/magi` のプロキシは dev server にしかありません。ビルド版を配信する場合は、配信元のリバースプロキシで同じ転送を設定してください。
