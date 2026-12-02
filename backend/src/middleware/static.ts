import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import express, { Router } from "express";

export const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";
export const NO_CACHE = "no-cache";
const SHORT_CACHE = "public, max-age=3600";

export interface Spa {
  dir: string;
  /** index.html, read once at startup (redeploy = restart). */
  indexHtml: Buffer;
  /** CSP source expressions ('sha256-...') for the inline <script>s in index.html. */
  inlineScriptHashes: string[];
}

/** 'sha256-<base64>' of every inline (no src) <script> body, exactly as served. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = m[1] ?? "";
    const body = m[2] ?? "";
    if (/\bsrc\s*=/i.test(attrs) || body.length === 0) continue;
    hashes.push(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
  return hashes;
}

/** Load the built SPA; throws a clear error when the build is missing. */
export function loadSpa(dir: string): Spa {
  const indexPath = join(dir, "index.html");
  if (!existsSync(indexPath)) {
    throw new Error(
      `SERVE_STATIC is on but ${indexPath} does not exist: build the frontend (npm run build) or set STATIC_DIR / SERVE_STATIC=0`,
    );
  }
  const indexHtml = readFileSync(indexPath);
  return { dir, indexHtml, inlineScriptHashes: inlineScriptHashes(indexHtml.toString("utf8")) };
}

/** Paths that are API/realtime, never the SPA. */
const NOT_SPA = /^\/(api|socket\.io)(\/|$)/;
/** Paths that name a file: a miss is a real 404, not the SPA shell (avoids HTML served as JS). */
const FILE_LIKE = /^\/assets\/|\.(js|mjs|css|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|txt|json|webmanifest|xml|wasm|mp4|webm)$/i;

/**
 * Serves the built frontend:
 * - /assets/* (content-hashed by Vite): 1 year, immutable
 * - index.html and the SPA fallback: no-cache (always revalidated, so a deploy is picked up)
 * - other root files (favicon...): 1 hour
 * - any other GET/HEAD that is not /api or /socket.io and accepts HTML: index.html (client routing)
 * Mount after the API routers and before the JSON 404 handler.
 */
export function createSpaRouter(spa: Spa): Router {
  const router = Router();
  router.use(
    express.static(spa.dir, {
      index: false,
      redirect: false,
      setHeaders(res, filePath) {
        const rel = relative(spa.dir, filePath).split(sep).join("/");
        if (rel.startsWith("assets/")) res.setHeader("Cache-Control", IMMUTABLE_CACHE);
        else if (rel.endsWith(".html")) res.setHeader("Cache-Control", NO_CACHE);
        else res.setHeader("Cache-Control", SHORT_CACHE);
      },
    }),
  );
  router.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (NOT_SPA.test(req.path)) return next();
    if (FILE_LIKE.test(req.path)) {
      res.status(404).setHeader("Cache-Control", NO_CACHE);
      res.type("text/plain").send("Not found");
      return;
    }
    if (!req.accepts("html")) return next();
    res.setHeader("Cache-Control", NO_CACHE);
    res.type("html").send(spa.indexHtml);
  });
  return router;
}
