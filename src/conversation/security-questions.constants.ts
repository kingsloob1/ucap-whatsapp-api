import type { SecurityQuestion } from "./conversation.interface";

/**
 * The security questions to choose from. None is on a BVN record or a bank
 * form. Codes are what the database stores; titles must fit a WhatsApp list
 * row (24 characters) and questions its description (72).
 */
export const SECURITY_QUESTIONS: readonly SecurityQuestion[] = [
  {
    code: "first_school",
    title: "First school",
    question: "What was the name of your first school?",
  },
  {
    code: "best_friend",
    title: "Childhood best friend",
    question: "What is the name of your childhood best friend?",
  },
  {
    code: "nickname",
    title: "Childhood nickname",
    question: "What was your nickname as a child?",
  },
  {
    code: "street",
    title: "Childhood street",
    question: "What street did you grow up on?",
  },
  {
    code: "first_job",
    title: "First job's town",
    question: "In what town or city was your first job?",
  },
  {
    code: "teacher",
    title: "Favourite teacher",
    question: "What is the surname of your favourite teacher?",
  },
];

/** The choice to write one's own question. The database then stores its text instead of a code. */
export const OWN_QUESTION: SecurityQuestion = {
  code: "own",
  title: "My own question",
  question: "Write a question only you can answer",
};

/** How many questions a user sets up. A PIN reset asks one of them. */
export const SECURITY_QUESTIONS_NEEDED = 2;

/** Failed identity checks before PIN reset is locked, and for how long. */
export const MAX_RESET_ATTEMPTS = 3;
export const RESET_LOCK_MS = 24 * 3_600_000;

/** How long after the identity check the new PIN can be set. */
export const RESET_WINDOW_MS = 10 * 60_000;
