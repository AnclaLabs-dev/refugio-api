import { randomUUID } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { authFor, createUser } from "./helpers";

describe("GET /wallet", () => {
  it("devuelve los 4 saldos en 0 con sus decimales", async () => {
    const user = await createUser();
    const res = await request(app).get("/wallet").set(user.auth);

    expect(res.status).toBe(200);
    expect(res.body.wallet.id).toBe(user.walletId);
    const amounts = Object.fromEntries(res.body.wallet.balances.map((b: { currency_code: string; amount: string }) => [b.currency_code, b.amount]));
    expect(amounts).toEqual({ ARS: "0.00", USD: "0.00", USDT: "0.000000", BTC: "0.00000000" });
  });

  it("responde 404 si el usuario no está sincronizado", async () => {
    const res = await request(app).get("/wallet").set(authFor(randomUUID(), "x@refugio.test"));

    expect(res.status).toBe(404);
  });
});

describe("GET /wallet/balances/:currency", () => {
  it("devuelve un saldo sin distinguir mayúsculas", async () => {
    const user = await createUser();
    const res = await request(app).get("/wallet/balances/usd").set(user.auth);

    expect(res.status).toBe(200);
    expect(res.body.balance).toMatchObject({ currency_code: "USD", amount: "0.00" });
  });

  it("responde 404 para una moneda no soportada", async () => {
    const user = await createUser();
    const res = await request(app).get("/wallet/balances/EUR").set(user.auth);

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Moneda no soportada: EUR");
  });
});
