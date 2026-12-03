import { type FormEvent, useCallback, useEffect, useState } from "react";
import { adminApi, problemText } from "./api";
import { ConfirmDialog, Dialog } from "./Dialog";
import type {
  MeResponse,
  SessionDetail,
  SessionSummary,
  SessionsResponse,
} from "../../../src/admin/admin.interface";
import { LoginBodyDto } from "../../../src/admin/admin.dto";

type Me = MeResponse;

/** Where to go after signing in: only a path inside /admin, never another site. */
function nextPath(): string | null {
  const next = new URLSearchParams(window.location.search).get("next");
  return next &&
    /^\/admin(\/[\w\-./%?=&]*)?$/.test(next) &&
    !next.startsWith("//")
    ? next
    : null;
}

export function AdminApp() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);

  useEffect(() => {
    void adminApi
      .get("/admin/api/me")
      .then((r) => setMe(r.ok ? r.data : null))
      .catch(() => setMe(null));
  }, []);

  if (me === undefined) return <div className="center muted">Loading…</div>;
  if (!me) {
    return (
      <Login
        onSignedIn={(signedIn) => {
          const next = nextPath();
          if (next && next !== "/admin" && next !== "/admin/")
            window.location.assign(next);
          else setMe(signedIn);
        }}
      />
    );
  }
  return <Dashboard me={me} onSignedOut={() => setMe(null)} />;
}

/* ---------------------------------------------------------------- sign-in */

function Login({ onSignedIn }: { onSignedIn: (me: Me) => void }) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{
    identifier?: string;
    password?: string;
    form?: string;
  }>({});
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = LoginBodyDto.safeParse({ identifier, password });
    if (!parsed.success) {
      const next: typeof errors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as "identifier" | "password";
        next[field] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const r = await adminApi.post("/admin/api/login", { body: parsed.data });
      if (r.ok) onSignedIn(r.data);
      else
        setErrors({
          form: problemText(r.error, `Sign-in failed (${r.status}).`),
        });
    } catch {
      setErrors({ form: UNREACHABLE });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="center">
      <form className="card login" onSubmit={submit} noValidate>
        <div className="brand">
          <span className="logo">IN</span>
          <div>
            <h1>InvestNow admin</h1>
            <p className="muted">Sign in with your email or username.</p>
          </div>
        </div>
        <label className={`field ${errors.identifier ? "invalid" : ""}`}>
          <span>Email or username</span>
          <input
            autoComplete="username"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            maxLength={254}
            autoFocus
            aria-invalid={!!errors.identifier}
          />
          {errors.identifier && <small>{errors.identifier}</small>}
        </label>
        <label className={`field ${errors.password ? "invalid" : ""}`}>
          <span>Password</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={200}
            aria-invalid={!!errors.password}
          />
          {errors.password && <small>{errors.password}</small>}
        </label>
        {errors.form && (
          <p className="alert" role="alert">
            {errors.form}
          </p>
        )}
        <button className="button primary" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}

/* -------------------------------------------------------------- dashboard */

type Filters = {
  source: "" | "whatsapp" | "simulator";
  status: "" | "active" | "ended" | "expired";
  search: string;
};

