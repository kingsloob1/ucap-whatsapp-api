import type { SessionSource } from "../database/sessions.interface";
import type { FlowRef } from "../flows/flows.interface";
import type { SecurityAnswer, User } from "../database/users.interface";
import type {
  InboundInput,
  OutboundMessage,
} from "../whatsapp/whatsapp.interface";

/** Who sent a message. */
export interface Contact {
  /** The WhatsApp id: the sender's phone number in international format, without `+`. */
  waId: string;
  /** The WhatsApp profile name, when the webhook carried one. */
  name?: string;
}

/** Where a message came from, for the admin's session log. */
export interface MessageMeta {
  source: SessionSource;
  /** The business phone number id a WhatsApp message was sent to. */
  phoneNumberId?: string | null;
  /**
   * The inbound message's id, when it came through the queue (`wamid.…` or
   * `sim.…`): its replies are then delivered by the outbound job. Without one
   * (the direct /dev/simulate path) they count as delivered at once.
   */
  messageId?: string;
}

/** What one step answers: the session to store (`null` ends it) and the replies to send. */
export interface Transition {
  next: Session | null;
  replies: OutboundMessage[];
}

export interface Context {
  contact: Contact;
  user: User | null;
  input: InboundInput;
  /** The tapped id, or the typed text, lower-cased and trimmed: what commands and choices are matched on. */
  answer: string;
  source: SessionSource;
}

/** A money action started from the menu, before its amount is known. */
export type TransactionType = "fund" | "withdraw" | "buy";

/** A money action waiting for the user's PIN. */
export type PendingAction =
  | { type: "fund"; amountKobo: number }
  | { type: "withdraw"; amountKobo: number }
  | {
      type: "buy";
      productCode: string;
      amountKobo: number;
      /** What the product's buying steps chose; absent for a purchase made in the transaction form. */
      details?: BuyDetails;
    }
  | { type: "balance" }
  // Money from a product back into the wallet.
  | { type: "liquidate"; productCode: string; amountKobo: number }
  // A paginated view: one member each, so a check on `type` narrows it.
  | { type: "products" }
  | { type: "history" }
  // New security questions, for an account that already has a PIN.
  | { type: "security" };

export interface SecurityQuestion {
  code: string;
  title: string;
  question: string;
}

/** What a user says to prove who they are before resetting their PIN. */
export interface ResetClaim {
  bvn: string;
  dateOfBirth: string;
  /** The security question asked, by its code. */
  question: string;
  answer: string;
}

/** A Fixed Income Fund term. */
export interface Tenor {
  days: number;
  ratePct: number;
}

/** A unit-priced fund's figures. */
export interface FundTerms {
  /** Naira per unit, to 4 decimal places. */
  unitPrice: number;
  /** The past year's return, in percent. */
  oneYearPct: number;
  risk: "Low" | "Medium" | "High";
}

export interface Stock {
  ticker: string;
  name: string;
  priceKobo: number;
}

/**
 * What a purchase's product-specific steps chose, kept with the request and
 * summarised on the transaction: the rate quoted, the term, the unit price,
 * the shares, or the trust's beneficiary.
 */
export type BuyDetails =
  | { kind: "rate"; ratePct: number }
  | { kind: "tenor"; days: number; ratePct: number }
  | { kind: "units"; unitPrice: number }
  | { kind: "shares"; ticker: string; shares: number; priceKobo: number }
  | {
      kind: "trust";
      service: string;
      beneficiary: string;
      relationship: string;
    };

/** The paginated views of the menu: what the user holds, and their transaction history. */
export type BrowseView = "products" | "history";

/** Everything onboarding collects, held while the user reviews it before the account is created. */
export interface OnboardingDraft {
  bvn: string;
  /** ISO date (YYYY-MM-DD). */
  dateOfBirth: string;
  productCodes: string[];
  /** The PIN's argon2id hash: the PIN itself is never stored. */
  pinHash: string;
}

/**
 * The conversation state machine's states. A session is stored per WhatsApp id
 * in the bun-cache SQLite store, expires after the configured idle TTL, and
 * holds nothing secret: a PIN being set is kept only as its hash.
 */
