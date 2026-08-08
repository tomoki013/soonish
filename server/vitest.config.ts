import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{apps,packages}/*/src/**/*.test.ts"],
    environment: "node",
    // 統合テストは 1 つの Postgres を共有し、各テストの前に truncate する。
    // ファイル並列のままだと互いのデータを消し合うため直列に流す。
    // (スイート全体で 1 秒程度なので、スキーマ分離の複雑さに見合わない)
    fileParallelism: false,
  },
});
