import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { INestApplication } from "@nestjs/common";
import type { SQL } from "bun";
import { APP_DB } from "../src/database/database";
import { UsersRepository } from "../src/database/users.repository";
import { passwordProblem } from "../src/admin/admins.repository";
import { testApp } from "./helpers";

const ADMIN = {
  email: "ops@example.com",
  username: "opsadmin",
  password: "Correct-Horse-42",
};

let app: INestApplication;
let base: string;
/** One sign-in shared by the tests below: the login route allows 10 a minute per address. */
let cookie: string;

beforeAll(async () => {
  ({ app } = await testApp({
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_USERNAME: ADMIN.username,
    ADMIN_PASSWORD: ADMIN.password,
  }));
  await app.listen(0, "127.0.0.1");
  base = await app.getUrl();
  cookie = (await login()).cookie;
});

afterAll(async () => {
  await app.close();
});

const json = (body: unknown, cookie?: string) => ({
  method: "POST",
  headers: {
    "content-type": "application/json",
    ...(cookie ? { cookie } : {}),
  },
  body: JSON.stringify(body),
});

async function login(identifier = ADMIN.username, password = ADMIN.password) {
  const res = await fetch(
    `${base}/admin/api/login`,
    json({ identifier, password }),
  );
  const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { res, cookie };
}

async function simulate(from: string, text: string, choiceId?: string) {
  await fetch(
    `${base}/dev/simulate`,
    json({ from, text, ...(choiceId ? { choiceId } : {}) }),
  );
}

test("passwords need length, variety and no username", () => {
  const who = { email: "ada@example.com", username: "adaobi" };
  expect(passwordProblem("Short1!", who)).toContain("12");
  expect(passwordProblem("alllowercaseletters", who)).toContain("three");
  expect(passwordProblem("Adaobi-is-great-1", who)).toContain("username");
  expect(passwordProblem("Correct-Horse-42", who)).toBeNull();
});

describe("sign-in", () => {
  test("refuses malformed input with 400", async () => {
    const res = await fetch(
      `${base}/admin/api/login`,
      json({ identifier: "a b", password: "" }),
    );
    expect(res.status).toBe(400);
  });

  test("refuses a wrong password with 401 and no cookie", async () => {
    const { res, cookie } = await login(ADMIN.username, "Wrong-Password-1");
    expect(res.status).toBe(401);
    expect(cookie).toBe("");
  });

  test("accepts the email (any case) or the username (beforeAll), with a locked-down cookie", async () => {
    const byEmail = await login("OPS@Example.com");
    expect(byEmail.res.status).toBe(200);
    const header = byEmail.res.headers.get("set-cookie")!;
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Strict");
    expect(header).toContain("Path=/admin");
    expect(await byEmail.res.json()).toMatchObject({
      admin: { email: ADMIN.email, username: ADMIN.username },
    });

    const me = await fetch(`${base}/admin/api/me`, { headers: { cookie } });
    expect(me.status).toBe(200);
  });

  test("logout ends the session", async () => {
    const own = (await login()).cookie;
    await fetch(`${base}/admin/api/logout`, json({}, own));
    expect(
      (await fetch(`${base}/admin/api/me`, { headers: { cookie: own } }))
        .status,
    ).toBe(401);
    expect(
      (await fetch(`${base}/admin/api/me`, { headers: { cookie } })).status,
    ).toBe(200);
  });

  test("an account is locked for 15 minutes after 5 wrong passwords, even with the right one", async () => {
    const { app: locked } = await testApp({
      ADMIN_EMAIL: "a2@example.com",
      ADMIN_USERNAME: "lockme",
      ADMIN_PASSWORD: ADMIN.password,
    });
    await locked.listen(0, "127.0.0.1");
    const url = `${await locked.getUrl()}/admin/api/login`;
    for (let i = 0; i < 5; i++) {
      expect(
        (
          await fetch(
            url,
            json({ identifier: "lockme", password: "Wrong-Password-1" }),
          )
        ).status,
      ).toBe(401);
    }
    expect(
      (
        await fetch(
          url,
          json({ identifier: "lockme", password: ADMIN.password }),
        )
      ).status,
    ).toBe(429);
    await locked.close();
  });

  test("the login route is throttled per address", async () => {
    const { app: throttled } = await testApp();
    await throttled.listen(0, "127.0.0.1");
    const url = `${await throttled.getUrl()}/admin/api/login`;
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      statuses.push(
        (await fetch(url, json({ identifier: `nobody${i}`, password: "x" })))
          .status,
      );
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
    await throttled.close();
  });
});

