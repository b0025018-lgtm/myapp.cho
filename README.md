# Choshux — 飲食店・小売店向けAIシフト自動作成アプリ

React + Vite + TypeScript + Tailwind CSS（Cloudflare Pages）、Hono + TypeScript（Cloudflare Workers）、Cloudflare D1、Gemini API（無料枠）で構成されたシフト自動作成アプリケーションです。

## プロジェクト構成

```text
.
├── package.json              # npm workspaces ルート設定
├── db/
│   ├── schema.sql            # D1 テーブル定義 (stores, staff, shift_requests, shifts)
│   └── seed.sql              # 飲食店1店舗 + スタッフ10名 + 1週間分の希望シフトテストデータ
├── packages/
│   └── shared/               # API・フロントエンド共通の TypeScript 型定義
└── apps/
    ├── api/                  # Hono + TypeScript (Cloudflare Workers)
    │   ├── wrangler.toml     # Workers / D1 バインディング設定
    │   ├── .dev.vars.example # ローカル開発用シークレット雛形
    │   └── src/index.ts
    └── web/                  # React + Vite + TypeScript + Tailwind CSS (Cloudflare Pages)
        └── src/App.tsx
```

## ローカル開発セットアップ

### 1. 依存関係のインストール

```bash
npm install
```

### 2. ローカルシークレットの設定

```bash
cp apps/api/.dev.vars.example apps/api/.dev.vars
# apps/api/.dev.vars の GEMINI_API_KEY を設定
```

### 3. ローカル D1 データベースの作成・シード投入

```bash
npm run db:reset:local
```

### 4. 型生成・開発サーバー起動

```bash
# Workers バインディング型生成
npm --workspace=apps/api run types

# ターミナル1: Workers API (http://127.0.0.1:8787)
npm run dev:api

# ターミナル2: Vite フロントエンド (http://localhost:5173)
npm run dev:web
```

## 本番 D1 作成とデプロイ手順

1. D1 データベースを作成し、出力された `database_id` を [apps/api/wrangler.toml](./apps/api/wrangler.toml) に反映する:
   ```bash
   npx wrangler d1 create choshux-db
   ```
2. 本番 D1 へスキーマ・シードを適用:
   ```bash
   npx wrangler d1 execute choshux-db --remote --file=db/schema.sql
   npx wrangler d1 execute choshux-db --remote --file=db/seed.sql
   ```
3. Gemini API キーを Workers シークレットとして登録:
   ```bash
   npx wrangler secret put GEMINI_API_KEY --config apps/api/wrangler.toml
   ```
4. Workers API / Pages フロントエンドをデプロイ:
   ```bash
   npm --workspace=apps/api run deploy
   npm --workspace=apps/web run build
   npx wrangler pages deploy apps/web/dist --project-name=choshux
   ```
