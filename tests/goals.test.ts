import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { pool } from "../src/db/pool";
import { createUser, deposit, type Auth } from "./helpers";

// Cotizaciones fijas para que el progreso no dependa de APIs externas.
// USD/ARS: compra 1405, venta 1455 → mercado 1430. BTC 90000 USD. USDT 1 USD.
async function seedFreshRates() {
  await pool.query(
    `INSERT INTO exchange_rates (base_currency, quote_currency, rate_type, buy, sell, source, fetched_at) VALUES
       ('USD', 'ARS', 'oficial', 1405, 1455, 'test', now()),
       ('BTC', 'USD', 'spot', 90000, 90000, 'test', now()),
       ('USDT', 'USD', 'spot', 1, 1, 'test', now())
     ON CONFLICT (base_currency, quote_currency, rate_type)
     DO UPDATE SET buy = EXCLUDED.buy, sell = EXCLUDED.sell, source = EXCLUDED.source, fetched_at = now()`
  );
}

function createGoal(auth: Auth, body: Record<string, unknown>) {
  return request(app).post("/goals").set(auth).send(body);
}

describe("Metas de ahorro (/goals)", () => {
  beforeEach(async () => {
    await seedFreshRates();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("GET /goals", () => {
    it("sin metas devuelve active null e historial vacío", async () => {
      const user = await createUser();
      const res = await request(app).get("/goals").set(user.auth);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ active: null, history: [] });
    });

    it("requiere token", async () => {
      await request(app).get("/goals").expect(401);
    });
  });

  describe("POST /goals", () => {
    it("crea la meta activa con su progreso", async () => {
      const user = await createUser();
      const res = await createGoal(user.auth, { name: "Viaje a Europa", target_usd: "4000" });

      expect(res.status).toBe(201);
      expect(res.body.goal).toMatchObject({ name: "Viaje a Europa", target_usd: "4000.00", is_active: true });
      expect(res.body.goal.progress).toMatchObject({
        current_usd: "0.00",
        remaining_usd: "4000.00",
        percent: "0.00",
        achieved: false,
        stale: false,
      });
    });

    it("calcula el progreso sobre el patrimonio en USD", async () => {
      const user = await createUser();
      await deposit(user.auth, "USD", "1000");

      const res = await createGoal(user.auth, { name: "Fondo de emergencia", target_usd: 4000 });

      expect(res.body.goal.progress).toMatchObject({ current_usd: "1000.00", remaining_usd: "3000.00", percent: "25.00" });
    });

    it("incluye los pesos valuados a precio de mercado", async () => {
      const user = await createUser();
      await deposit(user.auth, "USD", "900");
      await deposit(user.auth, "ARS", "143000"); // 143000 / 1430 = USD 100

      const res = await createGoal(user.auth, { name: "Auto", target_usd: "2000" });

      expect(res.body.goal.progress).toMatchObject({ current_usd: "1000.00", percent: "50.00" });
    });

    it("marca la meta como alcanzada cuando el patrimonio la supera", async () => {
      const user = await createUser();
      // La recarga admite hasta USD 1000 por operación
      for (let i = 0; i < 5; i++) await deposit(user.auth, "USD", "1000");

      const res = await createGoal(user.auth, { name: "Meta chica", target_usd: "4000" });

      expect(res.body.goal.progress).toMatchObject({ achieved: true, remaining_usd: "0.00", percent: "125.00" });
    });

    it("no permite una segunda meta activa", async () => {
      const user = await createUser();
      await createGoal(user.auth, { name: "Primera", target_usd: "100" }).expect(201);

      const res = await createGoal(user.auth, { name: "Segunda", target_usd: "200" });

      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/meta activa/);
    });

    it("con pedidos simultáneos crea una sola meta activa", async () => {
      const user = await createUser();

      const results = await Promise.all(
        Array.from({ length: 5 }, (_, i) => createGoal(user.auth, { name: `Meta ${i}`, target_usd: "100" }))
      );

      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    });

    it.each([
      [{ target_usd: "100" }, "name"],
      [{ name: "   ", target_usd: "100" }, "name"],
      [{ name: "x".repeat(101), target_usd: "100" }, "name"],
      [{ name: "Meta" }, "target_usd"],
      [{ name: "Meta", target_usd: "0" }, "target_usd"],
      [{ name: "Meta", target_usd: "-50" }, "target_usd"],
      [{ name: "Meta", target_usd: "10.123" }, "target_usd"],
      [{ name: "Meta", target_usd: "mil" }, "target_usd"],
      [{ name: "Meta", target_usd: "100000001" }, "target_usd"],
    ])("rechaza datos inválidos: %j", async (body, field) => {
      const user = await createUser();
      const res = await createGoal(user.auth, body);

      expect(res.status).toBe(400);
      expect(res.body.details.map((d: { field: string }) => d.field)).toContain(field);
    });

    it("rechaza campos no permitidos", async () => {
      const user = await createUser();
      const res = await createGoal(user.auth, { name: "Meta", target_usd: "100", is_active: false });

      expect(res.status).toBe(400);
    });
  });

  describe("PATCH /goals/:id", () => {
    it("edita el nombre y el monto y recalcula el progreso", async () => {
      const user = await createUser();
      await deposit(user.auth, "USD", "500");
      const created = await createGoal(user.auth, { name: "Viejo", target_usd: "1000" }).expect(201);

      const res = await request(app)
        .patch(`/goals/${created.body.goal.id}`)
        .set(user.auth)
        .send({ name: "Nuevo", target_usd: "2000.50" });

      expect(res.status).toBe(200);
      expect(res.body.goal).toMatchObject({ name: "Nuevo", target_usd: "2000.50" });
      expect(res.body.goal.progress.percent).toBe("24.99");
    });

    it("permite editar un solo campo", async () => {
      const user = await createUser();
      const created = await createGoal(user.auth, { name: "Meta", target_usd: "1000" }).expect(201);

      const res = await request(app).patch(`/goals/${created.body.goal.id}`).set(user.auth).send({ target_usd: "3000" });

      expect(res.body.goal).toMatchObject({ name: "Meta", target_usd: "3000.00" });
    });

    it("exige al menos un campo", async () => {
      const user = await createUser();
      const created = await createGoal(user.auth, { name: "Meta", target_usd: "1000" }).expect(201);

      await request(app).patch(`/goals/${created.body.goal.id}`).set(user.auth).send({}).expect(400);
    });

    it("no permite editar una meta dada de baja", async () => {
      const user = await createUser();
      const created = await createGoal(user.auth, { name: "Meta", target_usd: "1000" }).expect(201);
      await request(app).delete(`/goals/${created.body.goal.id}`).set(user.auth).expect(200);

      const res = await request(app).patch(`/goals/${created.body.goal.id}`).set(user.auth).send({ name: "Otra" });

      expect(res.status).toBe(409);
    });
  });

  describe("DELETE /goals/:id", () => {
    it("da de baja la meta, la pasa al historial y permite crear otra", async () => {
      const user = await createUser();
      const first = await createGoal(user.auth, { name: "Primera", target_usd: "100" }).expect(201);

      const res = await request(app).delete(`/goals/${first.body.goal.id}`).set(user.auth);
      expect(res.status).toBe(200);
      expect(res.body.goal.is_active).toBe(false);

      await createGoal(user.auth, { name: "Segunda", target_usd: "200" }).expect(201);

      const list = await request(app).get("/goals").set(user.auth).expect(200);
      expect(list.body.active.name).toBe("Segunda");
      expect(list.body.history).toHaveLength(1);
      expect(list.body.history[0]).toMatchObject({ name: "Primera", is_active: false });
    });

    it("dar de baja dos veces no falla", async () => {
      const user = await createUser();
      const created = await createGoal(user.auth, { name: "Meta", target_usd: "100" }).expect(201);

      await request(app).delete(`/goals/${created.body.goal.id}`).set(user.auth).expect(200);
      const again = await request(app).delete(`/goals/${created.body.goal.id}`).set(user.auth);

      expect(again.status).toBe(200);
      expect(again.body.goal.is_active).toBe(false);
    });
  });

  describe("Privacidad y errores", () => {
    it("un usuario no puede ver, editar ni dar de baja la meta de otro", async () => {
      const owner = await createUser("Dueño");
      const other = await createUser("Otro");
      const created = await createGoal(owner.auth, { name: "Mía", target_usd: "100" }).expect(201);
      const id = created.body.goal.id;

      await request(app).patch(`/goals/${id}`).set(other.auth).send({ name: "Hackeada" }).expect(404);
      await request(app).delete(`/goals/${id}`).set(other.auth).expect(404);

      const otherList = await request(app).get("/goals").set(other.auth).expect(200);
      expect(otherList.body.active).toBeNull();

      const ownerList = await request(app).get("/goals").set(owner.auth).expect(200);
      expect(ownerList.body.active).toMatchObject({ name: "Mía", is_active: true });
    });

    it("un id inválido responde 404", async () => {
      const user = await createUser();
      await request(app).patch("/goals/no-es-un-uuid").set(user.auth).send({ name: "X" }).expect(404);
      await request(app).delete("/goals/no-es-un-uuid").set(user.auth).expect(404);
    });

    it("sin cotizaciones devuelve la meta con progress null", async () => {
      const user = await createUser();
      await createGoal(user.auth, { name: "Meta", target_usd: "100" }).expect(201);

      await pool.query("DELETE FROM exchange_rates");
      vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("sin conexión"));

      const res = await request(app).get("/goals").set(user.auth);

      expect(res.status).toBe(200);
      expect(res.body.active).toMatchObject({ name: "Meta", progress: null });
    });
  });
});
