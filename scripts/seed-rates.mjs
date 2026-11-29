// Carga el historial de cotizaciones (cierres diarios) en rate_history.
//
// Uso:
//   npm run seed:rates                 → últimos 180 días
//   npm run seed:rates -- 365          → últimos 365 días (máximo del plan gratuito de CoinGecko)
//   npm run seed:rates -- 180 --dry-run → muestra qué cargaría, sin escribir nada
//
// Fuentes:
//   - USD/ARS oficial: ArgentinaDatos (historial de DolarApi, sin clave)
//   - BTC/USD y USDT/USD: CoinGecko market_chart diario (usa COINGECKO_API_KEY si está)
//
// Seguro de correr varias veces:
//   - NO pisa días que ya existen (por ejemplo los cierres que guardó la app).
//   - No carga el día de hoy (lo maneja la app con la caché de cotizaciones).
//
// Requiere DATABASE_URL en el .env. Para cargar producción, usá la URL pública de Railway.
import "dotenv/config";
import pg from "pg";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const days = Number(args.find((a) => /^\d+$/.test(a)) ?? 180);

if (!Number.isInteger(days) || days < 1 || days > 365) {
  console.error("La cantidad de días debe estar entre 1 y 365 (límite del plan gratuito de CoinGecko).");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("Falta DATABASE_URL en el archivo .env");
  process.exit(1);
}

const TIMEZONE = "America/Argentina/Buenos_Aires";
const DAY_MS = 24 * 60 * 60 * 1000;
const today = new Date().toLocaleDateString("en-CA", { timeZone: TIMEZONE });
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const firstDay = addDays(today, -days);
const lastDay = addDays(today, -1);

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { Accept: "application/json", ...headers }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url} respondió ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

/** USD/ARS oficial desde ArgentinaDatos: [{ fecha, compra, venta }]. */
async function fetchUsdArs() {
  const data = await getJson("https://api.argentinadatos.com/v1/cotizaciones/dolares/oficial");
  if (!Array.isArray(data)) throw new Error("ArgentinaDatos devolvió un formato inesperado");
  return data
    .filter((d) => typeof d.fecha === "string" && Number(d.compra) > 0 && Number(d.venta) > 0)
    .map((d) => ({ date: d.fecha.slice(0, 10), buy: Number(d.compra), sell: Number(d.venta) }));
}

/**
 * Precio diario de una cripto en USD desde CoinGecko.
 * Cada punto diario es el precio a las 00:00 UTC del día D, que equivale al cierre del día D-1
 * (21:00 hora argentina), así que se guarda como cierre de D-1.
 */
async function fetchCrypto(coinId) {
  const headers = process.env.COINGECKO_API_KEY ? { "x-cg-demo-api-key": process.env.COINGECKO_API_KEY } : {};
  const url = `https://api.coingecko.com/api/v3/coins/${coinId}/market_chart?vs_currency=usd&days=${days + 1}&interval=daily&precision=full`;
  const data = await getJson(url, headers);
  if (!Array.isArray(data.prices)) throw new Error(`CoinGecko devolvió un formato inesperado para ${coinId}`);

  const byDate = new Map();
  for (const [ms, price] of data.prices) {
    if (ms % DAY_MS !== 0 || !(price > 0)) continue; // ignora el punto "ahora" (no es un cierre)
    const closeOf = new Date(ms - DAY_MS).toISOString().slice(0, 10);
    byDate.set(closeOf, { date: closeOf, buy: price, sell: price });
  }
  return [...byDate.values()];
}

const PAIRS = [
  { base: "USD", quote: "ARS", rateType: "oficial", source: "argentinadatos.com", load: fetchUsdArs },
  { base: "BTC", quote: "USD", rateType: "spot", source: "coingecko.com", load: () => fetchCrypto("bitcoin") },
  { base: "USDT", quote: "USD", rateType: "spot", source: "coingecko.com", load: () => fetchCrypto("tether") },
];

const host = (() => {
  try {
    return new URL(process.env.DATABASE_URL).host;
  } catch {
    return "(DATABASE_URL inválida)";
  }
})();

console.log(`\nSeed de cotizaciones · ${firstDay} a ${lastDay} (${days} días)${dryRun ? " · MODO PRUEBA: no se escribe nada" : ""}`);
console.log(`Base de datos: ${host}\n`);

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
let failed = false;

try {
  for (const pair of PAIRS) {
    const label = `${pair.base}/${pair.quote}`.padEnd(8);
    let rows;
    try {
      rows = (await pair.load()).filter((r) => r.date >= firstDay && r.date <= lastDay);
    } catch (err) {
      failed = true;
      console.error(`❌ ${label} no se pudo descargar: ${err.message}`);
      continue;
    }

    if (rows.length === 0) {
      console.log(`⚠️  ${label} la fuente no devolvió días en el período`);
      continue;
    }

    const existing = await pool.query(
      `SELECT to_char(date, 'YYYY-MM-DD') AS date FROM rate_history
       WHERE base_currency = $1 AND quote_currency = $2 AND rate_type = $3::rate_type AND date BETWEEN $4::date AND $5::date`,
      [pair.base, pair.quote, pair.rateType, firstDay, lastDay]
    );
    const already = new Set(existing.rows.map((r) => r.date));
    const toInsert = rows.filter((r) => !already.has(r.date));

    if (!dryRun && toInsert.length > 0) {
      // Una sola consulta por par; ON CONFLICT DO NOTHING por si otro proceso guardó el mismo día en el medio
      await pool.query(
        `INSERT INTO rate_history (date, base_currency, quote_currency, rate_type, buy, sell, source)
         SELECT d::date, $1, $2, $3::rate_type, b, s, $4
         FROM unnest($5::text[], $6::numeric[], $7::numeric[]) AS t(d, b, s)
         ON CONFLICT (date, base_currency, quote_currency, rate_type) DO NOTHING`,
        [pair.base, pair.quote, pair.rateType, pair.source, toInsert.map((r) => r.date), toInsert.map((r) => r.buy), toInsert.map((r) => r.sell)]
      );
    }

    const first = rows[0];
    const last = rows[rows.length - 1];
    console.log(
      `✅ ${label} ${rows.length} días en la fuente · ${dryRun ? "se cargarían" : "cargados"} ${toInsert.length} · ya existían ${rows.length - toInsert.length}` +
        `   (${first.date}: ${first.sell.toFixed(2)} → ${last.date}: ${last.sell.toFixed(2)})`
    );
  }
} finally {
  await pool.end();
}

console.log(
  failed
    ? "\nTerminó con errores: revisá los mensajes de arriba y volvé a correrlo (no duplica datos).\n"
    : `\nListo.${dryRun ? " Era una prueba: corré el comando sin --dry-run para cargar." : ""} El dólar oficial no cotiza fines de semana ni feriados: esos días no aparecen.\n`
);
process.exit(failed ? 1 : 0);
