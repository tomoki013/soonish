# デプロイ手順(Fly.io)

設計の根拠は `soonish-v1-design.md` §19.5。ここは手順だけ。

**すべてリポジトリのルート(`soonish/`)から実行する。**

2 つ気をつける点がある。どちらも実際に踏んだ:

1. `fly` は cwd の `fly.toml` を暗黙に読む。だから **`--app` を毎回明示する**
2. `fly deploy <作業ディレクトリ>` に作業ディレクトリを渡すと、flyctl はそこへ
   移動してから `--config` を解決する。つまり **`--config` はリポジトリのルートからではなく、
   渡した作業ディレクトリからの相対パス**になる

## なぜコンテナが要るのか

**PGroonga。** 日本語の語彙検索(§8)の中核で、これが無いと
「彼女と行きたくて保存した東京のお店」が引けない。そして PGroonga は:

- Neon / Supabase / RDS / Fly Postgres — **どれも拡張の追加を許していない**
- Cloudflare D1(SQLite)— pgvector すら入らない

拡張を入れた Postgres を自分で動かす以外に道が無い。それが
`server/docker/postgres/Dockerfile`。ここがコンテナ必須の唯一の理由で、
API とワーカーは Node が動けばどこでもよい(Fly が結局コンテナなので揃えてある)。

---

## 0. 準備

```bash
brew install flyctl && fly auth login
```

`fly launch` は使わない。対話的でうるさく、既存の `fly.toml` を書き換えることがある。
代わりに `fly apps create` で作って `fly deploy` で配る。

---

## 1. DB を立てる

```bash
fly apps create soonish-db
```

```bash
fly volumes create pgdata --size 10 --region nrt --app soonish-db --yes
```

**`base64` を使わない。** この値は手順 3 で
`postgres://soonish:<パスワード>@...` という URL に埋める。base64 は `+` `/` `=` を
含むことがあり、そのまま入れると URL が壊れる。hex なら安全:

```bash
openssl rand -hex 24
```

出た値を控えてから設定する(`$(...)` で直接渡すと自分でも値が分からなくなる):

```bash
fly secrets set POSTGRES_PASSWORD="控えた値" --app soonish-db
```

**設定できたか必ず確認する。** 名前を打ち間違えても Fly は何も言わずに受け付け、
コンテナ側では「パスワード未設定」として起動に失敗する(`POStGRES_PASSWORD` で実際に踏んだ):

```bash
fly secrets list --app soonish-db
```

`POSTGRES_PASSWORD` と**一字一句同じ**であること。違っていたら:

```bash
fly secrets unset <間違った名前> --app soonish-db
```

```bash
fly deploy server/docker/postgres --config fly.toml --app soonish-db
```

`--config fly.toml` が `server/docker/postgres/fly.toml` を指す
(作業ディレクトリからの相対パスなので)。

**外に公開しない。** Fly の内部ネットワーク(`.internal`)からだけ届けばよい。

起動を確認する:

```bash
fly status --app soonish-db
```

`STATE` が `stopped` のままなら、**手で起動する**。一度でも起動に失敗すると
`max restart count of 10` に達してマシンが停止し、その後 `fly deploy` しても
**再起動されない**(実際に踏んだ):

```bash
fly machine start <マシンID> --app soonish-db
```

拡張が入ったことまで確認しておく。ここが Soonish の土台なので、
あとで検索が効かないと分かるより先に見ておく:

```bash
fly ssh console --app soonish-db \
  --command "psql -U soonish -d soonish -c 'select extname, extversion from pg_extension'"
```

`pgroonga` と `vector` が並べば成功。

---

## 2. R2 のバケットを作る

Cloudflare ダッシュボード → R2 → バケット作成(例 `soonish-imports`)。
API トークンは **Object Read & Write** で発行する。

---

## 3. API とワーカーを立てる

```bash
fly apps create soonish
```

```bash
fly secrets set \
  DATABASE_URL="postgres://soonish:<1で作ったパスワード>@soonish-db.internal:5432/soonish" \
  JWT_SIGNING_SECRET="$(openssl rand -hex 32)" \
  API_BASE_URL="https://soonish.fly.dev" \
  BLOB_S3_ENDPOINT="https://<account-id>.r2.cloudflarestorage.com" \
  BLOB_S3_BUCKET="soonish-imports" \
  BLOB_S3_ACCESS_KEY_ID="..." \
  BLOB_S3_SECRET_ACCESS_KEY="..." \
  BLOB_S3_REGION="auto" \
  --app soonish
```

