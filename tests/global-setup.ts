import { runner } from "node-pg-migrate";
import { resolveTestDatabaseUrl } from "./test-database";

export default async function setup() {
  await runner({
    databaseUrl: resolveTestDatabaseUrl(),
    dir: "migrations",
    direction: "up",
    migrationsTable: "pgmigrations",
    log: () => {},
  });
}
