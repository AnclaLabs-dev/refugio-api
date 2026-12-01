export type TransactionEmailType = "DEPOSIT" | "BUY" | "SELL" | "EXCHANGE" | "TRANSFER_SENT" | "TRANSFER_RECEIVED";

export interface TransactionEmailData {
  userName?: string;
  transactionId: string;
  type: TransactionEmailType;
  fromCurrency?: string;
  fromAmount?: string;
  toCurrency?: string;
  toAmount?: string;
  rate?: string;
  spread?: string;
  balanceAfter?: string;
  counterparty?: string;
  date?: string;
  idempotencyKey?: string;
}

export interface WelcomeEmailData {
  userName?: string;
  userEmail: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}
