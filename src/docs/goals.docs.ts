/**
 * Documentación OpenAPI de las metas de ahorro (/goals).
 * Se integra en openapi.ts. Mantener en sintonía con src/routes/goals.routes.ts y src/services/goals.service.ts.
 */

const exampleProgress = {
  current_usd: "1000.00",
  remaining_usd: "3000.00",
  percent: "25.00",
  achieved: false,
  valued_at: "2026-11-30T04:50:12.000Z",
  stale: false,
};

const exampleGoal = {
  id: "5c2a1e7f-8b3d-4f6a-9c1e-2d4b6a8f0e13",
  name: "Viaje a Europa",
  target_usd: "4000.00",
  is_active: true,
  created_at: "2026-11-30T04:50:12.000Z",
};

const goalIdParam = {
  name: "id",
  in: "path",
  required: true,
  description: "ID de la meta",
  schema: { type: "string", format: "uuid" },
};

const goalResponse = (description: string, example: unknown) => ({
  description,
  content: {
    "application/json": {
      schema: { type: "object", required: ["goal"], properties: { goal: { $ref: "#/components/schemas/GoalWithProgress" } } },
      example: { goal: example },
    },
  },
});

const notFound = {
  description: "La meta no existe o pertenece a otro usuario",
  content: { "application/json": { schema: { $ref: "#/components/schemas/Error" }, example: { error: "Meta no encontrada" } } },
};

const nameField = { type: "string", minLength: 1, maxLength: 100, example: "Viaje a Europa" };
const targetField = {
  type: "string",
  description: "Objetivo en USD, mayor a 0, con hasta 2 decimales (máximo 100.000.000). También acepta número",
  example: "4000",
};

export const goalsTag = {
  name: "Metas de ahorro",
  description: "Una meta activa por usuario, con progreso calculado sobre el patrimonio total en USD",
};

export const goalsSchemas = {
  Goal: {
    type: "object",
    required: ["id", "name", "target_usd", "is_active", "created_at"],
    properties: {
      id: { type: "string", format: "uuid" },
      name: { type: "string", example: "Viaje a Europa" },
      target_usd: { type: "string", description: "Objetivo en USD", example: "4000.00" },
      is_active: { type: "boolean", description: "`false` si fue dada de baja (queda en el historial)" },
      created_at: { type: "string", format: "date-time" },
    },
  },
  GoalProgress: {
    type: "object",
    nullable: true,
    description: "Progreso calculado con el patrimonio actual. `null` si no hay cotizaciones disponibles para valuarlo",
    required: ["current_usd", "remaining_usd", "percent", "achieved", "valued_at", "stale"],
    properties: {
      current_usd: { type: "string", description: "Patrimonio total en USD (pesos, dólares y cripto a precio de mercado)", example: "1000.00" },
      remaining_usd: { type: "string", description: "Cuánto falta para la meta (0 si ya se alcanzó)", example: "3000.00" },
      percent: { type: "string", description: "Porcentaje alcanzado. Puede superar 100", example: "25.00" },
      achieved: { type: "boolean" },
      valued_at: { type: "string", format: "date-time", description: "Hora de la cotización más antigua usada" },
      stale: { type: "boolean", description: "`true` si alguna cotización está desactualizada" },
    },
  },
  GoalWithProgress: {
    allOf: [
      { $ref: "#/components/schemas/Goal" },
      { type: "object", required: ["progress"], properties: { progress: { $ref: "#/components/schemas/GoalProgress" } } },
    ],
  },
};

