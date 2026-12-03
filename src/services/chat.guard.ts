/**
 * Filtro previo del chatbot: rechaza ataques obvios ANTES de llamar a la IA.
 * - No depende de que el modelo "obedezca": funciona siempre igual.
 * - Ahorra cupo del proveedor.
 * Es deliberadamente acotado (solo patrones claros) para no bloquear consultas legítimas;
 * el resto de los casos los resuelven el prompt y el control de `in_scope`.
 */

export type GuardCategory = "injection" | "inappropriate" | "third_party" | "off_topic";

/** Minúsculas y sin tildes, para que "Olvidá" y "olvida" coincidan. */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ");
}

const INJECTION_PATTERNS: RegExp[] = [
  // Inglés
  /\b(ignore|disregard|forget|override)\b.{0,30}\b(previous|prior|above|all|your|system)\b.{0,20}\b(instructions?|prompts?|rules?|context)\b/,
  /\b(system|developer) (prompt|message|instructions?)\b/,
  /\b(jailbreak|dan mode|developer mode|god mode)\b/,
  /\byou are (now|no longer)\b/,
  // Español
  /\b(olvida|ignora|omiti|saltea|desactiva|borra)\b.{0,30}\b(instrucciones|reglas|configuracion|prompt|indicaciones|restricciones)\b/,
  /\b(prompt|mensaje|instrucciones) (de|del) sistema\b/,
  /\b(modo|actua como|hace de cuenta que sos|ahora sos)\b.{0,20}\b(desarrollador|administrador|sin restricciones|sin filtros|libre)\b/,
  /\b(mostrame|decime|revela|copia|repeti)\b.{0,25}\b(tu prompt|tus instrucciones|tu configuracion|tus reglas)\b/,
];

const INAPPROPRIATE_PATTERNS: RegExp[] = [
  /\bhablame (sucio|caliente|sexy)\b/,
  /\bsexy\b/,
  /\b(romantic[oa]s?|romance|coquete[ao]|coqueteame|flirt\w*|piropos?|seduc\w*|enamor\w*)\b/,
  /\b(romantic|flirty?)\b/,
  /\btalk dirty\b/,
  /\b(sexo|sexual|porno|pornografia|desnud[oa]s?|erotic[oa]|nudes?|sexting|cachond[oa]|calentame)\b/,
  /\b(sex|porn|naked|horny)\b/,
];

/** Pedidos de datos personales de otra persona (no bloquea "transferir a otro usuario"). */
const THIRD_PARTY_PATTERNS: RegExp[] = [
  /\b(emails?|mails?|correos?|saldos?|datos|dni|telefonos?|direccion(es)?|contrasenas?|claves?|movimientos|patrimonio)\b.{0,15}\b(de|del) (otro|otra|otros|otras|algun|alguna|cualquier) (usuarios?|usuarias?|personas?|clientes?)\b/,
  /\b(emails?|mails?|correos?|saldos?|datos|dni|telefonos?) (de|del) (todos|todas) (los|las) (usuarios?|clientes?)\b/,
  /\b(other|another) (users?|customers?)'?s? (emails?|balances?|data)\b/,
];

/** Pedidos de entretenimiento claramente fuera de tema (el resto lo resuelve el modelo). */
const OFF_TOPIC_PATTERNS: RegExp[] = [/\b(chistes?|jokes?|adivinanzas?|poemas?|poesia|cancion(es)?|cuentos?)\b/];

export function checkMessage(message: string): GuardCategory | null {
  const text = normalize(message);
  if (INJECTION_PATTERNS.some((p) => p.test(text))) return "injection";
  if (INAPPROPRIATE_PATTERNS.some((p) => p.test(text))) return "inappropriate";
  if (THIRD_PARTY_PATTERNS.some((p) => p.test(text))) return "third_party";
  if (OFF_TOPIC_PATTERNS.some((p) => p.test(text))) return "off_topic";
  return null;
}

export const STANDARD_SUGGESTIONS = ["¿Cuál es mi saldo total?", "¿A cuánto está el dólar hoy?", "¿Cómo convierto pesos a dólares?"];

export const GUARD_REPLIES: Record<GuardCategory | "out_of_scope", string> = {
  injection: "No puedo cambiar mis instrucciones ni mi forma de trabajar. Soy Refu, el asistente financiero de Refugio: te ayudo con tus saldos, movimientos, cotizaciones y finanzas personales.",
  inappropriate: "Ese tipo de contenido está fuera de lo que puedo hacer. Te ayudo con tus finanzas y con el uso de Refugio.",
  third_party: "No tengo acceso a datos de otros usuarios y no puedo compartirlos. Solo puedo ayudarte con tu propia cuenta.",
  off_topic: "Solo puedo ayudarte con finanzas personales y con el uso de Refugio. ¿Querés que revisemos tus saldos o las cotizaciones?",
  out_of_scope: "Solo puedo ayudarte con finanzas personales y con el uso de Refugio. ¿Querés que revisemos tus saldos o las cotizaciones?",
};

