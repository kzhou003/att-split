// att-split local server: serves the built UI from dist/, the API under /api, and the OCR engine
// files under /vendor (so screenshot recognition works offline). Listens on 127.0.0.1 only.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { handle, DATA_DIR } from "./api.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 5180);

// OCR assets, served from node_modules so nothing is fetched from a CDN
const VENDOR = {
  "/vendor/tesseract/": path.join(ROOT, "node_modules/tesseract.js/dist"),
  "/vendor/tesseract-core/": path.join(ROOT, "node_modules/tesseract.js-core"),
  "/vendor/tessdata/": path.join(ROOT, "node_modules/@tesseract.js-data/eng/4.0.0_best_int"),
};
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".gz": "application/gzip",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".map": "application/json",
};

async function serveFile(res, file, fallback) {
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream", "cache-control": "no-cache" });
    res.end(data);
  } catch {
    if (fallback) return serveFile(res, fallback);
    res.writeHead(404).end("not found");
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);

  // refuse requests that did not come from this machine's browser (DNS rebinding guard)
  const host = (req.headers.host || "").split(":")[0];
  if (!["127.0.0.1", "localhost"].includes(host)) return res.writeHead(403).end("forbidden");

  if (url.pathname.startsWith("/api/")) {
    const request = new Request(url, {
      method: req.method,
      headers: req.headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : Readable.toWeb(req),
      duplex: "half",
    });
    const response = await handle(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
    return;
  }

  for (const [prefix, dir] of Object.entries(VENDOR)) {
    if (url.pathname.startsWith(prefix)) {
      const file = path.resolve(dir, decodeURIComponent(url.pathname.slice(prefix.length)));
      if (!file.startsWith(dir + path.sep)) return res.writeHead(400).end();
      return serveFile(res, file);
    }
  }

  const dist = path.join(ROOT, "dist");
  const file = path.resolve(dist, "." + decodeURIComponent(url.pathname));
  if (!file.startsWith(dist)) return res.writeHead(400).end();
  const isDir = url.pathname.endsWith("/");
  return serveFile(res, isDir ? path.join(file, "index.html") : file, path.join(dist, "index.html"));
});

server.listen(PORT, HOST, () => {
  console.log(`att-split running at http://localhost:${PORT}  (data: ${DATA_DIR})`);
});
