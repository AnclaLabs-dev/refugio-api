import { afterAll, beforeEach, vi } from "vitest";
import { pool } from "../src/db/pool";

vi.mock("../src/config/firebase", () => ({
  firebaseAuth: {
    verifyIdToken: async (token: string) => {
      const [prefix, uid, email] = token.split(":");
      if (prefix !== "test" || !uid) {
        throw new Error("Token inválido");
      }
      return { uid, email: email || undefined };
    },
  },
}));

beforeEach(async () => {
  await pool.query("TRUNCATE users, wallets, balances, transactions, savings_goals CASCADE");
});

afterAll(async () => {
  await pool.end();
});