`API_BASE_URL` は **OAuth の issuer になる**。独自ドメインに移すときはここも変える
(発行済みのトークンは issuer が変わると無効になる)。

```bash
fly deploy server --config fly.toml --app soonish
```

---

## 4. マイグレーション

```bash
fly ssh console --app soonish --command "pnpm --filter @soonish/db db:migrate"
```

拡張(pgvector / PGroonga)の作成もこのコマンドが行う(`packages/db/src/migrate.ts`)。

---

## 5. 動作確認

```bash
curl https://soonish.fly.dev/health
```

`revision` がデプロイした版か確認する。

```bash
fly status --app soonish
```

**api と worker の両方が running になっていること。** ワーカーが落ちていると
保存はできるのにメタデータも AI 推定も付かない、という分かりにくい壊れ方をする。

```bash
fly logs --app soonish
```

---

## 6. cleanup を定期実行する

期限切れの scope / 認可コード / トークンと、孤児になったアップロードを掃除する。
1 日 1 回で足りる。

```bash
fly machine run . --schedule daily --app soonish \
  --command "pnpm --filter @soonish/worker exec tsx -e \
    'import {makeWorkerUtils} from \"graphile-worker\";
     const u = await makeWorkerUtils({connectionString: process.env.DATABASE_URL});
     await u.addJob(\"cleanup\", {}); await u.release();'"
```

---

## 毎回のデプロイ

```bash
fly deploy server --config fly.toml --app soonish
```

`fly.toml` の `[processes]` で API とワーカーが同じイメージから立ち上がる。
**版がずれないのが要**で、別々のアプリにすると片方だけ古い状態が起きる。

---

## 接続先の切り替え(設定済み)

**Debug はローカル、Release は本番**に自動で切り替わる。
`project.yml` の `SOONISH_API_BASE_URL` を configuration ごとに持たせ、
Info.plist の `SoonishAPIBaseURL` 経由で `SoonishConfiguration.fromBundle` が読む。

手で切り替えないのが要。実機に流したビルドが手元のサーバーを向いていると、
「実機で動かない」の原因がしばらく分からない。

確認:

```bash
plutil -extract SoonishAPIBaseURL raw <ビルド成果物>/Soonish.app/Info.plist
```

MCP の URL は `https://soonish.fly.dev/mcp`。
アプリの「いつものAI」から出るチュートリアルにこの URL が表示される。

---

## 落とし穴

- **`fly` は cwd の `fly.toml` を暗黙に読む。** `--app` を毎回書く。
  書かずにルートから叩くと `missing an app name` で止まる(実際に踏んだ)。
- **`--config` は作業ディレクトリからの相対パス。** `fly deploy server --config server/fly.toml`
  と書くと `server/server/fly.toml` を探しに行って `config file not found` になる(実際に踏んだ)。
- **DB に `[[services]]` を置かない。** services は「公開エッジに出す」宣言なので、
  Postgres を外に晒すことになる。内部ネットワーク(6PN)は services 無しでも通る。
- **`DEV_AUTH_ENABLED` を本番に置かない。** 置いてもサーバー側の多重ガードが
  localhost 以外で拒否するが、そもそも渡さない(`apps/api/src/auth/dev-auth.ts`)。
- **`min_machines_running` を 0 にしない。** MCP クライアントは前触れなく叩きに来る。
  コールドスタート中に OAuth のやり取りが落ちると、ユーザーには
  「AI から繋がらない」としか見えない。
- **アップロード置き場は R2 にする。** API とワーカーは別のマシンなので、
  ローカルディスクだとワーカーがアップロードを読めない(同じ形の事故を一度踏んだ。§9.6)。
- **secrets の名前を打ち間違えても Fly は警告しない。** 設定後に `fly secrets list` で
  名前を目で確認する。DB なら「パスワード未設定」で起動に失敗し、
  smoke check が落ちて `machine not found` という原因の見えないエラーになる(実際に踏んだ)。
- **パスワードに base64 を使わない。** `+` `/` `=` が `DATABASE_URL` を壊す。`openssl rand -hex` を使う。
- **起動に失敗したマシンは `fly deploy` では復活しない。** `max restart count` に達すると
  停止したままになる。secret などを直したあとは `fly machine start` で明示的に起こす(実際に踏んだ)。
- **DB のバックアップは自前。** Fly のボリュームスナップショットは既定で 5 日保持。
  `fly volumes snapshots list` で確認できる。足りなければ `pg_dump` を別途回す。