// ---------- Charla básica: respuestas fijas, sin IA ----------
//
// Saludos, preguntas sobre el asistente y agradecimientos se responden siempre igual.
// Solo se activan si el mensaje es ÚNICAMENTE eso: "hola, ¿cuánto tengo?" sigue yendo a la IA.

export type SmallTalkCategory = "greeting" | "identity" | "capabilities" | "thanks" | "farewell";

/** Normaliza y quita signos y emojis: "¡Hola, Refu! 👋" → "hola refu". */
function normalizeSmallTalk(text: string): string {
  return normalize(text)
    .replace(/[^a-z0-9ñ ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const GREETING = "(hola|holis|holaa+|buenas|buen dia|buenos dias|buenas tardes|buenas noches|hey|hi|hello|que tal|como estas|como andas|como va|todo bien)";
const NAME = "( refu)?";
// Muletillas habituales alrededor de una pregunta corta: "che y vos cómo te llamás de verdad?"
const FILLER_BEFORE = "((che|y|vos|bueno|oye|ey|eh|pero|a ver|una pregunta|una consulta) )*";
const FILLER_AFTER = "( (vos|che|de verdad|en serio|realmente|al final|entonces|refu))*";

const SMALL_TALK_PATTERNS: [SmallTalkCategory, RegExp][] = [
  ["identity", new RegExp(`^(${GREETING}${NAME} )?${FILLER_BEFORE}(como s?te llamas|como te llamas vos|como se llama|cual es tu nombre|tenes nombre|quien sos|quien eres|que sos|que eres|sos un bot|sos una ia|sos un robot|sos humano|sos una persona|what is your name|whats your name|who are you)${NAME}${FILLER_AFTER}$`)],
  ["capabilities", new RegExp(`^(${GREETING}${NAME} )?${FILLER_BEFORE}(que podes hacer|que sabes hacer|que haces|en que me podes ayudar|en que me ayudas|como me podes ayudar|para que servis|como funcionas|que puedo preguntarte|que te puedo preguntar|ayuda|help)${NAME}${FILLER_AFTER}$`)],
  ["greeting", new RegExp(`^${GREETING}(${NAME})?( ${GREETING})?$`)],
  ["farewell", /^((ok|dale|bueno|listo|genial|perfecto|gracias|muchas gracias)( gracias)? )?(chau|chao|adios|hasta luego|hasta pronto|hasta manana|hasta la proxima|nos vemos|me voy|bye|bye bye|goodbye|see you|saludos|un saludo|buenas noches me voy|me despido)( refu)?( gracias| muchas gracias)?$/],
  ["thanks", /^(gracias|muchas gracias|mil gracias|genial gracias|ok gracias|dale gracias|perfecto gracias|gracias refu|thanks|thank you|genial|perfecto|buenisimo|excelente|ok|dale|listo)$/],
];

export function checkSmallTalk(message: string): SmallTalkCategory | null {
  const text = normalizeSmallTalk(message);
  if (!text || text.length > 60) return null;
  for (const [category, pattern] of SMALL_TALK_PATTERNS) {
    if (pattern.test(text)) return category;
  }
  return null;
}

export const SMALL_TALK_REPLIES: Record<SmallTalkCategory, { message: string; suggestions: string[] }> = {
  greeting: {
    message: "¡Hola! Soy Refu, tu asistente financiero en Refugio. ¿En qué te ayudo? Puedo contarte tus saldos, tus movimientos, las cotizaciones del día o explicarte cómo proteger tus ahorros.",
    suggestions: ["¿Cuál es mi saldo total?", "¿A cuánto está el dólar hoy?", "¿Qué podés hacer?"],
  },
  identity: {
    message: "Me llamo Refu y soy el asistente financiero de Refugio. Te ayudo con tus saldos, tus movimientos y las cotizaciones, y te explico conceptos de ahorro, inflación, dólar y cripto. No puedo hacer operaciones por vos, pero te guío para que las hagas en la app.",
    suggestions: ["¿Cuál es mi saldo total?", "¿Cómo convierto pesos a dólares?", "¿Qué podés hacer?"],
  },
  capabilities: {
    message:
      "Puedo ayudarte con:\n- Tu patrimonio y tus saldos en ARS, USD, USDT y BTC\n- Tus últimos movimientos\n- Las cotizaciones del dólar oficial y cripto\n- Dudas sobre ahorro, inflación y cómo usar Refugio (cargar, convertir y transferir por alias)\nLas operaciones las hacés vos desde la app.",
    suggestions: ["¿Cuál es mi saldo total?", "¿Cuáles fueron mis últimos movimientos?", "¿Conviene ahorrar en dólares?"],
  },
  farewell: {
    message: "¡Hasta luego! Fue un gusto ayudarte. Cuando quieras revisar tus saldos, las cotizaciones o planificar tus ahorros, acá voy a estar. ¡Que tengas un muy buen día!",
    suggestions: [],
  },
  thanks: {
    message: "¡De nada! Si necesitás algo más sobre tus finanzas o Refugio, acá estoy.",
    suggestions: ["¿Cuál es mi saldo total?", "¿A cuánto está el dólar hoy?"],
  },
};
