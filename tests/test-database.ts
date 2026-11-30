import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";

export function resolveTestDatabaseUrl(): string {
  const fileEnv = existsSync(".env") ? parse(readFileSync(".env")) : {};
  const testUrl = process.env.TEST_DATABASE_URL ?? fileEnv.TEST_DATABASE_URL;
  const mainUrl = process.env.DATABASE_URL ?? fileEnv.DATABASE_URL;

  if (!testUrl) {
    throw new Error("Falta TEST_DATABASE_URL en el .env: los tests necesitan una base de datos propia");
  }
  if (testUrl === mainUrl) {
    throw new Error("TEST_DATABASE_URL no puede ser la misma base que DATABASE_URL");
  }
  return testUrl;
}
