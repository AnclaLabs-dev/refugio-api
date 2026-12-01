import { randomUUID } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { pool } from "../src/db/pool";
import { authFor, balanceOf, createUser, type Auth } from "./helpers";

function postDeposit(auth: Auth, body: Record<string, unknown>) {
  return request(app).post("/wallet/deposit").set(auth).send(body);
}

describe("POST /wallet/deposit", () => {
  it("acredita el monto y devuelve el saldo resultante", async () => {
    const user = await createUser();
    const res = await postDeposit(user.auth, { currency: "ARS", amount: "1500.50", idempotency_key: randomUUID() });

    expect(res.status).toBe(201);
    expect(res.body.replayed).toBe(false);
    expect(res.body.deposit).toMatchObject({ type: "DEPOSIT", currency: "ARS", amount: "1500.50", balance_after: "1500.50" });
    expect(await balanceOf(user.auth, "ARS")).toBe("1500.50");
  });

  it("acepta el monto como número", async () => {
    const user = await createUser();
    const res = await postDeposit(user.auth, { currency: "USD", amount: 100, idempotency_key: randomUUID() });

    expect(res.status).toBe(201);
    expect(await balanceOf(user.auth, "USD")).toBe("100.00");
  });

  it("suma depósitos sucesivos", async () => {
    const user = await createUser();
    await postDeposit(user.auth, { currency: "USD", amount: "10", idempotency_key: randomUUID() }).expect(201);
    const res = await postDeposit(user.auth, { currency: "USD", amount: "5.25", idempotency_key: randomUUID() });

    expect(res.body.deposit.balance_after).toBe("15.25");
  });

  it("repetir la misma idempotency_key no acredita dos veces", async () => {
    const user = await createUser();
    const body = { currency: "ARS", amount: "100", idempotency_key: randomUUID() };
    const first = await postDeposit(user.auth, body).expect(201);

    const second = await postDeposit(user.auth, body);

    expect(second.status).toBe(200);
    expect(second.body.replayed).toBe(true);
    expect(second.body.deposit.id).toBe(first.body.deposit.id);
    expect(await balanceOf(user.auth, "ARS")).toBe("100.00");
  });

  it("depósitos simultáneos con la misma key acreditan una sola vez", async () => {
    const user = await createUser();
    const body = { currency: "ARS", amount: "100", idempotency_key: randomUUID() };

    const results = await Promise.all(Array.from({ length: 5 }, () => postDeposit(user.auth, body)));

    expect(results.filter((res) => res.status === 201)).toHaveLength(1);
    expect(await balanceOf(user.auth, "ARS")).toBe("100.00");
  });

  it("responde 409 si la key ya la usó otro usuario", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    const key = randomUUID();
    await postDeposit(ana.auth, { currency: "ARS", amount: "100", idempotency_key: key }).expect(201);

    const res = await postDeposit(kevin.auth, { currency: "ARS", amount: "100", idempotency_key: key });

    expect(res.status).toBe(409);
    expect(await balanceOf(kevin.auth, "ARS")).toBe("0.00");
  });

  it.each([
    ["menor al mínimo", { currency: "ARS", amount: "0.99" }],
    ["mayor al máximo ARS", { currency: "ARS", amount: "1000000.01" }],
    ["mayor al máximo USD", { currency: "USD", amount: "1000.01" }],
    ["tres decimales", { currency: "ARS", amount: "10.123" }],
    ["negativo", { currency: "ARS", amount: "-10" }],
    ["texto", { currency: "ARS", amount: "diez" }],
    ["moneda cripto", { currency: "BTC", amount: "10" }],
    ["moneda en minúsculas", { currency: "ars", amount: "10" }],
  ])("rechaza un depósito inválido (%s)", async (_case, body) => {
    const user = await createUser();
    const res = await postDeposit(user.auth, { ...body, idempotency_key: randomUUID() });

    expect(res.status).toBe(400);
    expect(await balanceOf(user.auth, "ARS")).toBe("0.00");
  });

  it("acepta los límites exactos por carga", async () => {
    const user = await createUser();

    await postDeposit(user.auth, { currency: "ARS", amount: "1", idempotency_key: randomUUID() }).expect(201);
    await postDeposit(user.auth, { currency: "USD", amount: "1000", idempotency_key: randomUUID() }).expect(201);
  });

  it("rechaza una idempotency_key corta y campos extra", async () => {
    const user = await createUser();

    await postDeposit(user.auth, { currency: "ARS", amount: "10", idempotency_key: "corta" }).expect(400);
    await postDeposit(user.auth, { currency: "ARS", amount: "10", idempotency_key: randomUUID(), extra: 1 }).expect(400);
  });

  it("respeta el tope diario", async () => {
    const user = await createUser();
    await pool.query(
      `INSERT INTO transactions (wallet_id, type, to_currency, to_amount, to_balance_after, idempotency_key)
       VALUES ($1, 'DEPOSIT', 'USD', 99500, 99500, $2)`,
      [user.walletId, randomUUID()]
    );

    await postDeposit(user.auth, { currency: "USD", amount: "500", idempotency_key: randomUUID() }).expect(201);
    const res = await postDeposit(user.auth, { currency: "USD", amount: "1", idempotency_key: randomUUID() });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/^Superaste el tope diario de carga de/);
  });

  it("los depósitos de días anteriores no cuentan para el tope", async () => {
    const user = await createUser();
    await pool.query(
      `INSERT INTO transactions (wallet_id, type, to_currency, to_amount, to_balance_after, idempotency_key, created_at)
       VALUES ($1, 'DEPOSIT', 'USD', 100000, 100000, $2, now() - interval '2 days')`,
      [user.walletId, randomUUID()]
    );

    await postDeposit(user.auth, { currency: "USD", amount: "1000", idempotency_key: randomUUID() }).expect(201);
  });

  it("responde 404 si el usuario no está sincronizado", async () => {
    const res = await postDeposit(authFor(randomUUID(), "x@refugio.test"), { currency: "ARS", amount: "10", idempotency_key: randomUUID() });

    expect(res.status).toBe(404);
  });
});
