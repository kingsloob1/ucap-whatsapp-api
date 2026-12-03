import type {
  securityAnswers,
  transactions,
  userProducts,
  users,
} from "./schema";

/** A user, as the model (schema.ts) defines the `users` table. */
export type User = Omit<typeof users.$inferSelect, "updatedAt">;

export type Holding = Pick<
  typeof userProducts.$inferSelect,
  "productCode" | "balanceKobo"
>;

/** A security question's code and the hash of the user's answer. */
export type SecurityAnswer = Pick<
  typeof securityAnswers.$inferSelect,
  "question" | "answerHash"
>;

export interface NewUser {
  waId: string;
  name: string | null;
  bvn: string;
  /** ISO date, `YYYY-MM-DD`. */
  dateOfBirth: string;
  pinHash: string;
  productCodes: string[];
}

export type TransactionType = (typeof transactions.$inferSelect)["type"];

/** A transaction as the history shows it. */
export type TransactionRecord = Pick<
  typeof transactions.$inferSelect,
  | "reference"
  | "type"
  | "productCode"
  | "amountKobo"
  | "note"
  | "status"
  | "createdAt"
>;

/** One page of a user's transactions, newest first, and how many there are in all. */
export interface TransactionPage {
  items: TransactionRecord[];
  total: number;
}

export interface UserRow {
  id: number;
  wa_id: string;
  name: string | null;
  bvn: string;
  date_of_birth: string;
  pin_hash: string;
  wallet_balance_kobo: number;
  is_dummy: number;
  created_at: string;
}
