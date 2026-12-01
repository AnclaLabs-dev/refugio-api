import { randomUUID } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { pool } from "../src/db/pool";
import { waitForPendingEmails } from "../src/services/email.service";
import { sentEmails, sesSend, verificationRequests } from "./email-mock";
import { createUser, deposit, transfer } from "./helpers";

async function emailStatus(transactionId: string): Promise<string> {
  const result = await pool.query<{ email_status: string }>("SELECT email_status::text FROM transactions WHERE id = $1", [transactionId]);
  return result.rows[0].email_status;
}

describe("correos", () => {
  it("un usuario nuevo pide su verificación en AWS y recibe la bienvenida una sola vez", async () => {
    const user = await createUser("Ana");
    await waitForPendingEmails();

    expect(verificationRequests()).toEqual([user.email]);
    expect(sentEmails()).toHaveLength(1);
    expect(sentEmails()[0]).toMatchObject({ to: user.email, subject: "¡Te damos la bienvenida a Refugio, Ana! 🛡️" });

    await request(app).post("/auth/sync").set(user.auth).send({ name: "Ana" }).expect(200);
    await waitForPendingEmails();

    expect(verificationRequests()).toHaveLength(1);
    expect(sentEmails()).toHaveLength(1);
  });

  it("si falla la verificación igual se intenta la bienvenida", async () => {
    sesSend.mockRejectedValueOnce(new Error("Throttling"));

    const user = await createUser("Ana");
    await waitForPendingEmails();

    expect(verificationRequests()).toEqual([user.email]);
    expect(sentEmails()).toHaveLength(1);
  });

  it("el depósito envía el comprobante y queda SENT", async () => {
    const user = await createUser("Ana");
    await waitForPendingEmails();
    sesSend.mockClear();

    const res = await deposit(user.auth, "ARS", "1500.50");
    await waitForPendingEmails();

    expect(sentEmails()).toHaveLength(1);
    expect(sentEmails()[0].to).toBe(user.email);
    expect(sentEmails()[0].subject).toMatch(/^Comprobante de operación: Depósito acreditado/);
    expect(sentEmails()[0].html).toContain("1500.50 ARS");
    expect(await emailStatus(res.body.deposit.id)).toBe("SENT");
  });

  it("si AWS rechaza el correo queda FAILED y la operación no se afecta", async () => {
    const user = await createUser("Ana");
    await waitForPendingEmails();
    sesSend.mockRejectedValue(Object.assign(new Error("Email address is not verified"), { name: "MessageRejected" }));

    const res = await deposit(user.auth, "USD", "100");
    await waitForPendingEmails();

    expect(res.status).toBe(201);
    expect(await emailStatus(res.body.deposit.id)).toBe("FAILED");
  });

  it("repetir una operación no reenvía el correo", async () => {
    const user = await createUser("Ana");
    const body = { currency: "ARS", amount: "100", idempotency_key: randomUUID() };
    await request(app).post("/wallet/deposit").set(user.auth).send(body).expect(201);
    await waitForPendingEmails();
    sesSend.mockClear();

    await request(app).post("/wallet/deposit").set(user.auth).send(body).expect(200);
    await waitForPendingEmails();

    expect(sesSend).not.toHaveBeenCalled();
  });

  it("la transferencia avisa a quien envía y a quien recibe", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    await deposit(ana.auth, "ARS", "1000");
    await waitForPendingEmails();
    sesSend.mockClear();

    await transfer(ana.auth, kevin.alias, "ARS", "250").expect(201);
    await waitForPendingEmails();

    const emails = sentEmails();
    expect(emails).toHaveLength(2);
    expect(emails[0]).toMatchObject({ to: ana.email });
    expect(emails[0].subject).toMatch(/Transferencia enviada/);
    expect(emails[0].html).toContain(kevin.alias);
    expect(emails[1]).toMatchObject({ to: kevin.email });
    expect(emails[1].subject).toMatch(/Transferencia recibida/);
    expect(emails[1].html).toContain(ana.alias);

    const statuses = await pool.query<{ email_status: string }>("SELECT email_status::text FROM transactions WHERE type = 'TRANSFER'");
    expect(statuses.rows.map((row) => row.email_status)).toEqual(["SENT", "SENT"]);
  });

  it("una transferencia rechazada no envía correos", async () => {
    const ana = await createUser("Ana");
    const kevin = await createUser("Kevin");
    await waitForPendingEmails();
    sesSend.mockClear();

    await transfer(ana.auth, kevin.alias, "ARS", "10").expect(422);
    await waitForPendingEmails();

    expect(sesSend).not.toHaveBeenCalled();
  });
});