function Dashboard({ me, onSignedOut }: { me: Me; onSignedOut: () => void }) {
  const [filters, setFilters] = useState<Filters>({
    source: "",
    status: "",
    search: "",
  });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<SessionsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await adminApi.get("/admin/api/sessions", {
        query: {
          page,
          pageSize: 25,
          ...(filters.source ? { source: filters.source } : {}),
          ...(filters.status ? { status: filters.status } : {}),
          ...(filters.search.trim() ? { search: filters.search.trim() } : {}),
        },
      });
      if (r.ok) {
        setData(r.data);
        setError(null);
      } else if (r.status === 401) onSignedOut();
      else
        setError(problemText(r.error, `Couldn't load sessions (${r.status}).`));
    } catch {
      setError(UNREACHABLE);
    }
  }, [filters, page, onSignedOut]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5_000);
    return () => clearInterval(timer);
  }, [load]);

  const closeDrawer = useCallback(() => setSelected(null), []);
  const refresh = useCallback(() => void load(), [load]);

  async function signOut() {
    await adminApi.post("/admin/api/logout").catch(() => undefined);
    onSignedOut();
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtered = Boolean(
    filters.source || filters.status || filters.search.trim(),
  );
  const update = (patch: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="logo">IN</span>
          <strong>InvestNow admin</strong>
        </div>
        <nav>
          <a className="nav-link active" href="/admin/">
            Sessions
          </a>
          <a className="nav-link" href="/admin/jobs/">
            Jobs dashboard ↗
          </a>
        </nav>
        <div className="who">
          <span className="muted">
            {me.admin.username} · {me.admin.email}
          </span>
          <button className="button ghost" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </header>

      <main className="content">
        <section className="stats">
          <Stat label="Active now" value={data?.stats.active} tone="green" />
          <Stat label="From WhatsApp" value={data?.stats.whatsapp} />
          <Stat label="From the simulator" value={data?.stats.simulator} />
          <Stat label="All conversations" value={data?.stats.total} />
        </section>

        <section className="card">
          <div className="toolbar">
            <label className="control search">
              <span>Search</span>
              <input
                type="search"
                placeholder="2348012345678 or Ada"
                value={filters.search}
                onChange={(e) => update({ search: e.target.value })}
                maxLength={100}
              />
            </label>
            <label className="control">
              <span>Source</span>
              <select
                value={filters.source}
                onChange={(e) =>
                  update({ source: e.target.value as Filters["source"] })
                }
              >
                <option value="">All sources</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="simulator">Simulator</option>
              </select>
            </label>
            <label className="control">
              <span>Status</span>
              <select
                value={filters.status}
                onChange={(e) =>
                  update({ status: e.target.value as Filters["status"] })
                }
              >
                <option value="">Any status</option>
                <option value="active">Active</option>
                <option value="expired">Expired</option>
                <option value="ended">Ended</option>
              </select>
            </label>
            <span className="muted refresh">Refreshes every 5 s</span>
          </div>

          {error && <Problem text={error} onRetry={refresh} />}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Name</th>
                  <th>Source</th>
                  <th>Status</th>
                  <th>Step</th>
                  <th>Onboarded</th>
                  <th className="num">Messages</th>
                  <th>Last activity</th>
                </tr>
              </thead>
              <tbody>
                {data?.sessions.map((s) => (
                  <tr key={s.waId} onClick={() => setSelected(s.waId)}>
                    <td data-label="Number">
                      <button className="row-link mono">+{s.waId}</button>
                    </td>
                    <td data-label="Name">
                      {s.profileName ?? <span className="muted">—</span>}
                    </td>
                    <td data-label="Source">
                      <SourceBadge source={s.source} />
                    </td>
                    <td data-label="Status">
                      <span className={`badge status-${s.status}`}>
                        {s.status}
                      </span>
                    </td>
                    <td data-label="Step">{stepName(s.step)}</td>
                    <td data-label="Onboarded">{s.onboarded ? "Yes" : "No"}</td>
                    <td data-label="Messages" className="num">
                      {s.messageCount}
                    </td>
                    <td data-label="Last activity" title={s.lastActivityAt}>
                      {ago(s.lastActivityAt)}
                    </td>
                  </tr>
                ))}
                {!data &&
                  !error &&
                  Array.from({ length: 6 }, (_, i) => (
                    <tr key={i} className="placeholder" aria-hidden="true">
                      {Array.from({ length: 8 }, (_, cell) => (
                        <td key={cell}>
                          <span className="skeleton" />
                        </td>
                      ))}
                    </tr>
                  ))}
                {data && data.sessions.length === 0 && (
                  <tr className="placeholder">
                    <td colSpan={8} className="empty">
                      {filtered ? (
                        <>
                          <p>No conversations match these filters.</p>
                          <button
                            className="button ghost"
                            onClick={() =>
                              update({ source: "", status: "", search: "" })
                            }
                          >
                            Clear filters
                          </button>
                        </>
                      ) : (
                        <p>
                          No conversations yet. Each number that messages the
                          bot appears here.
                        </p>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="pager">
            <button
              className="button ghost"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              ← Previous
            </button>
            <span className="muted">
              Page {page} of {pages} · {data?.total ?? 0} conversations
            </span>
            <button
              className="button ghost"
              disabled={page >= pages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next →
            </button>
          </div>
        </section>
      </main>

      {selected && (
        <SessionDrawer
          key={selected}
          waId={selected}
          onClose={closeDrawer}
          onChanged={refresh}
          onSignedOut={onSignedOut}
        />
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number | undefined;
  tone?: "green";
}) {
  return (
    <div className={`card stat ${tone ?? ""}`}>
      <span className="muted">{label}</span>
      <strong>
        {value?.toLocaleString() ?? <span className="skeleton" />}
      </strong>
    </div>
  );
}

/* ----------------------------------------------------------------- detail */

function SessionDrawer({
  waId,
  onClose,
  onChanged,
  onSignedOut,
}: {
  waId: string;
  onClose: () => void;
  onChanged: () => void;
  onSignedOut: () => void;
}) {
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"reset" | "clear" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await adminApi.get("/admin/api/sessions/:waId", {
        params: { waId },
      });
      if (r.ok) {
        setDetail(r.data);
        setError(null);
      } else if (r.status === 401) onSignedOut();
      else
        setError(
          problemText(r.error, `Couldn't load the session (${r.status}).`),
        );
    } catch {
      setError(UNREACHABLE);
    }
  }, [waId, onSignedOut]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5_000);
    return () => clearInterval(timer);
  }, [load]);

  async function done(message: string): Promise<null> {
    setNotice(message);
    onChanged();
    await load();
    return null;
  }

  async function reset(): Promise<string | null> {
    try {
      const r = await adminApi.post("/admin/api/sessions/:waId/reset", {
        params: { waId },
      });
      if (!r.ok) return problemText(r.error, `Reset failed (${r.status}).`);
      return await done(
        r.data.wasLive
          ? "Session reset. Their next message starts from the welcome."
          : "There was no live session; it is marked ended.",
      );
    } catch {
      return UNREACHABLE;
    }
  }

  async function clearUser(): Promise<string | null> {
    try {
      const r = await adminApi.delete("/admin/api/users/:waId", {
        params: { waId },
      });
      if (!r.ok)
        return problemText(
          r.error,
          `Couldn't clear the user record (${r.status}).`,
        );
      return await done(
        "User record cleared. Their next message starts onboarding.",
      );
    } catch {
      return UNREACHABLE;
    }
  }

  const s = detail?.session;
  const user = detail?.user;
  return (
    <>
      <Dialog className="drawer" label={`Session +${waId}`} onClosed={onClose}>
        {(close) => (
          <>
            <header className="drawer-head">
              <div>
                <h2 className="mono">+{waId}</h2>
                {s && (
                  <p className="muted">
                    {s.profileName ?? "No profile name"}{" "}
                    <SourceBadge source={s.source} />{" "}
                    <span className={`badge status-${s.status}`}>
                      {s.status}
                    </span>
                  </p>
                )}
              </div>
              <button
                className="button ghost"
                onClick={close}
                aria-label="Close"
              >
                ✕
              </button>
            </header>

            {error && <Problem text={error} onRetry={() => void load()} />}
            {notice && (
              <p className="notice" role="status">
                {notice}
              </p>
            )}
            {!detail && !error && <DrawerSkeleton />}

            {detail && s && (
              <>
                <section className="facts">
                  <Fact label="Step" value={stepName(s.step)} />
                  <Fact label="Started" value={formatTime(s.startedAt)} />
                  <Fact
                    label="Last activity"
                    value={formatTime(s.lastActivityAt)}
                  />
                  <Fact
                    label="Expires"
                    value={s.expiresAt ? formatTime(s.expiresAt) : "—"}
                  />
                  <Fact label="Messages" value={String(s.messageCount)} />
                  <Fact
                    label="Business number id"
                    value={s.phoneNumberId ?? "— (simulator)"}
                    mono
                  />
                  {s.endedAt && (
                    <Fact
                      label="Ended"
                      value={`${formatTime(s.endedAt)} · ${s.endReason ?? ""}`}
                    />
                  )}
                </section>

                <div className="actions">
                  <button
                    className="button danger-outline"
                    onClick={() => setConfirming("reset")}
                    disabled={s.status !== "active"}
                  >
                    Reset session
                  </button>
                </div>

                <h3>Live state</h3>
                {detail.state ? (
                  <pre className="json">
                    {JSON.stringify(detail.state, null, 2)}
                  </pre>
                ) : (
                  <p className="muted">No live session.</p>
                )}

                <h3>Account</h3>
                {user ? (
                  <>
                    <section className="facts">
                      <Fact label="Name" value={user.name ?? "—"} />
                      <Fact label="BVN" value={user.bvn} mono />
                      <Fact label="Date of birth" value={user.dateOfBirth} />
                      <Fact
                        label="Wallet"
                        value={naira(user.walletBalanceKobo)}
                      />
                      <Fact
                        label="Holdings"
                        value={
                          user.holdings
                            .map((h) => `${h.title}: ${naira(h.balanceKobo)}`)
                            .join("\n") || "—"
                        }
                      />
                      <Fact
                        label="Onboarded"
                        value={formatTime(user.createdAt)}
                      />
                    </section>
                    {user.isDummy && (
                      <div className="actions">
                        <button
                          className="button danger-outline"
                          onClick={() => setConfirming("clear")}
                        >
                          Clear user record
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="muted">
                    No user record. One is created when they finish onboarding.
                  </p>
                )}

                <h3>Messages</h3>
                <ol className="events">
                  {detail.events.map((e) => (
                    <li key={e.id} className={`event ${e.direction}`}>
                      <div className="event-meta">
                        <span>
                          {e.direction === "in"
                            ? e.kind === "flow"
                              ? "User · form"
                              : "User"
                            : `Bot · ${e.kind}`}
                        </span>
                        <span>
                          {e.stepBefore ? stepName(e.stepBefore) : "Start"} →{" "}
                          {e.stepAfter ? stepName(e.stepAfter) : "End"}
                        </span>
                        <span>{formatTime(e.at)}</span>
                      </div>
                      <div className="event-text">
                        {e.text || <span className="muted">(empty)</span>}
                        {e.choiceId && (
                          <span className="choice mono"> [{e.choiceId}]</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </>
        )}
      </Dialog>

      {confirming === "reset" && (
        <ConfirmDialog
          title="Reset this session?"
          confirm="Reset session"
          busy="Resetting…"
          cancel="Cancel"
          run={reset}
          onClosed={() => setConfirming(null)}
        >
          <p>
            This ends the conversation now. Their account isn't affected, and
            their next message starts from the welcome.
          </p>
        </ConfirmDialog>
      )}
      {confirming === "clear" && (
        <ConfirmDialog
          title="Clear this user record?"
          confirm="Clear user record"
          busy="Clearing…"
          cancel="Cancel"
          run={clearUser}
          onClosed={() => setConfirming(null)}
        >
          <p>
            This permanently deletes the InvestNow account of{" "}
            <strong>+{waId}</strong>: their details and PIN, wallet, investments
            and transaction history. You can't undo it.
          </p>
          <p>
            Their next message starts onboarding again. The message log stays
            here.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

function DrawerSkeleton() {
  return (
    <section className="facts" aria-label="Loading the session">
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} className="fact">
          <span className="skeleton short" />
          <span className="skeleton" />
        </div>
      ))}
    </section>
  );
}

function Problem({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className="alert" role="alert">
      <span>{text}</span>
      <button className="button ghost" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

function SourceBadge({ source }: { source: SessionSummary["source"] }) {
  return (
    <span className={`badge source-${source}`}>
      {source === "whatsapp" ? "WhatsApp" : "Simulator"}
    </span>
  );
}

function Fact({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="fact">
      <span className="muted">{label}</span>
      <span className={mono ? "mono" : ""}>{value}</span>
    </div>
  );
}

/* ---------------------------------------------------------------- helpers */

const NAIRA = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
});
const naira = (kobo: number) => NAIRA.format(kobo / 100);
/** A state machine step in words: "ask_bvn" is "Ask BVN". */
function stepName(step: string | null): string {
  if (!step) return "—";
  const words = step
    .replaceAll("_", " ")
    .replace(/\bdob\b/, "date of birth")
    .replace(/\b(bvn|pin)\b/g, (w) => w.toUpperCase());
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const UNREACHABLE =
  "Couldn't reach the server. Check your connection and try again.";

const formatTime = (iso: string) => new Date(iso).toLocaleString();

function ago(iso: string): string {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return `${Math.max(0, s)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
}

export type { SessionSummary };
