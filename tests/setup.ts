import { afterAll, afterEach, beforeEach, vi } from "vitest";
import { pool } from "../src/db/pool";
import { waitForPendingEmails } from "../src/services/email.service";
import { resetSesMock } from "./email-mock";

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

vi.mock("@aws-sdk/client-ses", async () => {
  const { sesSend } = await import("./email-mock");
  return {
    SESClient: class {
      send = sesSend;
    },
    SendEmailCommand: class {
      constructor(public input: unknown) {}
    },
    VerifyEmailIdentityCommand: class {
      constructor(public input: unknown) {}
    },
  };
});

beforeEach(async () => {
  resetSesMock();
  await pool.query("TRUNCATE users, wallets, balances, transactions, savings_goals CASCADE");
});

afterEach(async () => {
  await waitForPendingEmails();
});

afterAll(async () => {
  await pool.end();
});