export type Session =
  // Onboarding
  | { step: "onboarding_prompt" }
  // Onboarding in a WhatsApp Flow: each screen the endpoint accepts fills the
  // draft; `submitted` is set when the user confirms on the review screen.
  | {
      step: "onboarding_flow";
      flowToken: string;
      draft: Partial<OnboardingDraft>;
      submitted?: boolean;
    }
  | { step: "ask_bvn" }
  | { step: "ask_dob"; bvn: string }
  | { step: "select_products"; bvn: string; dateOfBirth: string }
  | {
      step: "set_pin";
      bvn: string;
      dateOfBirth: string;
      productCodes: string[];
    }
  | {
      step: "confirm_pin";
      bvn: string;
      dateOfBirth: string;
      productCodes: string[];
      pinHash: string;
    }
  // Onboarding review: every answer is shown, and any one of them can be changed
  // before the account is created. Each edit step returns to the review.
  | { step: "review"; draft: OnboardingDraft }
  | { step: "edit_bvn"; draft: OnboardingDraft }
  | { step: "edit_dob"; draft: OnboardingDraft }
  | { step: "edit_products"; draft: OnboardingDraft }
  | { step: "edit_pin"; draft: OnboardingDraft }
  | { step: "edit_pin_confirm"; draft: OnboardingDraft; newPinHash: string }
  // Onboarded
  | { step: "menu" }
  | { step: "fund_amount" }
  | { step: "withdraw_amount" }
  // Buying: the product, its own questions, the amount, then a confirmation before the PIN.
  | { step: "buy_product" }
  | { step: "buy_tenor" }
  | { step: "buy_stock" }
  | { step: "buy_shares"; ticker: string }
  | { step: "buy_trust" }
  | { step: "buy_beneficiary"; service: string }
  | { step: "buy_relationship"; service: string; beneficiary: string }
  | { step: "buy_amount"; productCode: string; details?: BuyDetails }
  | {
      step: "buy_confirm";
      productCode: string;
      amountKobo: number;
      details?: BuyDetails;
    }
  // Liquidating: the product (one with money in it), the amount or ALL, then a confirmation before the PIN.
  | { step: "liquidate_product" }
  | { step: "liquidate_amount"; productCode: string }
  | { step: "liquidate_confirm"; productCode: string; amountKobo: number }
  // A page of a paginated view, after the PIN: Next / Previous move between pages.
  | { step: "browse"; view: BrowseView; page: number }
  // Fund, withdraw or buy in a WhatsApp Flow: the amount (and product) screen
  // sets `action`, the PIN screen `approved`.
  | {
      step: "transaction";
      type: TransactionType;
      flowToken: string;
      action?: PendingAction;
      attempts: number;
      approved?: boolean;
    }
  // Security questions (optional): offered when the account is created, and from the menu.
  | { step: "security_offer" }
  | { step: "security_question"; answers: SecurityAnswer[] }
  // The user's own question, typed.
  | { step: "security_own"; answers: SecurityAnswer[] }
  | { step: "security_answer"; answers: SecurityAnswer[]; question: string }
  | {
      step: "security_flow";
      flowToken: string;
      answers: SecurityAnswer[];
      submitted?: boolean;
    }
  // Resetting a forgotten PIN: the BVN, the date of birth and one security
  // question, checked together, then the new PIN, until `until` (epoch ms).
  | { step: "reset_bvn"; question: string }
  | { step: "reset_dob"; question: string; bvn: string }
  | {
      step: "reset_answer";
      question: string;
      bvn: string;
      dateOfBirth: string;
    }
  | { step: "reset_pin"; until: number }
  | { step: "reset_pin_confirm"; until: number; pinHash: string }
  | {
      step: "reset_flow";
      flowToken: string;
      question: string;
      /** Set once the identity check passed. */
      until?: number;
      pinHash?: string;
      /** Too many failed identity checks: the form closed. */
      locked?: boolean;
    }
  // A PIN to approve `action`: typed in the chat, or, with `flowToken`, in the PIN Flow.
  | {
      step: "authorize";
      action: PendingAction;
      attempts: number;
      flowToken?: string;
      approved?: boolean;
    };

export type Step = Session["step"];

/** The cache's typed schema. */
export type SessionCacheSchema = {
  [key: `session:${string}`]: Session;
  [key: `flow:${string}`]: FlowRef;
  /** Failed identity checks for a PIN reset, by user id. */
  [key: `reset-fail:${number}`]: number;
};

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * The dummy product catalogue. Codes are what the database stores; titles must
 * fit a WhatsApp list row (24 characters) and descriptions its 72.
 */
export interface Product {
  code: string;
  title: string;
  description: string;
}
