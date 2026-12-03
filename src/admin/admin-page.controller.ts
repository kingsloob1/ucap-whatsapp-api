import { existsSync } from "node:fs";
import { join } from "node:path";
import type { BunResponse } from "@kingsleyweb/bun-common";
import { Describe } from "@kingsleyweb/bun-nest";
import { Controller, Get, Res } from "@nestjs/common";

/** Where `bun run ui:build` puts the admin UI; served under /admin/static. */
export const ADMIN_UI_DIR = join(import.meta.dir, "..", "..", "dist", "admin");

/** The admin UI's page: a single-page app, so every /admin page is the same shell. */
@Controller("admin")
@Describe({ hidden: true })
export class AdminPageController {
  @Get()
  page(@Res() res: BunResponse) {
    const file = join(ADMIN_UI_DIR, "admin.html");
    if (!existsSync(file)) {
      res
        .status(503)
        .type("text/plain")
        .send(
          "The admin UI isn't built yet: run `bun run ui:build`, or run the API in development (`bun run dev`), which serves it from source.",
        );
      return;
    }
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("referrer-policy", "no-referrer");
    res.sendFile(file);
  }
}
