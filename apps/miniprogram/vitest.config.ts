import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const domainSource = (file: string): string =>
  fileURLToPath(new URL(`../../packages/domain/src/${file}.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@construction\/domain$/, replacement: domainSource("index") },
      { find: /^@construction\/domain\/attendance\.js$/, replacement: domainSource("attendance") },
      { find: /^@construction\/domain\/roles\.js$/, replacement: domainSource("roles") },
      { find: /^@tarojs\/taro$/, replacement: fileURLToPath(new URL("./test/taro-mock.ts", import.meta.url)) }
    ]
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"]
  }
});
