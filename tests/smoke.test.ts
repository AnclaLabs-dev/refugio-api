import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { createUser } from "./helpers";

describe("infraestructura de tests", () => {
  it("GET /health responde 200", async () => {
    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("un usuario nuevo tiene 4 saldos en 0", async () => {
    const user = await createUser();
    const res = await request(app).get("/wallet").set(user.auth);

    expect(res.status).toBe(200);
    expect(res.body.wallet.balances).toHaveLength(4);
    expect(res.body.wallet.balances.every((b: { amount: string }) => Number(b.amount) === 0)).toBe(true);
  });
});
