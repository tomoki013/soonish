# API とワーカーの実行イメージ。
#
# **1 枚のイメージで両方を動かす**(起動コマンドだけ変える)。
# 別々にすると、片方だけ古い状態でデプロイされる事故が起きる。
# API とワーカーは同じ Domain Services を共有しているので、
# 版がずれると型では気づけないまま挙動だけが食い違う。
#
# 実行は tsx。パッケージが `./src/index.ts` を直接 export する構成なので、
# ビルド成果物を持たずそのまま動かす。起動が数百 ms 遅くなるが、
# ビルド生成物とソースがずれる事故が消えるほうが v1 では価値が高い。

FROM node:26-trixie-slim AS base
# Node 25+ no longer ships corepack. Install the pnpm that mise.toml and
# packageManager name (keep the three in step).
RUN npm install --global pnpm@12.28.0
WORKDIR /app

# ---- 依存の解決 ----
# package.json だけ先に入れて、ソース変更でキャッシュが飛ばないようにする
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
COPY packages/adapters/package.json packages/adapters/
COPY packages/mcp/package.json packages/mcp/
RUN pnpm install --frozen-lockfile

# ---- 実行 ----
FROM base AS runtime
ENV NODE_ENV=production

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=deps /app/apps/worker/node_modules ./apps/worker/node_modules
COPY --from=deps /app/packages/db/node_modules ./packages/db/node_modules
COPY --from=deps /app/packages/domain/node_modules ./packages/domain/node_modules
COPY --from=deps /app/packages/adapters/node_modules ./packages/adapters/node_modules
COPY --from=deps /app/packages/mcp/node_modules ./packages/mcp/node_modules
COPY . .

# root で動かさない
USER node

EXPOSE 8787

# 既定は API。ワーカーは fly.toml の process group で上書きする
CMD ["pnpm", "--filter", "@soonish/api", "start"]
