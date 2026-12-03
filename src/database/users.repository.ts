import { Inject, Injectable } from "@nestjs/common";
import type { SQL } from "bun";
import { APP_DB } from "./database";
import type {
  Holding,
  NewUser,
  SecurityAnswer,
  TransactionPage,
  TransactionRecord,
  TransactionType,
  User,
  UserRow,
} from "./users.interface";

export class InsufficientFundsError extends Error {
  constructor(readonly availableKobo: number) {
    super("Insufficient wallet balance");
  }
}

export class InsufficientHoldingError extends Error {
  constructor(readonly availableKobo: number) {
    super("The product holds less than the amount");
  }
}

export class DuplicateUserError extends Error {
  constructor(readonly field: "wa_id" | "bvn") {
    super(`A user with this ${field} already exists`);
  }
}

function toUser(row: UserRow): User {
  return {
    id: row.id,
    waId: row.wa_id,
    name: row.name,
    bvn: row.bvn,
    dateOfBirth: row.date_of_birth,
    pinHash: row.pin_hash,
    walletBalanceKobo: Number(row.wallet_balance_kobo),
    isDummy: Boolean(Number(row.is_dummy)),
    createdAt: row.created_at,
  };
}

function reference(type: TransactionType): string {
  return `${type.toUpperCase()}-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

/** Users, their products and their (dummy) money, in the permanent SQLite file. */
@Injectable()
export class UsersRepository {
  constructor(@Inject(APP_DB) private readonly sql: SQL) {}

  async findByWaId(waId: string): Promise<User | null> {
    const rows: UserRow[] = await this
      .sql`SELECT * FROM users WHERE wa_id = ${waId}`;
    return rows[0] ? toUser(rows[0]) : null;
  }

  /** Deletes a dummy account with its products and transactions (both cascade), never a real one. Answers whether it did. */
  async deleteDummy(waId: string): Promise<boolean> {
    const rows: unknown[] = await this
      .sql`DELETE FROM users WHERE wa_id = ${waId} AND is_dummy = 1 RETURNING id`;
    return rows.length > 0;
  }

  async isBvnRegistered(bvn: string): Promise<boolean> {
    const rows: unknown[] = await this
      .sql`SELECT 1 FROM users WHERE bvn = ${bvn}`;
    return rows.length > 0;
  }

  /** Saves a finished onboarding: the user and the products they chose, in one transaction. A dummy account: there is no real integration yet. */
  async create(input: NewUser): Promise<User> {
    try {
      return await this.sql.begin(async (tx) => {
        const rows: UserRow[] = await tx`
          INSERT INTO users (wa_id, name, bvn, date_of_birth, pin_hash, is_dummy)
          VALUES (${input.waId}, ${input.name}, ${input.bvn}, ${input.dateOfBirth}, ${input.pinHash}, 1)
          RETURNING *`;
        const user = toUser(rows[0]!);
        for (const code of input.productCodes) {
          await tx`INSERT INTO user_products (user_id, product_code) VALUES (${user.id}, ${code})`;
        }
        return user;
      });
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      if (message.includes("UNIQUE") && message.includes("users.bvn"))
        throw new DuplicateUserError("bvn");
      if (message.includes("UNIQUE") && message.includes("users.wa_id"))
        throw new DuplicateUserError("wa_id");
      throw error;
    }
  }

  async setPin(userId: number, pinHash: string): Promise<void> {
    await this.sql`
      UPDATE users SET pin_hash = ${pinHash}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ${userId}`;
  }

  async securityAnswers(userId: number): Promise<SecurityAnswer[]> {
    const rows: { question: string; answer_hash: string }[] = await this.sql`
      SELECT question, answer_hash FROM security_answers WHERE user_id = ${userId}`;
    return rows.map((r) => ({
      question: r.question,
      answerHash: r.answer_hash,
    }));
  }

  /** Saves the user's security answers, replacing any they had. */
  async setSecurityAnswers(
    userId: number,
    answers: readonly SecurityAnswer[],
  ): Promise<void> {
    await this.sql.begin(async (tx) => {
      await tx`DELETE FROM security_answers WHERE user_id = ${userId}`;
      for (const a of answers)
        await tx`INSERT INTO security_answers (user_id, question, answer_hash)
                 VALUES (${userId}, ${a.question}, ${a.answerHash})`;
    });
  }

  async holdings(userId: number): Promise<Holding[]> {
    const rows: { product_code: string; balance_kobo: number }[] = await this
      .sql`
      SELECT product_code, balance_kobo FROM user_products WHERE user_id = ${userId} ORDER BY subscribed_at, product_code`;
    return rows.map((r) => ({
      productCode: r.product_code,
      balanceKobo: Number(r.balance_kobo),
    }));
  }

  /** A page of the user's transactions, newest first: `limit` of them after skipping `offset`. */
  async transactions(
    userId: number,
    { limit, offset }: { limit: number; offset: number },
  ): Promise<TransactionPage> {
    const [count, rows]: [
      { total: number }[],
      {
        reference: string;
        type: TransactionRecord["type"];
        product_code: string | null;
        amount_kobo: number;
        note: string | null;
        status: string;
        created_at: string;
      }[],
    ] = await Promise.all([
      this
        .sql`SELECT COUNT(*) AS total FROM transactions WHERE user_id = ${userId}`,
      this.sql`
        SELECT reference, type, product_code, amount_kobo, note, status, created_at
        FROM transactions WHERE user_id = ${userId}
        ORDER BY created_at DESC, id DESC
        LIMIT ${limit} OFFSET ${offset}`,
    ]);
    return {
      total: Number(count[0]?.total ?? 0),
      items: rows.map((r) => ({
        reference: r.reference,
        type: r.type,
        productCode: r.product_code,
        amountKobo: Number(r.amount_kobo),
        note: r.note,
        status: r.status,
        createdAt: r.created_at,
      })),
    };
  }

  async walletBalance(userId: number): Promise<number> {
    const rows: { wallet_balance_kobo: number }[] = await this.sql`
      SELECT wallet_balance_kobo FROM users WHERE id = ${userId}`;
    return Number(rows[0]?.wallet_balance_kobo ?? 0);
  }

  /** Credits the wallet (a dummy payment that always succeeds). Answers the new balance and the reference. */
  async fundWallet(
    userId: number,
    amountKobo: number,
  ): Promise<{ balanceKobo: number; reference: string }> {
    const ref = reference("fund");
    const balanceKobo = await this.sql.begin(async (tx) => {
      const rows: { wallet_balance_kobo: number }[] = await tx`
        UPDATE users SET wallet_balance_kobo = wallet_balance_kobo + ${amountKobo},
                         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ${userId} RETURNING wallet_balance_kobo`;
      await tx`INSERT INTO transactions (reference, user_id, type, amount_kobo)
               VALUES (${ref}, ${userId}, 'fund', ${amountKobo})`;
      return Number(rows[0]!.wallet_balance_kobo);
    });
    return { balanceKobo, reference: ref };
  }

  /** Debits the wallet if it holds enough; throws `InsufficientFundsError` otherwise. */
  async withdrawFromWallet(
    userId: number,
    amountKobo: number,
  ): Promise<{ balanceKobo: number; reference: string }> {
    const ref = reference("withdraw");
    const balanceKobo = await this.sql.begin(async (tx) => {
      const rows: { wallet_balance_kobo: number }[] = await tx`
        UPDATE users SET wallet_balance_kobo = wallet_balance_kobo - ${amountKobo},
                         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ${userId} AND wallet_balance_kobo >= ${amountKobo}
        RETURNING wallet_balance_kobo`;
      if (rows.length === 0)
        throw new InsufficientFundsError(
          await this.walletBalanceIn(tx, userId),
        );
      await tx`INSERT INTO transactions (reference, user_id, type, amount_kobo)
               VALUES (${ref}, ${userId}, 'withdraw', ${amountKobo})`;
      return Number(rows[0]!.wallet_balance_kobo);
    });
    return { balanceKobo, reference: ref };
  }

  /** Moves money from the wallet into a product, subscribing the user to it if needed. `note` says what was bought, for the history. */
  async buyProduct(
    userId: number,
    productCode: string,
    amountKobo: number,
    note: string | null = null,
  ): Promise<{
    walletBalanceKobo: number;
    productBalanceKobo: number;
    reference: string;
  }> {
    const ref = reference("buy");
    return this.sql.begin(async (tx) => {
      const wallet: { wallet_balance_kobo: number }[] = await tx`
        UPDATE users SET wallet_balance_kobo = wallet_balance_kobo - ${amountKobo},
                         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ${userId} AND wallet_balance_kobo >= ${amountKobo}
        RETURNING wallet_balance_kobo`;
      if (wallet.length === 0)
        throw new InsufficientFundsError(
          await this.walletBalanceIn(tx, userId),
        );
      const holding: { balance_kobo: number }[] = await tx`
        INSERT INTO user_products (user_id, product_code, balance_kobo) VALUES (${userId}, ${productCode}, ${amountKobo})
        ON CONFLICT (user_id, product_code) DO UPDATE SET balance_kobo = balance_kobo + excluded.balance_kobo
        RETURNING balance_kobo`;
      await tx`INSERT INTO transactions (reference, user_id, type, product_code, amount_kobo, note)
               VALUES (${ref}, ${userId}, 'buy', ${productCode}, ${amountKobo}, ${note})`;
      return {
        walletBalanceKobo: Number(wallet[0]!.wallet_balance_kobo),
        productBalanceKobo: Number(holding[0]!.balance_kobo),
        reference: ref,
      };
    });
  }

  /** Moves money from a product back into the wallet. Throws {@link InsufficientHoldingError} when the product holds less. */
  async liquidateProduct(
    userId: number,
    productCode: string,
    amountKobo: number,
  ): Promise<{
    walletBalanceKobo: number;
    productBalanceKobo: number;
    reference: string;
  }> {
    const ref = reference("liquidate");
    return this.sql.begin(async (tx) => {
      const holding: { balance_kobo: number }[] = await tx`
        UPDATE user_products SET balance_kobo = balance_kobo - ${amountKobo}
        WHERE user_id = ${userId} AND product_code = ${productCode} AND balance_kobo >= ${amountKobo}
        RETURNING balance_kobo`;
      if (holding.length === 0) {
        const rows: { balance_kobo: number }[] = await tx`
          SELECT balance_kobo FROM user_products WHERE user_id = ${userId} AND product_code = ${productCode}`;
        throw new InsufficientHoldingError(Number(rows[0]?.balance_kobo ?? 0));
      }
      const wallet: { wallet_balance_kobo: number }[] = await tx`
        UPDATE users SET wallet_balance_kobo = wallet_balance_kobo + ${amountKobo},
                         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ${userId}
        RETURNING wallet_balance_kobo`;
      await tx`INSERT INTO transactions (reference, user_id, type, product_code, amount_kobo)
               VALUES (${ref}, ${userId}, 'liquidate', ${productCode}, ${amountKobo})`;
      return {
        walletBalanceKobo: Number(wallet[0]!.wallet_balance_kobo),
        productBalanceKobo: Number(holding[0]!.balance_kobo),
        reference: ref,
      };
    });
  }

  private async walletBalanceIn(tx: SQL, userId: number): Promise<number> {
    const rows: { wallet_balance_kobo: number }[] = await tx`
      SELECT wallet_balance_kobo FROM users WHERE id = ${userId}`;
    return Number(rows[0]?.wallet_balance_kobo ?? 0);
  }
}
