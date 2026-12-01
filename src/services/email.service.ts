import { SendEmailCommand, SESClient, VerifyEmailIdentityCommand } from "@aws-sdk/client-ses";
import { env } from "../config/env";
import { pool } from "../db/pool";
import { renderTransactionEmail } from "../email/transaction";
import type { RenderedEmail, TransactionEmailData, TransactionEmailType } from "../email/types";
import { renderWelcomeEmail } from "../email/welcome";
import { ARGENTINA_TIMEZONE } from "./deposit.service";

export type EmailResult = "SENT" | "FAILED" | "SIMULATED";

const sesClient =
  env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY
    ? new SESClient({
        region: env.AWS_REGION,
        credentials: { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY },
      })
    : null;

const pendingTasks = new Set<Promise<void>>();

function runInBackground(task: () => Promise<unknown>) {
  const running: Promise<void> = task()
    .then(() => undefined)
    .catch((err) => console.error("[email] Error inesperado:", err))
    .finally(() => pendingTasks.delete(running));
  pendingTasks.add(running);
}

export async function waitForPendingEmails() {
  await Promise.all([...pendingTasks]);
}

export async function sendEmail(to: string, email: RenderedEmail): Promise<EmailResult> {
  if (!sesClient) {
    console.log(`[email] Simulado, faltan las credenciales de AWS: "${email.subject}"`);
    return "SIMULATED";
  }

  try {
    await sesClient.send(
      new SendEmailCommand({
        Source: `Refugio <${env.AWS_SES_FROM_EMAIL}>`,
        Destination: { ToAddresses: [to] },
        Message: {
          Subject: { Charset: "UTF-8", Data: email.subject },
          Body: {
            Html: { Charset: "UTF-8", Data: email.html },
            Text: { Charset: "UTF-8", Data: email.text },
          },
        },
      })
    );
    return "SENT";
  } catch (err) {
    console.error(`[email] Falló el envío de "${email.subject}":`, (err as Error).message);
    return "FAILED";
  }
}

export async function requestIdentityVerification(email: string): Promise<boolean> {
  if (!sesClient) {
    console.log("[email] Verificación de identidad simulada, faltan las credenciales de AWS");
    return false;
  }

  try {
    await sesClient.send(new VerifyEmailIdentityCommand({ EmailAddress: email }));
    return true;
  } catch (err) {
    console.error("[email] No se pudo pedir la verificación de identidad:", (err as Error).message);
    return false;
  }
}

interface TransactionEmailRow {
  id: string;
  type: string;
  from_currency: string | null;
  from_amount: string | null;
  from_balance_after: string | null;
  to_currency: string | null;
  to_amount: string | null;
  to_balance_after: string | null;
  rate: string | null;
  spread: string;
  idempotency_key: string;
  date: string;
  email: string;
  name: string | null;
  counterparty_name: string | null;
  counterparty_alias: string | null;
}

function emailType(row: TransactionEmailRow): TransactionEmailType {
  if (row.type === "TRANSFER") {
    return row.from_currency ? "TRANSFER_SENT" : "TRANSFER_RECEIVED";
  }
  return row.type as TransactionEmailType;
}

async function sendTransactionEmail(transactionId: string) {
  const result = await pool.query<TransactionEmailRow>(
    `SELECT t.id, t.type::text AS type,
            t.from_currency, TRUNC(t.from_amount, fc.decimals)::text AS from_amount,
            TRUNC(t.from_balance_after, fc.decimals)::text AS from_balance_after,
            t.to_currency, TRUNC(t.to_amount, tc.decimals)::text AS to_amount,
            TRUNC(t.to_balance_after, tc.decimals)::text AS to_balance_after,
            trim_scale(t.rate)::text AS rate, t.spread::text AS spread, t.idempotency_key,
            to_char(t.created_at AT TIME ZONE $2, 'DD/MM/YYYY HH24:MI') AS date,
            u.email, u.name, cu.name AS counterparty_name, cu.alias AS counterparty_alias
     FROM transactions t
     JOIN wallets w ON w.id = t.wallet_id
     JOIN users u ON u.id = w.user_id
     LEFT JOIN currencies fc ON fc.code = t.from_currency
     LEFT JOIN currencies tc ON tc.code = t.to_currency
     LEFT JOIN wallets cw ON cw.id = t.counterparty_wallet_id
     LEFT JOIN users cu ON cu.id = cw.user_id
     WHERE t.id = $1`,
    [transactionId, ARGENTINA_TIMEZONE]
  );

  const row = result.rows[0];
  if (!row) {
    return;
  }

  const type = emailType(row);
  const isConversion = type === "BUY" || type === "SELL" || type === "EXCHANGE";
  const data: TransactionEmailData = {
    userName: row.name ?? undefined,
    transactionId: row.id,
    type,
    fromCurrency: row.from_currency ?? undefined,
    fromAmount: row.from_amount ?? undefined,
    toCurrency: row.to_currency ?? undefined,
    toAmount: row.to_amount ?? undefined,
    rate: isConversion ? row.rate ?? undefined : undefined,
    spread: isConversion ? row.spread : undefined,
    balanceAfter: (type === "TRANSFER_SENT" ? row.from_balance_after : row.to_balance_after) ?? undefined,
    counterparty: row.counterparty_alias ? `${row.counterparty_name ?? row.counterparty_alias} (${row.counterparty_alias})` : undefined,
    date: row.date,
    idempotencyKey: type === "TRANSFER_RECEIVED" ? undefined : row.idempotency_key,
  };

  const status = await sendEmail(row.email, renderTransactionEmail(data));

  if (status !== "SIMULATED") {
    await pool.query("UPDATE transactions SET email_status = $2 WHERE id = $1", [row.id, status]);
  }
}

export function notifyNewUser(user: { email: string; name: string | null }) {
  runInBackground(async () => {
    await requestIdentityVerification(user.email);
    await sendEmail(user.email, renderWelcomeEmail({ userName: user.name ?? undefined, userEmail: user.email }));
  });
}

export function notifyTransaction(transactionId: string) {
  runInBackground(() => sendTransactionEmail(transactionId));
}

export function notifyTransfer(sentTransactionId: string) {
  runInBackground(async () => {
    const rows = await pool.query<{ id: string }>(
      `SELECT id FROM transactions
       WHERE transfer_id = (SELECT transfer_id FROM transactions WHERE id = $1)
       ORDER BY from_currency NULLS LAST`,
      [sentTransactionId]
    );
    for (const row of rows.rows) {
      await sendTransactionEmail(row.id);
    }
  });
}
