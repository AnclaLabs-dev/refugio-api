import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().min(1, "Falta DATABASE_URL"),
  FIREBASE_SERVICE_ACCOUNT: z.string().min(1, "Falta FIREBASE_SERVICE_ACCOUNT"),
  FRONTEND_URL: z.string().optional(),
  COINGECKO_API_KEY: z.string().optional(),
  RATES_TTL_MINUTES: z.coerce.number().int().min(1).default(10),
  CRYPTO_SPREAD: z.coerce.number().min(0).max(0.1).default(0.01),
  // Chatbot (proveedor compatible con la API de OpenAI; por defecto Google Gemini)
  AI_API_KEY: z.string().optional(),
  AI_BASE_URL: z.string().url().default("https://generativelanguage.googleapis.com/v1beta/openai"),
  AI_MODEL: z.string().min(1).default("gemini-3.8-flash"),
  // Cuánto "razona" el modelo principal antes de responder (low = más rápido). Vacío = valor por defecto del modelo
  AI_REASONING_EFFORT: z.enum(["low", "medium", "high"]).optional(),
  // Tiempo máximo de espera del proveedor principal antes de pasar al respaldo
  AI_PRIMARY_TIMEOUT_MS: z.coerce.number().int().min(3000).max(60000).default(12000),
  // Tokens máximos de la respuesta (afecta el cupo de tokens por minuto del proveedor)
  AI_MAX_TOKENS: z.coerce.number().int().min(256).max(4096).default(1024),
  // Si el proveedor responde 429 pidiendo esperar hasta estos segundos, se espera y se reintenta
  AI_RETRY_MAX_WAIT_SECONDS: z.coerce.number().min(0).max(10).default(3),
  // Tiempo total máximo de una respuesta del chat, sumando todos los intentos
  CHAT_TOTAL_TIMEOUT_MS: z.coerce.number().int().min(5000).max(60000).default(25000),
  // Respaldo (fallback): se usa solo si el proveedor principal falla. Por defecto OpenRouter
  AI_FALLBACK_API_KEY: z.string().optional(),
  AI_FALLBACK_BASE_URL: z.string().url().default("https://openrouter.ai/api/v1"),
  // Lista separada por comas; OpenRouter prueba en orden. "openrouter/free" elige modelos gratis con salida JSON
  AI_FALLBACK_MODELS: z.string().min(1).default("openrouter/free"),
  CHAT_MESSAGES_PER_MINUTE: z.coerce.number().int().min(1).default(10),
  CHAT_MESSAGES_PER_DAY: z.coerce.number().int().min(1).default(200),
  AWS_REGION: z.string().min(1).default("us-east-2"),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  AWS_SES_FROM_EMAIL: z.string().email().default("refugio.anclalabs@gmail.com"),
  APP_URL: z.string().url().default("https://refugio-web.vercel.app"),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Variables de entorno inválidas:", parsed.error.issues);
  process.exit(1);
}

export const env = parsed.data;
