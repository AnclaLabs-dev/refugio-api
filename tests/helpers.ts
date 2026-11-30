import { randomUUID } from "node:crypto";
import request from "supertest";
import { app } from "../src/app";
import { pool } from "../src/db/pool";

export type Auth = { Authorization: string };

export type TestUser = { uid: string; email: string; auth: Auth; alias: string; walletId: string };

export function tokenFor(uid: string, email?: string) {
  return `test:${uid}:${email ?? ""}`;
}

export function authFor(uid: string, email?: string): Auth {
  return { Authorization: `Bearer ${tokenFor(uid, email)}` };
}

export async function createUser(name = "Usuario Test"): Promise<TestUser> {
  const uid = randomUUID();
  const email = `${uid}@refugio.test`;
  const auth = authFor(uid, email);
  const res = await request(app).post("/auth/sync").set(auth).send({ name }).expect(201);
  return { uid, email, auth, alias: res.body.user.alias as string, walletId: await walletIdOf(uid) };
}

export async function walletIdOf(uid: string): Promise<string> {
  const result = await pool.query<{ id: string }>(
    "SELECT w.id FROM wallets w JOIN users u ON u.id = w.user_id WHERE u.firebase_uid = $1",
    [uid]
  );
  return result.rows[0].id;
}

export async function deposit(auth: Auth, currency: string, amount: string) {
  return request(app).post("/wallet/deposit").set(auth).send({ currency, amount, idempotency_key: randomUUID() }).expect(201);
}

export function transfer(auth: Auth, toAlias: string, currency: string, amount: string, idempotencyKey: string = randomUUID()) {
  return request(app).post("/transfers").set(auth).send({ to_alias: toAlias, currency, amount, idempotency_key: idempotencyKey });
}

export async function balanceOf(auth: Auth, currency: string): Promise<string> {
  const res = await request(app).get(`/wallet/balances/${currency}`).set(auth);
  return res.body.balance.amount;
}

export async function setBalance(walletId: string, currency: string, amount: string) {
  await pool.query("UPDATE balances SET amount = $1::numeric WHERE wallet_id = $2 AND currency_code = $3", [amount, walletId, currency]);
}
