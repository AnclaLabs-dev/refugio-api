import { randomUUID } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { pool } from "../src/db/pool";
import { waitForPendingEmails } from "../src/services/email.service";
import { authFor, createUser, deposit, transfer, type Auth, type TestUser } from "./helpers";

type Item = { id: string; type: string; direction: string | null; from: { currency: string; amount: string } | null; to: { currency: string; amount: string } | null };

function history(auth: Auth, query: Record<string, string | number> = {}) {
  return request(app).get("/wallet/transactions").set(auth).query(query);
}

async function ids(auth: Auth, query: Record<string, string | number> = {}) {
  const res = await history(auth, query).expect(200);
  return (res.body.transactions as Item[]).map((item) => item.id);
}

async function seedBuy(user: TestUser) {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO transactions (wallet_id, type, from_currency, from_amount, from_balance_after, to_currency, to_amount, to_balance_after, rate, rate_source, rate_fetched_at, idempotency_key)
     VALUES ($1, 'BUY', 'ARS', 1200, 0, 'USDT', 1, 1, 1200.5000000000, 'coingecko.com + dolarapi.com', '2026-11-26T18:58:10Z', $2)
     RETURNING id`,
    [user.walletId, randomUUID()]
  );
  return result.rows[0].id;
}

async function seedDepositAt(user: TestUser, currency: string, amount: string, createdAt: string) {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO transactions (wallet_id, type, to_currency, to_amount, to_balance_after, idempotency_key, created_at)
     VALUES ($1, 'DEPOSIT', $2, $3, $3, $4, $5)
     RETURNING id`,
    [user.walletId, currency, amount, randomUUID(), createdAt]
  );
  return result.rows[0].id;
}

async function scenario() {
  const ana = await createUser("Ana");
  const kevin = await createUser("Kevin");
  const depositArs = (await deposit(ana.auth, "ARS", "1000")).body.deposit.id as string;
  const depositUsd = (await deposit(ana.auth, "USD", "50")).body.deposit.id as string;
  const sent = (await transfer(ana.auth, kevin.alias, "ARS", "300").expect(201)).body.transfer.id as string;
  await deposit(kevin.auth, "ARS", "500");
  await transfer(kevin.auth, ana.alias, "ARS", "200").expect(201);
  const received = (await history(ana.auth, { limit: 1 })).body.transactions[0].id as string;
  await waitForPendingEmails();
  return { ana, kevin, depositArs, depositUsd, sent, received };
}

