import type { Cache } from "@kingsleyweb/bun-cache";
import { InjectCache } from "@kingsleyweb/bun-nest/cache";
import { Injectable } from "@nestjs/common";
import { UsersRepository } from "../database/users.repository";
import type { SecurityAnswer, User } from "../database/users.interface";
import { SESSION_CACHE } from "./conversation.constants";
import { parseBvn, parseDateOfBirth } from "./parsers";
import {
  MAX_RESET_ATTEMPTS,
  OWN_QUESTION,
  RESET_LOCK_MS,
  SECURITY_QUESTIONS,
} from "./security-questions.constants";
import type {
  Parsed,
  ResetClaim,
  SecurityQuestion,
  SessionCacheSchema,
} from "./conversation.interface";

const MIN_ANSWER = 3;
const MAX_ANSWER = 80;
const MIN_QUESTION = 8;
const MAX_QUESTION = 80;

/** An answer as it is compared: letters and digits only, so case, accents, spaces and punctuation don't matter. */
function normalise(answer: string): string {
  return answer
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/** A stored question as it is asked: a listed one by its code, or the user's own words. */
export function questionText(question: string): string {
  return (
    SECURITY_QUESTIONS.find((q) => q.code === question)?.question ?? question
  );
}

/** The questions not answered yet, and the choice to write one. */
export function questionsLeft(
  answers: readonly SecurityAnswer[],
): SecurityQuestion[] {
  return [
    ...SECURITY_QUESTIONS.filter(
      (q) => !answers.some((a) => a.question === q.code),
    ),
    OWN_QUESTION,
  ];
}

/** A question in the user's own words. Two words or more, so it can never be a listed question's code. */
export function parseOwnQuestion(
  input: string,
  given: readonly SecurityAnswer[],
): Parsed<string> {
  // Without WhatsApp's formatting marks: the question is shown in bold.
  const question = input
    .replace(/[*_~`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (
    question.length < MIN_QUESTION ||
    question.length > MAX_QUESTION ||
    !/\p{L}.*\s.*\p{L}/u.test(question)
  )
    return {
      ok: false,
      error: `Please write a full question, ${MIN_QUESTION} to ${MAX_QUESTION} characters, e.g. What was my first car?`,
    };
  if (
    given.some(
      (a) => normalise(questionText(a.question)) === normalise(question),
    )
  )
    return {
      ok: false,
      error: "You've already used that question. Please write another.",
    };
  return { ok: true, value: question };
}

/** Security questions, and the identity check a PIN reset needs. */
@Injectable()
export class SecurityQuestionsService {
  constructor(
    @InjectCache(SESSION_CACHE)
    private readonly cache: Cache<SessionCacheSchema>,
    private readonly users: UsersRepository,
  ) {}

  /** A new answer, hashed. It must differ from the ones already given, and not be in its own question. */
  async newAnswer(
    question: string,
    input: string,
    given: readonly SecurityAnswer[],
  ): Promise<Parsed<SecurityAnswer>> {
    const answer = normalise(input);
    if (answer.length < MIN_ANSWER || input.trim().length > MAX_ANSWER)
      return {
        ok: false,
        error: `Your answer must have ${MIN_ANSWER} to ${MAX_ANSWER} letters or digits.`,
      };
    const asked = questionText(question).split(" ").map(normalise);
    if (
      input
        .trim()
        .split(/\s+/)
        .map(normalise)
        .every((w) => asked.includes(w))
    )
      return {
        ok: false,
        error: "Your answer is in the question. Please use another.",
      };
    for (const other of given)
      if (await Bun.password.verify(answer, other.answerHash))
        return {
          ok: false,
          error: "Please use a different answer for each question.",
        };
    return {
      ok: true,
      value: { question, answerHash: await Bun.password.hash(answer) },
    };
  }

  /** One of the questions the user set up, at random; undefined when they set up none. */
  async pick(user: User): Promise<string | undefined> {
    const answers = await this.users.securityAnswers(user.id);
    return answers[Math.floor(Math.random() * answers.length)]?.question;
  }

  async isLocked(user: User): Promise<boolean> {
    return (await this.failures(user)) >= MAX_RESET_ATTEMPTS;
  }

  /**
   * Checks the BVN, date of birth and answer together, so a refusal never says
   * which was wrong. Answers the attempts left: the last failure locks PIN
   * reset for {@link RESET_LOCK_MS}. Call it inside the user's lock.
   */
  async verify(
    user: User,
    claim: ResetClaim,
  ): Promise<{ ok: true } | { ok: false; left: number }> {
    const failures = await this.failures(user);
    if (failures >= MAX_RESET_ATTEMPTS) return { ok: false, left: 0 };

    const bvn = parseBvn(claim.bvn);
    const dob = parseDateOfBirth(claim.dateOfBirth);
    const answer = (await this.users.securityAnswers(user.id)).find(
      (a) => a.question === claim.question,
    );
    const answered =
      answer !== undefined &&
      (await Bun.password.verify(
        normalise(claim.answer) || "-",
        answer.answerHash,
      ));
    if (
      answered &&
      bvn.ok &&
      bvn.value === user.bvn &&
      dob.ok &&
      dob.value === user.dateOfBirth
    ) {
      await this.cache.delete(this.key(user));
      return { ok: true };
    }
    await this.cache.set(this.key(user), failures + 1, { ttl: RESET_LOCK_MS });
    return { ok: false, left: MAX_RESET_ATTEMPTS - failures - 1 };
  }

  private async failures(user: User): Promise<number> {
    return (await this.cache.get(this.key(user))) ?? 0;
  }

  private key(user: User) {
    return `reset-fail:${user.id}` as const;
  }
}
