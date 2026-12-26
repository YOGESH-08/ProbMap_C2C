import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://fixmyjilla:fixmyjilla@localhost:5433/fixmyjilla_test",
      UPLOAD_DIR: "./.test-uploads",
      RATE_LIMIT: "false",
      LLM_URL: "http://127.0.0.1:59998/v1",
      ML_URL: "http://127.0.0.1:59999",
    },
    globalSetup: "./test/global-setup.ts",
    fileParallelism: false,
    testTimeout: 15_000,
    hookTimeout: 60_000, // creating a database takes a while on a busy machine
  },
});
