import { randomUUID } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { pool } from "../src/db/pool";
import { authFor, balanceOf, createUser, deposit, setBalance, transfer } from "./helpers";

describe("POST /transfers", () => {
  it("mueve el dinero entre las dos cuentas", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    await deposit(ana.auth, "ARS", "1000");

    const res = await transfer(ana.auth, kevin.alias, "ARS", "250.50");

    expect(res.status).toBe(201);
    expect(res.body.replayed).toBe(false);
    expect(res.body.transfer).toMatchObject({
      direction: "sent",
      currency: "ARS",
      amount: "250.50",
      balance_after: "749.50",
      counterparty: { name: "Kevin", alias: kevin.alias },
    });
    expect(await balanceOf(ana.auth, "ARS")).toBe("749.50");
    expect(await balanceOf(kevin.auth, "ARS")).toBe("250.50");
  });

  it("registra dos movimientos enlazados por transfer_id", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    await deposit(ana.auth, "USD", "100");

    await transfer(ana.auth, kevin.alias, "USD", "40").expect(201);

    const rows = await pool.query(
      `SELECT wallet_id, from_currency, to_currency, counterparty_wallet_id, transfer_id
       FROM transactions WHERE type = 'TRANSFER' ORDER BY from_currency NULLS LAST`
    );
    expect(rows.rows).toHaveLength(2);
    const [sent, received] = rows.rows;
    expect(sent).toMatchObject({ wallet_id: ana.walletId, from_currency: "USD", to_currency: null, counterparty_wallet_id: kevin.walletId });
    expect(received).toMatchObject({ wallet_id: kevin.walletId, from_currency: null, to_currency: "USD", counterparty_wallet_id: ana.walletId });
    expect(sent.transfer_id).toBe(received.transfer_id);
  });

  it("encuentra el alias sin distinguir mayúsculas", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    await deposit(ana.auth, "ARS", "100");

    const res = await transfer(ana.auth, kevin.alias.toUpperCase(), "ARS", "10");

    expect(res.status).toBe(201);
  });

  it("responde 404 si el alias no existe", async () => {
    const ana = await createUser("Ana");
    await deposit(ana.auth, "ARS", "100");

    const res = await transfer(ana.auth, "no.existe", "ARS", "10");

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("No existe ningún usuario con ese alias");
  });

  it("no permite transferirse a uno mismo", async () => {
    const ana = await createUser("Ana");
    await deposit(ana.auth, "ARS", "100");

    const res = await transfer(ana.auth, ana.alias, "ARS", "10");

    expect(res.status).toBe(422);
    expect(res.body.error).toBe("No se puede transferir a la propia cuenta");
  });

  it("responde 422 con el saldo disponible si no alcanza", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    await deposit(ana.auth, "ARS", "50");

    const res = await transfer(ana.auth, kevin.alias, "ARS", "50.01");

    expect(res.status).toBe(422);
    expect(res.body.error).toBe("Saldo insuficiente: tenés 50.00 ARS");
    expect(await balanceOf(ana.auth, "ARS")).toBe("50.00");
    expect(await balanceOf(kevin.auth, "ARS")).toBe("0.00");
  });

  it("permite transferir el saldo exacto", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    await deposit(ana.auth, "USD", "50");

    await transfer(ana.auth, kevin.alias, "USD", "50").expect(201);

    expect(await balanceOf(ana.auth, "USD")).toBe("0.00");
  });

  it("repetir la misma idempotency_key no transfiere dos veces", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    await deposit(ana.auth, "ARS", "1000");
    const key = randomUUID();
    const first = await transfer(ana.auth, kevin.alias, "ARS", "100", key).expect(201);

    const second = await transfer(ana.auth, kevin.alias, "ARS", "100.00", key);

    expect(second.status).toBe(200);
    expect(second.body.replayed).toBe(true);
    expect(second.body.transfer.id).toBe(first.body.transfer.id);
    expect(await balanceOf(ana.auth, "ARS")).toBe("900.00");
    expect(await balanceOf(kevin.auth, "ARS")).toBe("100.00");
  });

  it("responde 422 si la misma key se reusa con otros datos", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    const luis = await createUser("Luis");
    await deposit(ana.auth, "ARS", "1000");
    await deposit(ana.auth, "USD", "100");
    const key = randomUUID();
    await transfer(ana.auth, kevin.alias, "ARS", "100", key).expect(201);

    for (const [alias, currency, amount] of [
      [kevin.alias, "ARS", "200"],
      [kevin.alias, "USD", "100"],
      [luis.alias, "ARS", "100"],
    ]) {
      const res = await transfer(ana.auth, alias, currency, amount, key);
      expect(res.status).toBe(422);
      expect(res.body.error).toBe("La idempotency_key ya se usó en una transferencia con otros datos");
    }
  });

  it("responde 409 si la key pertenece a otra operación", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    const key = randomUUID();
    await request(app).post("/wallet/deposit").set(ana.auth).send({ currency: "ARS", amount: "100", idempotency_key: key }).expect(201);

    const res = await transfer(ana.auth, kevin.alias, "ARS", "10", key);

    expect(res.status).toBe(409);
  });

  it.each([
    ["monto cero", { amount: "0" }],
    ["tres decimales", { amount: "1.001" }],
    ["moneda cripto", { currency: "USDT" }],
    ["alias inválido", { to_alias: "a" }],
    ["sobre el tope diario", { amount: "100001" }],
  ])("rechaza una transferencia inválida (%s)", async (_case, override) => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    const body = { to_alias: kevin.alias, currency: "USD", amount: "10", idempotency_key: randomUUID(), ...override };

    const res = await request(app).post("/transfers").set(ana.auth).send(body);

    expect(res.status).toBe(400);
  });

  it("respeta el tope diario acumulado", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    await setBalance(ana.walletId, "USD", "200000");

    await transfer(ana.auth, kevin.alias, "USD", "60000").expect(201);
    await transfer(ana.auth, kevin.alias, "USD", "40000").expect(201);
    const res = await transfer(ana.auth, kevin.alias, "USD", "0.01");

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/^Superaste el tope diario de transferencias de/);
    expect(await balanceOf(ana.auth, "USD")).toBe("100000.00");
  });

  it("lo recibido no cuenta para el tope diario de quien recibe", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    await setBalance(ana.walletId, "USD", "100000");

    await transfer(ana.auth, kevin.alias, "USD", "100000").expect(201);
    await transfer(kevin.auth, ana.alias, "USD", "100000").expect(201);
  });

  it("transferencias simultáneas no gastan más que el saldo", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    await deposit(ana.auth, "ARS", "1000");

    const results = await Promise.all(Array.from({ length: 5 }, () => transfer(ana.auth, kevin.alias, "ARS", "300")));

    expect(results.filter((res) => res.status === 201)).toHaveLength(3);
    expect(results.filter((res) => res.status === 422)).toHaveLength(2);
    expect(await balanceOf(ana.auth, "ARS")).toBe("100.00");
    expect(await balanceOf(kevin.auth, "ARS")).toBe("900.00");
  });

  it("transferencias cruzadas simultáneas no se bloquean entre sí", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    await deposit(ana.auth, "ARS", "1000");
    await deposit(kevin.auth, "ARS", "1000");

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? transfer(ana.auth, kevin.alias, "ARS", "10") : transfer(kevin.auth, ana.alias, "ARS", "10")))
    );

    expect(results.every((res) => res.status === 201)).toBe(true);
    expect(await balanceOf(ana.auth, "ARS")).toBe("1000.00");
    expect(await balanceOf(kevin.auth, "ARS")).toBe("1000.00");
  });

  it("responde 404 si quien envía no está sincronizado", async () => {
    const kevin = await createUser("Kevin");

    const res = await transfer(authFor(randomUUID(), "x@refugio.test"), kevin.alias, "ARS", "10");

    expect(res.status).toBe(404);
  });
});
