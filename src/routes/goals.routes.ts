import { Router, type Response } from "express";
import { z } from "zod";
import { requireAuth } from "../middlewares/auth";
import { validateBody } from "../middlewares/validate";
import { createGoal, deactivateGoal, GoalError, listGoals, updateGoal } from "../services/goals.service";

export const goalsRouter = Router();

goalsRouter.use(requireAuth);

const MAX_TARGET_USD = 100_000_000;

const nameField = z
  .string({ error: "El nombre es obligatorio" })
  .trim()
  .min(1, "El nombre no puede estar vacío")
  .max(100, "El nombre no puede superar los 100 caracteres");

const targetField = z
  .union([z.string(), z.number()], { error: "target_usd es obligatorio" })
  .transform(String)
  .pipe(
    z
      .string()
      .trim()
      .regex(/^\d+(\.\d{1,2})?$/, "target_usd debe ser un número positivo con hasta 2 decimales")
      .refine((v) => Number(v) > 0, "target_usd debe ser mayor a 0")
      .refine((v) => Number(v) <= MAX_TARGET_USD, `target_usd no puede superar ${MAX_TARGET_USD}`)
  );

const unknownKeys = (allowed: string) => ({
  error: (issue: { code: string }) =>
    issue.code === "unrecognized_keys" ? `Solo se permiten los campos ${allowed}` : "El cuerpo debe ser un objeto JSON",
});

const createSchema = z.strictObject({ name: nameField, target_usd: targetField }, unknownKeys("name y target_usd"));

const updateSchema = z
  .strictObject({ name: nameField.optional(), target_usd: targetField.optional() }, unknownKeys("name y target_usd"))
  .refine((b) => b.name !== undefined || b.target_usd !== undefined, {
    message: "Enviá al menos name o target_usd",
    path: [],
  });

function handleError(err: unknown, res: Response) {
  if (err instanceof GoalError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  throw err;
}

goalsRouter.get("/", async (req, res) => {
  try {
    res.json(await listGoals(req.user!.uid));
  } catch (err) {
    handleError(err, res);
  }
});

goalsRouter.post("/", validateBody(createSchema), async (req, res) => {
  const { name, target_usd } = req.body as z.infer<typeof createSchema>;
  try {
    res.status(201).json({ goal: await createGoal(req.user!.uid, name, target_usd) });
  } catch (err) {
    handleError(err, res);
  }
});

goalsRouter.patch("/:id", validateBody(updateSchema), async (req, res) => {
  const changes = req.body as z.infer<typeof updateSchema>;
  try {
    res.json({ goal: await updateGoal(req.user!.uid, String(req.params.id), changes) });
  } catch (err) {
    handleError(err, res);
  }
});

goalsRouter.delete("/:id", async (req, res) => {
  try {
    res.json({ goal: await deactivateGoal(req.user!.uid, String(req.params.id)) });
  } catch (err) {
    handleError(err, res);
  }
});
