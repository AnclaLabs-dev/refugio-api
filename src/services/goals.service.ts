import { pool } from "../db/pool";
import { Dec } from "../utils/decimal";
import { getNetWorth } from "./summary.service";

/**
 * Metas de ahorro (tabla savings_goals).
 *
 * - Cada usuario tiene como máximo UNA meta activa (índice único en la base).
 *   Las anteriores quedan como historial con is_active = false.
 * - El progreso se calcula sobre el patrimonio total del usuario en USD
 *   (pesos, dólares y cripto valuados a precio de mercado), igual que GET /wallet/summary.
 * - Dar de baja una meta no la borra: queda en el historial.
 */

export interface GoalProgress {
  current_usd: string;
  remaining_usd: string;
  percent: string;
  achieved: boolean;
  valued_at: Date;
  stale: boolean;
}

export interface Goal {
  id: string;
  name: string;
  target_usd: string;
  is_active: boolean;
  created_at: Date;
}

export class GoalError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const GOAL_COLUMNS = "id, name, target_usd::text AS target_usd, is_active, created_at";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HISTORY_LIMIT = 20;

const money = (value: Dec) => value.toDecimalPlaces(2, Dec.ROUND_HALF_UP).toFixed(2);

async function userIdOf(firebaseUid: string): Promise<string> {
  const result = await pool.query<{ id: string }>("SELECT id FROM users WHERE firebase_uid = $1", [firebaseUid]);
  const id = result.rows[0]?.id;
  if (!id) {
    throw new GoalError(404, "Usuario no sincronizado, llama primero a POST /auth/sync");
  }
  return id;
}

/** Progreso de una meta. null si no hay cotizaciones para valuar el patrimonio. */
async function progressFor(firebaseUid: string, targetUsd: string): Promise<GoalProgress | null> {
  const netWorth = await getNetWorth(firebaseUid);
  if (!netWorth) return null;

  const target = new Dec(targetUsd);
  const current = netWorth.totalUsd;
  const remaining = Dec.max(0, target.minus(current));

  return {
    current_usd: money(current),
    remaining_usd: money(remaining),
    // Puede superar 100 si el patrimonio supera la meta
    percent: money(current.div(target).times(100)),
    achieved: current.gte(target),
    valued_at: netWorth.valuedAt,
    stale: netWorth.stale,
  };
}

async function withProgress(firebaseUid: string, goal: Goal) {
  return { ...goal, progress: await progressFor(firebaseUid, goal.target_usd) };
}

/** Busca una meta del usuario. Responde 404 si no existe o es de otro usuario. */
async function findOwnGoal(userId: string, goalId: string): Promise<Goal> {
  if (!UUID_PATTERN.test(goalId)) {
    throw new GoalError(404, "Meta no encontrada");
  }
  const result = await pool.query<Goal>(`SELECT ${GOAL_COLUMNS} FROM savings_goals WHERE id = $1 AND user_id = $2`, [
    goalId,
    userId,
  ]);
  const goal = result.rows[0];
  if (!goal) {
    throw new GoalError(404, "Meta no encontrada");
  }
  return goal;
}

// ---------- API pública del servicio ----------

export async function listGoals(firebaseUid: string) {
  const userId = await userIdOf(firebaseUid);

  const [active, history] = await Promise.all([
    pool.query<Goal>(`SELECT ${GOAL_COLUMNS} FROM savings_goals WHERE user_id = $1 AND is_active`, [userId]),
    pool.query<Goal>(
      `SELECT ${GOAL_COLUMNS} FROM savings_goals WHERE user_id = $1 AND NOT is_active ORDER BY created_at DESC LIMIT $2`,
      [userId, HISTORY_LIMIT]
    ),
  ]);

  return {
    active: active.rows[0] ? await withProgress(firebaseUid, active.rows[0]) : null,
    history: history.rows,
  };
}

export async function createGoal(firebaseUid: string, name: string, targetUsd: string) {
  const userId = await userIdOf(firebaseUid);

  try {
    const result = await pool.query<Goal>(
      `INSERT INTO savings_goals (user_id, name, target_usd) VALUES ($1, $2, $3::numeric) RETURNING ${GOAL_COLUMNS}`,
      [userId, name, targetUsd]
    );
    return withProgress(firebaseUid, result.rows[0]);
  } catch (err) {
    // Índice único: una sola meta activa por usuario
    if ((err as { code?: string }).code === "23505") {
      throw new GoalError(409, "Ya tenés una meta activa. Editala o dala de baja antes de crear otra");
    }
    throw err;
  }
}

export async function updateGoal(firebaseUid: string, goalId: string, changes: { name?: string; target_usd?: string }) {
  const userId = await userIdOf(firebaseUid);
  const goal = await findOwnGoal(userId, goalId);
  if (!goal.is_active) {
    throw new GoalError(409, "La meta ya fue dada de baja y no se puede editar");
  }

  const result = await pool.query<Goal>(
    `UPDATE savings_goals
     SET name = COALESCE($1, name), target_usd = COALESCE($2::numeric, target_usd)
     WHERE id = $3 AND user_id = $4
     RETURNING ${GOAL_COLUMNS}`,
    [changes.name ?? null, changes.target_usd ?? null, goalId, userId]
  );
  return withProgress(firebaseUid, result.rows[0]);
}

/** Da de baja la meta (queda en el historial). Si ya estaba dada de baja, la devuelve sin cambios. */
export async function deactivateGoal(firebaseUid: string, goalId: string): Promise<Goal> {
  const userId = await userIdOf(firebaseUid);
  await findOwnGoal(userId, goalId);

  const result = await pool.query<Goal>(
    `UPDATE savings_goals SET is_active = false WHERE id = $1 AND user_id = $2 RETURNING ${GOAL_COLUMNS}`,
    [goalId, userId]
  );
  return result.rows[0];
}
