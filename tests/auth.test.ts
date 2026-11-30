import { randomUUID } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { pool } from "../src/db/pool";
import { authFor, createUser } from "./helpers";

describe("POST /auth/sync", () => {
  it("rechaza sin token", async () => {
    const res = await request(app).post("/auth/sync").send({});

    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Falta el token de autenticación");
  });

  it("rechaza un token inválido", async () => {
    const res = await request(app).post("/auth/sync").set({ Authorization: "Bearer basura" }).send({});

    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Token inválido o expirado");
  });

  it("rechaza una cuenta sin email", async () => {
    const res = await request(app).post("/auth/sync").set(authFor(randomUUID())).send({});

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("La cuenta no tiene un email asociado");
  });

  it("crea el usuario con billetera, 4 saldos y alias generado desde el nombre", async () => {
    const uid = randomUUID();
    const res = await request(app).post("/auth/sync").set(authFor(uid, `${uid}@refugio.test`)).send({ name: "Ána Pérez" });

    expect(res.status).toBe(201);
    expect(res.body.created).toBe(true);
    expect(res.body.user).toMatchObject({ firebase_uid: uid, name: "Ána Pérez", alias: "ana.perez.refugio", alias_updated_at: null });

    const balances = await pool.query(
      "SELECT b.currency_code FROM balances b JOIN wallets w ON w.id = b.wallet_id JOIN users u ON u.id = w.user_id WHERE u.firebase_uid = $1 ORDER BY 1",
      [uid]
    );
    expect(balances.rows.map((row) => row.currency_code)).toEqual(["ARS", "BTC", "USD", "USDT"]);
  });

  it("usa el prefijo del email cuando no hay nombre", async () => {
    const uid = randomUUID();
    const res = await request(app).post("/auth/sync").set(authFor(uid, "kevin_prieto@refugio.test")).send({});

    expect(res.status).toBe(201);
    expect(res.body.user.alias).toBe("kevin.prieto.refugio");
  });

  it("genera un alias distinto si el base ya está ocupado", async () => {
    const first = await createUser("Ana Pérez");
    const second = await createUser("Ana Pérez");

    expect(first.alias).toBe("ana.perez.refugio");
    expect(second.alias).toMatch(/^ana\.perez\.\d{4}$/);
  });

  it("la segunda sincronización devuelve 200 sin duplicar nada", async () => {
    const user = await createUser("Kevin");
    const res = await request(app).post("/auth/sync").set(user.auth).send({ name: "Otro Nombre" });

    expect(res.status).toBe(200);
    expect(res.body.created).toBe(false);
    expect(res.body.user.name).toBe("Kevin");
    expect(res.body.user.alias).toBe(user.alias);

    const count = await pool.query("SELECT count(*)::int AS n FROM wallets WHERE user_id = $1", [res.body.user.id]);
    expect(count.rows[0].n).toBe(1);
  });

  it("completa el nombre si el usuario se creó sin nombre", async () => {
    const uid = randomUUID();
    const auth = authFor(uid, `${uid}@refugio.test`);
    await request(app).post("/auth/sync").set(auth).send({}).expect(201);

    const res = await request(app).post("/auth/sync").set(auth).send({ name: "Kevin" });

    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe("Kevin");
  });

  it("sincronizaciones simultáneas del mismo usuario crean una sola cuenta", async () => {
    const uid = randomUUID();
    const auth = authFor(uid, `${uid}@refugio.test`);

    const results = await Promise.all(Array.from({ length: 5 }, () => request(app).post("/auth/sync").set(auth).send({ name: "Kevin" })));

    expect(results.filter((res) => res.status === 201)).toHaveLength(1);
    expect(results.every((res) => res.status === 201 || res.status === 200)).toBe(true);

    const count = await pool.query("SELECT count(*)::int AS n FROM users WHERE firebase_uid = $1", [uid]);
    expect(count.rows[0].n).toBe(1);
  });
});
