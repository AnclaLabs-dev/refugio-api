import { randomUUID } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { pool } from "../src/db/pool";
import { authFor, createUser } from "./helpers";

async function expireCooldown(uid: string) {
  await pool.query("UPDATE users SET alias_updated_at = now() - interval '25 hours' WHERE firebase_uid = $1", [uid]);
}

describe("GET /me", () => {
  it("devuelve el usuario sincronizado", async () => {
    const user = await createUser("Kevin");
    const res = await request(app).get("/me").set(user.auth);

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ firebase_uid: user.uid, name: "Kevin", alias: user.alias });
  });

  it("responde 404 si el usuario no está sincronizado", async () => {
    const res = await request(app).get("/me").set(authFor(randomUUID(), "x@refugio.test"));

    expect(res.status).toBe(404);
  });

  it("responde 401 sin token", async () => {
    const res = await request(app).get("/me");

    expect(res.status).toBe(401);
  });
});

describe("PATCH /me", () => {
  it("cambia el nombre", async () => {
    const user = await createUser("Kevin");
    const res = await request(app).patch("/me").set(user.auth).send({ name: "  Kevin Prieto  " });

    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe("Kevin Prieto");
    expect(res.body.user.alias).toBe(user.alias);
    expect(res.body.user.alias_updated_at).toBeNull();
  });

  it("cambia el alias guardándolo en minúsculas y registra la fecha", async () => {
    const user = await createUser("Kevin");
    const res = await request(app).patch("/me").set(user.auth).send({ alias: "Kevin.Prieto" });

    expect(res.status).toBe(200);
    expect(res.body.user.alias).toBe("kevin.prieto");
    expect(res.body.user.alias_updated_at).not.toBeNull();
  });

  it("cambia nombre y alias a la vez", async () => {
    const user = await createUser("Kevin");
    const res = await request(app).patch("/me").set(user.auth).send({ name: "K", alias: "kevin.nuevo" });

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ name: "K", alias: "kevin.nuevo" });
  });

  it("no deja cambiar el alias dos veces en 24 horas", async () => {
    const user = await createUser("Kevin");
    await request(app).patch("/me").set(user.auth).send({ alias: "kevin.uno" }).expect(200);

    const res = await request(app).patch("/me").set(user.auth).send({ alias: "kevin.dos" });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe("Solo podés modificar tu alias una vez cada 24 horas");

    const me = await request(app).get("/me").set(user.auth);
    expect(me.body.user.alias).toBe("kevin.uno");
  });

  it("permite cambiarlo de nuevo pasadas las 24 horas", async () => {
    const user = await createUser("Kevin");
    await request(app).patch("/me").set(user.auth).send({ alias: "kevin.uno" }).expect(200);
    await expireCooldown(user.uid);

    const res = await request(app).patch("/me").set(user.auth).send({ alias: "kevin.dos" });

    expect(res.status).toBe(200);
    expect(res.body.user.alias).toBe("kevin.dos");
  });

  it("durante el bloqueo se puede cambiar el nombre y reenviar el mismo alias", async () => {
    const user = await createUser("Kevin");
    const first = await request(app).patch("/me").set(user.auth).send({ alias: "kevin.uno" }).expect(200);

    const res = await request(app).patch("/me").set(user.auth).send({ name: "Kevin P", alias: "KEVIN.UNO" });

    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe("Kevin P");
    expect(res.body.user.alias_updated_at).toBe(first.body.user.alias_updated_at);
  });

  it("responde 409 si el alias ya es de otro usuario", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");

    const res = await request(app).patch("/me").set(kevin.auth).send({ alias: ana.alias.toUpperCase() });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe("Ese alias ya está en uso");
  });

  it.each([
    ["muy corto", "ab"],
    ["muy largo", "a".repeat(31)],
    ["punto al inicio", ".kevin"],
    ["punto al final", "kevin."],
    ["puntos seguidos", "kevin..prieto"],
    ["guion", "kevin-prieto"],
    ["espacio interno", "kevin prieto"],
    ["acento", "kevín"],
  ])("rechaza un alias inválido (%s)", async (_case, alias) => {
    const user = await createUser("Kevin");
    const res = await request(app).patch("/me").set(user.auth).send({ alias });

    expect(res.status).toBe(400);
    expect(res.body.details[0].field).toBe("alias");
  });

  it("acepta los límites de 3 y 30 caracteres", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");

    await request(app).patch("/me").set(ana.auth).send({ alias: "abc" }).expect(200);
    await request(app).patch("/me").set(kevin.auth).send({ alias: "a".repeat(30) }).expect(200);
  });

  it("rechaza un cuerpo vacío", async () => {
    const user = await createUser();
    const res = await request(app).patch("/me").set(user.auth).send({});

    expect(res.status).toBe(400);
    expect(res.body.details[0].message).toBe("Enviá al menos name o alias");
  });

  it("rechaza campos no permitidos", async () => {
    const user = await createUser();
    const res = await request(app).patch("/me").set(user.auth).send({ name: "Kevin", email: "otro@refugio.test" });

    expect(res.status).toBe(400);
    expect(res.body.details[0].message).toBe("Solo se pueden modificar los campos name y alias");
  });

  it("rechaza un nombre vacío", async () => {
    const user = await createUser();
    const res = await request(app).patch("/me").set(user.auth).send({ name: "   " });

    expect(res.status).toBe(400);
  });

  it("responde 404 si el usuario no está sincronizado", async () => {
    const res = await request(app).patch("/me").set(authFor(randomUUID(), "x@refugio.test")).send({ name: "Kevin" });

    expect(res.status).toBe(404);
  });
});