export const goalsPaths = {
  "/goals": {
    get: {
      tags: ["Metas de ahorro"],
      operationId: "listGoals",
      summary: "Meta activa con su progreso e historial de metas anteriores",
      description: [
        "- `active`: la meta activa con su progreso, o `null` si no hay ninguna.",
        "- `history`: las últimas 20 metas dadas de baja, de la más nueva a la más vieja (sin progreso).",
        "",
        "**Cómo se calcula el progreso:** sobre el patrimonio total del usuario en USD (pesos, dólares y cripto valuados a precio de mercado), el mismo valor que `total_usd` de `GET /wallet/summary`.",
      ].join("\n"),
      security: [{ bearerAuth: [] }],
      responses: {
        "200": {
          description: "Metas del usuario",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["active", "history"],
                properties: {
                  active: { allOf: [{ $ref: "#/components/schemas/GoalWithProgress" }], nullable: true },
                  history: { type: "array", items: { $ref: "#/components/schemas/Goal" } },
                },
              },
              examples: {
                conMeta: {
                  summary: "Con meta activa e historial",
                  value: {
                    active: { ...exampleGoal, progress: exampleProgress },
                    history: [
                      { id: "0a9b8c7d-6e5f-4a3b-2c1d-0e9f8a7b6c5d", name: "Fondo de emergencia", target_usd: "1000.00", is_active: false, created_at: "2026-11-20T15:00:00.000Z" },
                    ],
                  },
                },
                sinMetas: { summary: "Sin metas", value: { active: null, history: [] } },
              },
            },
          },
        },
        "401": { $ref: "#/components/responses/Unauthorized" },
        "404": { $ref: "#/components/responses/NotSynced" },
        "500": { $ref: "#/components/responses/InternalError" },
      },
    },
    post: {
      tags: ["Metas de ahorro"],
      operationId: "createGoal",
      summary: "Crear la meta activa",
      description: "Cada usuario puede tener **una sola meta activa**. Para crear otra, primero hay que dar de baja la actual (`DELETE /goals/{id}`).",
      security: [{ bearerAuth: [] }],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["name", "target_usd"],
              additionalProperties: false,
              properties: { name: nameField, target_usd: targetField },
            },
            examples: {
              viaje: { summary: "Meta de viaje", value: { name: "Viaje a Europa", target_usd: "4000" } },
              invalida: { summary: "Monto inválido (devuelve 400)", value: { name: "Meta", target_usd: "0" } },
            },
          },
        },
      },
      responses: {
        "201": goalResponse("Meta creada", { ...exampleGoal, progress: exampleProgress }),
        "400": {
          description: "Datos inválidos",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ValidationError" },
              example: { error: "Datos inválidos", details: [{ field: "target_usd", message: "target_usd debe ser mayor a 0" }] },
            },
          },
        },
        "401": { $ref: "#/components/responses/Unauthorized" },
        "404": { $ref: "#/components/responses/NotSynced" },
        "409": {
          description: "Ya hay una meta activa",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Error" },
              example: { error: "Ya tenés una meta activa. Editala o dala de baja antes de crear otra" },
            },
          },
        },
        "500": { $ref: "#/components/responses/InternalError" },
      },
    },
  },
  "/goals/{id}": {
    patch: {
      tags: ["Metas de ahorro"],
      operationId: "updateGoal",
      summary: "Editar el nombre o el monto de la meta activa",
      description: "Hay que enviar al menos uno de los dos campos. Una meta dada de baja no se puede editar.",
      security: [{ bearerAuth: [] }],
      parameters: [goalIdParam],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: { type: "object", additionalProperties: false, properties: { name: nameField, target_usd: targetField } },
            examples: {
              monto: { summary: "Cambiar el monto", value: { target_usd: "5000" } },
              ambos: { summary: "Cambiar nombre y monto", value: { name: "Viaje largo", target_usd: "6000.50" } },
            },
          },
        },
      },
      responses: {
        "200": goalResponse("Meta actualizada", { ...exampleGoal, target_usd: "5000.00", progress: { ...exampleProgress, remaining_usd: "4000.00", percent: "20.00" } }),
        "400": {
          description: "Datos inválidos",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ValidationError" },
              example: { error: "Datos inválidos", details: [{ field: "", message: "Enviá al menos name o target_usd" }] },
            },
          },
        },
        "401": { $ref: "#/components/responses/Unauthorized" },
        "404": notFound,
        "409": {
          description: "La meta ya fue dada de baja",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Error" },
              example: { error: "La meta ya fue dada de baja y no se puede editar" },
            },
          },
        },
        "500": { $ref: "#/components/responses/InternalError" },
      },
    },
    delete: {
      tags: ["Metas de ahorro"],
      operationId: "deactivateGoal",
      summary: "Dar de baja la meta",
      description: "No borra el registro: la meta pasa al historial (`is_active: false`) y se puede crear una nueva. Si ya estaba dada de baja, la devuelve sin cambios.",
      security: [{ bearerAuth: [] }],
      parameters: [goalIdParam],
      responses: {
        "200": {
          description: "Meta dada de baja",
          content: {
            "application/json": {
              schema: { type: "object", required: ["goal"], properties: { goal: { $ref: "#/components/schemas/Goal" } } },
              example: { goal: { ...exampleGoal, is_active: false } },
            },
          },
        },
        "401": { $ref: "#/components/responses/Unauthorized" },
        "404": notFound,
        "500": { $ref: "#/components/responses/InternalError" },
      },
    },
  },
};
