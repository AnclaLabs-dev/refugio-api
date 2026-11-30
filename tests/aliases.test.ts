import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { createUser } from "./helpers";

describe("GET /aliases/:alias", () => {
  it("devuelve solo el nombre y el alias del destinatario", async () => {
    const ana = await createUser("Ana Pérez");
    const kevin = await createUser("Kevin");

    const res = await request(app).get(`/aliases/${ana.alias}`).set(kevin.auth);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ profile: { name: "Ana Pérez", alias: ana.alias } });
  });

  it("no distingue mayúsculas", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");

    const res = await request(app).get(`/aliases/${ana.alias.toUpperCase()}`).set(kevin.auth);

    expect(res.status).toBe(200);
    expect(res.body.profile.alias).toBe(ana.alias);
  });

  it("responde 404 si el alias no existe", async () => {
    const kevin = await createUser("Kevin");
    const res = await request(app).get("/aliases/no.existe").set(kevin.auth);

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("No existe ningún usuario con ese alias");
  });

  it("responde 400 si el alias tiene un formato inválido", async () => {
    const kevin = await createUser("Kevin");
    const res = await request(app).get("/aliases/ab").set(kevin.auth);

    expect(res.status).toBe(400);
    expect(res.body.details[0].field).toBe("alias");
  });

  it("responde 401 sin token", async () => {
    const res = await request(app).get("/aliases/ana.refugio");

    expect(res.status).toBe(401);
  });
});
