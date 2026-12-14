import { defineConfig } from "vitest/config";

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5435/feasibility3d_test";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // DB tests use their own database so they never wipe the demo data.
    globalSetup: ["tests/setup-db.ts"],
    env: { DATABASE_URL: TEST_DATABASE_URL },
    // The DB integration tests share one local Postgres; run files one at a
    // time so their TRUNCATE setup does not clobber each other.
    fileParallelism: false,
  },
});
