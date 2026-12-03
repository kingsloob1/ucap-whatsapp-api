import { afterEach, describe, expect, test } from "bun:test";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { clientIp, trustedHops } from "../src/security/client-ip";
import type { ClientIpConfig } from "../src/security/security.interface";

let server: BunHttpAdapter | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

/** What a server with these settings, as main.ts sets it up, sees of a real request with these headers. */
async function seen(
  config: ClientIpConfig,
  headers: Record<string, string>,
): Promise<{ ip: string; secure: boolean }> {
  await server?.close();
  server = new BunHttpAdapter(0, { trustProxy: trustedHops(config) });
  server.get("/", (req, res) => {
    res.json({ ip: clientIp(req, config), secure: req.secure });
  });
  const { url } = await server.listen(0, "127.0.0.1");
  const res = await fetch(url, { headers });
  return (await res.json()) as { ip: string; secure: boolean };
}

const PEER = "127.0.0.1";
const RAILWAY = { trustedProxies: 0, clientIpHeader: "x-real-ip" };
const hops = (trustedProxies: number) => ({
  trustedProxies,
  clientIpHeader: "",
});

describe("clientIp", () => {
  test("reads the configured header, ahead of the forwarded chain", async () => {
    expect(
      await seen(RAILWAY, {
        "x-real-ip": "102.90.124.174",
        "x-forwarded-for": "102.90.124.174, 152.233.76.10",
        "x-forwarded-proto": "https",
      }),
    ).toEqual({ ip: "102.90.124.174", secure: true });
    expect((await seen(RAILWAY, { "x-real-ip": "2001:db8::1" })).ip).toBe(
      "2001:db8::1",
    );
  });

  test("falls back to the chain when the header is missing or not one address", async () => {
    const chain = { "x-forwarded-for": "198.51.100.9, 152.233.76.10" };
    expect((await seen(RAILWAY, chain)).ip).toBe("152.233.76.10");
    for (const bad of ["not-an-ip", "1.2.3.4, 5.6.7.8", "999.1.1.1"])
      expect((await seen(RAILWAY, { ...chain, "x-real-ip": bad })).ip).toBe(
        "152.233.76.10",
      );
  });

  test("counts trusted proxies from the right of the chain", async () => {
    const chain = {
      "x-forwarded-for": "203.0.113.5, 198.51.100.1, 192.0.2.10",
    };
    expect((await seen(hops(1), chain)).ip).toBe("192.0.2.10");
    expect((await seen(hops(2), chain)).ip).toBe("198.51.100.1");
    expect((await seen(hops(9), chain)).ip).toBe("203.0.113.5");
  });

  test("with neither setting, believes no header a caller could send", async () => {
    expect(
      await seen(hops(0), {
        "x-real-ip": "203.0.113.66",
        "x-forwarded-for": "198.51.100.9",
        "x-forwarded-proto": "https",
      }),
    ).toEqual({ ip: PEER, secure: false });
  });
});