describe("GET /wallet/transactions", () => {
  it("devuelve una lista vacía para un usuario nuevo", async () => {
    const user = await createUser();
    const res = await history(user.auth);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ transactions: [], next_cursor: null });
  });

  it("ordena del más reciente al más antiguo y muestra solo lo propio", async () => {
    const { ana, depositArs, depositUsd, sent, received } = await scenario();

    expect(await ids(ana.auth)).toEqual([received, sent, depositUsd, depositArs]);
  });

  it("arma cada tipo de movimiento con sus lados y contraparte", async () => {
    const { ana, kevin } = await scenario();
    const buy = await seedBuy(ana);
    const res = await history(ana.auth);
    const byId = new Map((res.body.transactions as (Item & Record<string, unknown>)[]).map((item) => [item.id, item]));
    const [received, sent, depositUsd] = res.body.transactions.slice(1);

    expect(received).toMatchObject({
      type: "TRANSFER",
      direction: "received",
      from: null,
      to: { currency: "ARS", amount: "200.00", balance_after: "900.00" },
      counterparty: { name: "Kevin", alias: kevin.alias },
    });
    expect(sent).toMatchObject({
      type: "TRANSFER",
      direction: "sent",
      from: { currency: "ARS", amount: "300.00", balance_after: "700.00" },
      to: null,
      counterparty: { name: "Kevin", alias: kevin.alias },
    });
    expect(depositUsd).toMatchObject({ type: "DEPOSIT", direction: null, from: null, to: { currency: "USD", amount: "50.00" }, rate: null, counterparty: null });
    expect(byId.get(buy)).toMatchObject({
      type: "BUY",
      direction: null,
      from: { currency: "ARS", amount: "1200.00" },
      to: { currency: "USDT", amount: "1.000000" },
      rate: "1200.5",
      rate_source: "coingecko.com + dolarapi.com",
      rate_fetched_at: "2026-11-26T18:58:10.000Z",
      email_status: "PENDING",
      counterparty: null,
    });
    for (const item of [received, sent, depositUsd]) {
      expect(item).toMatchObject({ rate_source: null, rate_fetched_at: null, email_status: "SENT" });
    }
  });

  it("filtra por uno o varios tipos", async () => {
    const { ana, depositArs, depositUsd, sent, received } = await scenario();
    const buy = await seedBuy(ana);

    expect(await ids(ana.auth, { type: "deposit" })).toEqual([depositUsd, depositArs]);
    expect(await ids(ana.auth, { type: "TRANSFER,BUY" })).toEqual([buy, received, sent]);
  });

  it("filtra por moneda en cualquiera de los dos lados", async () => {
    const { ana, depositUsd } = await scenario();
    const buy = await seedBuy(ana);

    expect(await ids(ana.auth, { currency: "usd" })).toEqual([depositUsd]);
    expect(await ids(ana.auth, { currency: "USDT" })).toEqual([buy]);
  });

  it("filtra transferencias por dirección", async () => {
    const { ana, sent, received } = await scenario();

    expect(await ids(ana.auth, { direction: "sent" })).toEqual([sent]);
    expect(await ids(ana.auth, { type: "TRANSFER", direction: "received" })).toEqual([received]);
  });

  it("separa ingresos y egresos con flow, sin incluir conversiones", async () => {
    const { ana, depositArs, depositUsd, sent, received } = await scenario();
    await seedBuy(ana);

    expect(await ids(ana.auth, { flow: "in" })).toEqual([received, depositUsd, depositArs]);
    expect(await ids(ana.auth, { flow: "out" })).toEqual([sent]);
  });

  it("filtra por rango de montos en la moneda indicada", async () => {
    const { ana, depositArs, sent, received } = await scenario();

    expect(await ids(ana.auth, { currency: "ARS", min_amount: "250" })).toEqual([sent, depositArs]);
    expect(await ids(ana.auth, { currency: "ARS", max_amount: "300" })).toEqual([received, sent]);
    expect(await ids(ana.auth, { currency: "ARS", min_amount: "200", max_amount: "200" })).toEqual([received]);
  });

  it("filtra por fechas según el horario de Argentina", async () => {
    const user = await createUser();
    const before = await seedDepositAt(user, "ARS", "1", "2026-01-10T02:59:59Z");
    const startOfDay = await seedDepositAt(user, "ARS", "2", "2026-01-10T03:00:00Z");
    const endOfDay = await seedDepositAt(user, "ARS", "3", "2026-01-11T02:59:59Z");
    const after = await seedDepositAt(user, "ARS", "4", "2026-01-11T03:00:00Z");

    expect(await ids(user.auth, { from: "2026-01-10", to: "2026-01-10" })).toEqual([endOfDay, startOfDay]);
    expect(await ids(user.auth, { to: "2026-01-09" })).toEqual([before]);
    expect(await ids(user.auth, { from: "2026-01-11" })).toEqual([after]);
  });

  it("pagina con cursor sin repetir ni saltear movimientos", async () => {
    const { ana } = await scenario();
    const all = await ids(ana.auth);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await history(ana.auth, cursor ? { limit: 3, cursor } : { limit: 3 }).expect(200);
      const body = res.body as { transactions: Item[]; next_cursor: string | null };
      seen.push(...body.transactions.map((item) => item.id));
      cursor = body.next_cursor;
    } while (cursor);

    expect(seen).toEqual(all);
  });

  it("la paginación funciona con movimientos del mismo instante", async () => {
    const user = await createUser();
    const created = [];
    for (let i = 0; i < 5; i++) {
      created.push(await seedDepositAt(user, "ARS", "1", "2026-03-01T12:00:00.123456Z"));
    }

    const first = await history(user.auth, { limit: 2 }).expect(200);
    const second = await history(user.auth, { limit: 2, cursor: first.body.next_cursor }).expect(200);
    const third = await history(user.auth, { limit: 2, cursor: second.body.next_cursor }).expect(200);

    const seen = [...first.body.transactions, ...second.body.transactions, ...third.body.transactions].map((item: Item) => item.id);
    expect(seen).toEqual([...created].sort().reverse());
    expect(third.body.next_cursor).toBeNull();
  });

  it("combina filtros con paginación", async () => {
    const user = await createUser();
    for (let i = 0; i < 4; i++) {
      await deposit(user.auth, "USD", "10");
      await deposit(user.auth, "ARS", "10");
    }

    const first = await history(user.auth, { currency: "USD", limit: 3 }).expect(200);
    const second = await history(user.auth, { currency: "USD", limit: 3, cursor: first.body.next_cursor }).expect(200);

    expect(first.body.transactions).toHaveLength(3);
    expect(second.body.transactions).toHaveLength(1);
    expect(second.body.next_cursor).toBeNull();
    expect([...first.body.transactions, ...second.body.transactions].every((item: Item) => item.to?.currency === "USD")).toBe(true);
  });

  it.each([
    ["tipo inexistente", { type: "REFUND" }],
    ["moneda inexistente", { currency: "EUR" }],
    ["dirección inválida", { direction: "both" }],
    ["flow inválido", { flow: "all" }],
    ["flow y direction juntos", { flow: "in", direction: "sent" }],
    ["direction sin TRANSFER", { type: "DEPOSIT", direction: "sent" }],
    ["fecha inexistente", { from: "2026-02-30" }],
    ["formato de fecha", { from: "10/01/2026" }],
    ["from posterior a to", { from: "2026-02-02", to: "2026-02-01" }],
    ["monto sin moneda", { min_amount: "10" }],
    ["monto negativo", { currency: "ARS", min_amount: "-1" }],
    ["demasiados decimales", { currency: "ARS", min_amount: "1.001" }],
    ["monto exorbitante ARS", { currency: "ARS", max_amount: "100000000.01" }],
    ["monto exorbitante BTC", { currency: "BTC", max_amount: "11" }],
    ["mínimo mayor que máximo", { currency: "ARS", min_amount: "20", max_amount: "10" }],
    ["limit cero", { limit: 0 }],
    ["limit mayor a 100", { limit: 101 }],
    ["limit decimal", { limit: 2.5 }],
    ["cursor inválido", { cursor: "basura" }],
  ])("rechaza una consulta inválida (%s)", async (_case, query) => {
    const user = await createUser();
    const res = await history(user.auth, query);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Datos inválidos");
  });

  it("acepta 8 decimales en BTC", async () => {
    const user = await createUser();

    await history(user.auth, { currency: "BTC", min_amount: "0.00000001" }).expect(200);
  });

  it("responde 404 si el usuario no está sincronizado", async () => {
    const res = await history(authFor(randomUUID(), "x@refugio.test"));

    expect(res.status).toBe(404);
  });

  it("responde 401 sin token", async () => {
    const res = await request(app).get("/wallet/transactions");

    expect(res.status).toBe(401);
  });
});
