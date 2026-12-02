/**
 * Formato argentino para mostrar montos (miles con punto, decimales con coma).
 * Lo usa el chatbot para que la IA copie los montos ya formateados en lugar de inventar su formato.
 */
const DECIMALS: Record<string, number> = { ARS: 2, USD: 2, USDT: 2, BTC: 8 };

function number(value: string | number, minDecimals: number, maxDecimals: number): string {
  return Number(value).toLocaleString("es-AR", { minimumFractionDigits: minDecimals, maximumFractionDigits: maxDecimals });
}

/** "$ 101.000,00" · "USD 1.950,00" · "0,00082152 BTC" · "12,50 USDT" */
export function formatMoney(value: string | number, currency: string): string {
  if (currency === "ARS") return `$ ${number(value, 2, 2)}`;
  if (currency === "USD") return `USD ${number(value, 2, 2)}`;
  if (currency === "BTC") return `${number(value, 0, DECIMALS.BTC)} BTC`;
  return `${number(value, 2, DECIMALS[currency] ?? 2)} ${currency}`;
}

/** Cotización con hasta 2 decimales, o más si es muy chica: "1.455" · "90.125,42" · "1,0002" */
export function formatPrice(value: string | number): string {
  const n = Number(value);
  return n >= 100 ? number(n, 0, 2) : number(n, 0, 6);
}

/** "94,55%" */
export function formatPercent(value: string | number): string {
  return `${number(value, 2, 2)}%`;
}

/** "27/11/2026 01:59" en hora argentina */
export function formatDateTime(date: Date): string {
  return date.toLocaleString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).replace(",", "");
}
