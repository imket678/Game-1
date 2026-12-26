import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { z } from "zod";
import { demo } from "./lib/demo.js";
import { identify } from "./lib/identify.js";
import { findSales } from "./lib/sales.js";

const PUBLIC = new URL("./public/", import.meta.url);
const FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/pricing.js": ["pricing.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
  "/icon.svg": ["icon.svg", "image/svg+xml"],
  "/icon.png": ["icon.png", "image/png"],
};
const MAX_BODY = 8 * 1024 * 1024;

const words = z.array(z.string().trim().min(1).max(60)).max(20).default([]);
const PriceRequest = z.object({
  search_query: z.string().trim().min(2).max(200),
  category: z.enum(["tcg", "sports", "other"]).default("other"),
  number: z.string().max(30).nullable().default(null),
  must_include: words,
  must_exclude: words,
  slab: z.object({ grader: z.string().max(20) }).nullable().default(null),
});
const PhotoRequest = z.object({
  mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: z.string().min(100).regex(/^[A-Za-z0-9+/]+=*$/),
});

const hash = (s) => createHash("sha256").update(s).digest();
const allowed = (req) => {
  const code = process.env.APP_PASSCODE;
  if (!code) return true;
  let given = "";
  try {
    given = decodeURIComponent(req.headers["x-passcode"] ?? "");
  } catch {}
  return timingSafeEqual(hash(code), hash(given));
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJson(req, schema) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, "That photo is too large.");
    chunks.push(c);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Bad request.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, "Bad request.");
  return parsed.data;
}

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

async function api(req, res, path) {
  if (path === "/api/status" && req.method === "GET") {
    return send(res, 200, {
      identify: Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
      prices: Boolean(process.env.COMPSAPI_API_KEY),
      passcode: Boolean(process.env.APP_PASSCODE),
    });
  }
  if (path === "/api/demo" && req.method === "GET") return send(res, 200, demo());
  if (req.method !== "POST") throw new HttpError(404, "Not found.");
  if (!allowed(req)) {
    await new Promise((r) => setTimeout(r, 700)); // slow down guessing
    throw new HttpError(401, "Wrong passcode.");
  }
  if (path === "/api/identify") return send(res, 200, await identify(await readJson(req, PhotoRequest)));
  if (path === "/api/prices") {
    if (!process.env.COMPSAPI_API_KEY) throw new HttpError(503, "Add COMPSAPI_API_KEY to look up sold prices.");
    return send(res, 200, await findSales(await readJson(req, PriceRequest)));
  }
  throw new HttpError(404, "Not found.");
}

export const server = createServer(async (req, res) => {
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  res.setHeader("content-security-policy", "default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'");
  try {
    const { pathname } = new URL(req.url, "http://localhost");
    if (pathname.startsWith("/api/")) return await api(req, res, pathname);
    const file = FILES[pathname];
    if (!file) throw new HttpError(404, "Not found.");
    const body = await readFile(new URL(file[0], PUBLIC));
    res.writeHead(200, { "content-type": file[1], "cache-control": "no-cache" });
    res.end(body);
  } catch (err) {
    if (!err.status) console.error(err);
    if (!res.headersSent) send(res, err.status ?? 500, { error: err.status ? err.message : "Something went wrong on the server." });
  }
});

if (import.meta.main ?? process.argv[1]?.endsWith("server.js")) {
  if (process.env.NODE_ENV === "production" && !process.env.APP_PASSCODE) {
    console.error("Set APP_PASSCODE before putting this on the internet: without it, strangers can spend your API quota.");
    process.exit(1);
  }
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, () => {
    console.log(`On this computer: http://localhost:${port}`);
    for (const a of Object.values(networkInterfaces()).flat()) {
      if (a.family === "IPv4" && !a.internal) console.log(`On your phone (same Wi-Fi): http://${a.address}:${port}`);
    }
  });
}
