import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./migrations",
  dbCredentials: {
    url: process.env["DATABASE_URL"] ?? "postgres://soonish:soonish@localhost:5432/soonish",
  },
  casing: "snake_case",
  verbose: true,
  strict: true,
});