describe("sessions", () => {
  const waId = "2348031119999";

  beforeAll(async () => {
    await simulate(waId, "hi");
    await simulate(waId, "Proceed", "onboard:proceed");
    await simulate(waId, "22233344499");
  });

  test("need a signed-in admin", async () => {
    expect((await fetch(`${base}/admin/api/sessions`)).status).toBe(401);
  });

  test("are listed with their source, live step and status", async () => {
    const res = await fetch(
      `${base}/admin/api/sessions?source=simulator&status=active`,
      { headers: { cookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      sessions: {
        waId: string;
        step: string;
        source: string;
        status: string;
      }[];
    };
    expect(body.sessions.find((s) => s.waId === waId)).toMatchObject({
      source: "simulator",
      status: "active",
      step: "ask_dob",
    });

    const none = await fetch(`${base}/admin/api/sessions?source=whatsapp`, {
      headers: { cookie },
    });
    expect(
      ((await none.json()) as { sessions: { waId: string }[] }).sessions.some(
        (s) => s.waId === waId,
      ),
    ).toBe(false);
  });

  test("show the state and the messages with the BVN masked", async () => {
    const res = await fetch(`${base}/admin/api/sessions/${waId}`, {
      headers: { cookie },
    });
    const body = (await res.json()) as {
      state: { bvn: string };
      events: { text: string }[];
    };
    expect(body.state.bvn).toBe("*******4499");
    expect(JSON.stringify(body)).not.toContain("22233344499");
  });

  test("hide the BVN and PIN hash of a draft being reviewed too", async () => {
    const reviewing = "2348031115555";
    await simulate(reviewing, "hi");
    await simulate(reviewing, "Proceed", "onboard:proceed");
    for (const answer of ["22233344411", "15/06/1990", "1", "4826", "4826"])
      await simulate(reviewing, answer);
    const res = await fetch(`${base}/admin/api/sessions/${reviewing}`, {
      headers: { cookie },
    });
    const { state } = (await res.json()) as { state: unknown };
    expect(state).toMatchObject({
      step: "review",
      draft: { bvn: "*******4411", pinHash: "[redacted]" },
    });
  });

  test("can be reset: the next message starts from the welcome", async () => {
    const res = await fetch(
      `${base}/admin/api/sessions/${waId}/reset`,
      json({}, cookie),
    );
    expect(await res.json()).toEqual({ wasLive: true });

    const detail = (await (
      await fetch(`${base}/admin/api/sessions/${waId}`, { headers: { cookie } })
    ).json()) as {
      session: { status: string; endReason: string };
      state: unknown;
    };
    expect(detail.session.status).toBe("ended");
    expect(detail.session.endReason).toBe("reset by admin opsadmin");
    expect(detail.state).toBeNull();

    const next = await fetch(
      `${base}/dev/simulate`,
      json({ from: waId, text: "22233344499" }),
    );
    expect(((await next.json()) as { step: string }).step).toBe(
      "onboarding_prompt",
    );
  });

  test("an unknown number is a 404", async () => {
    expect(
      (
        await fetch(`${base}/admin/api/sessions/2348000000999`, {
          headers: { cookie },
        })
      ).status,
    ).toBe(404);
  });
});

describe("clearing a user record", () => {
  const waId = "2348031118888";
  const bvn = "22233344455";

  const clear = (id: string, as = cookie) =>
    fetch(`${base}/admin/api/users/${id}`, {
      method: "DELETE",
      headers: { cookie: as },
    });

  async function onboard() {
    await simulate(waId, "hi");
    await simulate(waId, "Proceed", "onboard:proceed");
    for (const answer of [bvn, "15/06/1990", "1", "4826", "4826"])
      await simulate(waId, answer);
    await simulate(waId, "Confirm", "review:confirm");
  }

  test("needs a signed-in admin", async () => {
    expect((await clear(waId, "")).status).toBe(401);
  });

  test("deletes the account and all it owns, and the user can onboard again with the same BVN", async () => {
    const users = app.get(UsersRepository);
    const sql = app.get<SQL>(APP_DB);
    await onboard();
    const user = (await users.findByWaId(waId))!;
    await users.fundWallet(user.id, 500_000);
    await users.buyProduct(user.id, "MMF", 200_000);
    const owned = async () => {
      const rows: { n: number }[] = await sql`
        SELECT (SELECT count(*) FROM transactions WHERE user_id = ${user.id})
             + (SELECT count(*) FROM user_products WHERE user_id = ${user.id}) AS n`;
      return Number(rows[0]!.n);
    };
    expect(await owned()).toBe(3);

    const res = await clear(waId);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await users.findByWaId(waId)).toBeNull();
    expect(await owned()).toBe(0);

    const detail = (await (
      await fetch(`${base}/admin/api/sessions/${waId}`, { headers: { cookie } })
    ).json()) as {
      session: { status: string; endReason: string; onboarded: boolean };
      user: unknown;
      events: unknown[];
    };
    expect(detail.session).toMatchObject({
      status: "ended",
      endReason: "user record cleared by admin opsadmin",
      onboarded: false,
    });
    expect(detail.user).toBeNull();
    expect(detail.events.length).toBeGreaterThan(0);

    const next = await fetch(
      `${base}/dev/simulate`,
      json({ from: waId, text: "hello" }),
    );
    expect(((await next.json()) as { step: string }).step).toBe(
      "onboarding_prompt",
    );
    await onboard();
    const again = (await users.findByWaId(waId))!;
    expect(again.bvn).toBe(bvn);
    expect(again.walletBalanceKobo).toBe(0);
  });

  test("refuses an account that isn't a dummy one, and the simulator's reset keeps it too", async () => {
    const users = app.get(UsersRepository);
    const sql = app.get<SQL>(APP_DB);
    const real = "2348031116666";
    await sql`
      INSERT INTO users (wa_id, bvn, date_of_birth, pin_hash)
      VALUES (${real}, '22233344466', '1990-06-15', 'x')`;
    await simulate(real, "hi");

    const res = await clear(real);
    expect(res.status).toBe(403);
    expect(await users.findByWaId(real)).toMatchObject({ isDummy: false });
    const detail = (await (
      await fetch(`${base}/admin/api/sessions/${real}`, { headers: { cookie } })
    ).json()) as { session: { status: string }; user: { isDummy: boolean } };
    expect(detail.session.status).toBe("active");
    expect(detail.user.isDummy).toBe(false);

    const reset = await fetch(`${base}/dev/users/${real}`, {
      method: "DELETE",
    });
    expect(await reset.json()).toEqual({ deletedUser: false });
    expect(await users.findByWaId(real)).not.toBeNull();
  });

  test("a number with no user record is a 404, and its conversation goes on", async () => {
    const other = "2348031117777";
    await simulate(other, "hi");
    expect((await clear(other)).status).toBe(404);
    const detail = (await (
      await fetch(`${base}/admin/api/sessions/${other}`, {
        headers: { cookie },
      })
    ).json()) as { session: { status: string } };
    expect(detail.session.status).toBe("active");
  });
});

describe("jobs dashboard", () => {
  test("the API needs a signed-in admin", async () => {
    expect((await fetch(`${base}/admin/jobs-api/queues`)).status).toBe(401);
    const res = await fetch(`${base}/admin/jobs-api/queues`, {
      headers: { cookie },
    });
    expect(res.status).toBe(200);
    const names = (
      (await res.json()) as { items: { name: string }[] }
    ).items.map((q) => q.name);
    expect(names).toEqual(
      expect.arrayContaining(["whatsapp-inbound", "whatsapp-outbound"]),
    );
  });

  test("the UI sends a signed-out visitor to sign in, and comes back", async () => {
    const res = await fetch(`${base}/admin/jobs`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain(
      "/admin/?next=%2Fadmin%2Fjobs",
    );

    const ok = await fetch(`${base}/admin/jobs/`, { headers: { cookie } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/html");
  });
});
