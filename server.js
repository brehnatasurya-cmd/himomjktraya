const http = require("http");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const { randomUUID } = require("crypto");

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const MESSAGES_FILE = path.join(DATA_DIR, "messages.json");
const MAX_BODY_SIZE = 100 * 1024;
const RATE_LIMIT_WINDOW = 60_000;
const RATE_LIMIT_MAX = 5;
const rateLimits = new Map();
let messageWrite = Promise.resolve();

const news = [
  { date: "23 Mei 2026", title: "Rapat Koordinasi", image: "Rakoor.png", alt: "Rapat koordinasi HIMO", text: "HIMO Mojokerto Raya menjalankan rapat koordinasi pertama periode 2026–2027 untuk menyelaraskan gagasan, agenda, dan kolaborasi." },
  { date: "24 Maret 2026", title: "HIMO Bersinar", image: "Bersinar.png", alt: "Kegiatan HIMO Bersinar", text: "Program bakti sosial untuk menumbuhkan kepedulian pelajar terhadap masyarakat sekitar." },
  { date: "23 Mei 2026", title: "HIMO Clean Up Day", image: "IMG_4010.jpg", alt: "HIMO Clean Up Day", text: "Aksi kerja bakti sebagai wujud generasi muda yang peduli terhadap lingkungan sekitar." }
];

const stats = { members: 48, departments: 7, programs: 21, period: "2026/2027" };
const mimeTypes = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webp": "image/webp" };
const privateRootFiles = new Set(["server.js", "package.json", "package-lock.json", "README.md"]);
const privateRootDirectories = new Set([".git", "data", "node_modules", "test"]);

function send(res, status, body, type = "application/json; charset=utf-8", method = "GET") {
  const payload = Buffer.isBuffer(body) || typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": type,
    "Content-Length": Buffer.byteLength(payload),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "geolocation=(), microphone=(), camera=()"
  });
  res.end(method === "HEAD" ? undefined : payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const fail = (error) => {
      if (!done) {
        done = true;
        reject(error);
      }
    };

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_SIZE) {
        fail(new Error("Payload terlalu besar."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!done) {
        done = true;
        resolve(Buffer.concat(chunks).toString("utf8"));
      }
    });
    req.on("error", fail);
  });
}

function clean(value, maxLength) {
  return typeof value === "string" ? value.replace(/[<>]/g, "").trim().slice(0, maxLength) : "";
}

function isRateLimited(ip) {
  const now = Date.now();
  const attempts = (rateLimits.get(ip) || []).filter((time) => now - time < RATE_LIMIT_WINDOW);
  attempts.push(now);
  rateLimits.set(ip, attempts);
  return attempts.length > RATE_LIMIT_MAX;
}

async function saveMessage(message) {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  let messages = [];
  try {
    const contents = await fsp.readFile(MESSAGES_FILE, "utf8");
    messages = JSON.parse(contents);
    if (!Array.isArray(messages)) throw new Error("Format penyimpanan pesan tidak valid.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  messages.push(message);
  const tempFile = path.join(DATA_DIR, `.messages-${process.pid}-${randomUUID()}.tmp`);
  await fsp.writeFile(tempFile, JSON.stringify(messages, null, 2), "utf8");
  await fsp.rename(tempFile, MESSAGES_FILE);
}

function enqueueMessage(message) {
  const operation = messageWrite.then(() => saveMessage(message));
  messageWrite = operation.catch(() => {});
  return operation;
}

function getStaticPath(pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const requested = decodedPath === "/" ? "index.html" : decodedPath.replace(/^[/\\]+/, "");
  const filePath = path.resolve(ROOT, requested);
  const relativePath = path.relative(ROOT, filePath);
  const extension = path.extname(filePath).toLowerCase();
  const rootDirectory = relativePath.split(path.sep)[0];
  if (relativePath.startsWith("..") || path.isAbsolute(relativePath) || filePath.startsWith(DATA_DIR + path.sep) || privateRootFiles.has(relativePath) || privateRootDirectories.has(rootDirectory) || !mimeTypes[extension]) return null;
  return filePath;
}

function createServer() {
  return http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    } catch {
      return send(res, 400, { message: "Permintaan tidak valid." }, undefined, req.method);
    }

    if (req.method === "GET" && url.pathname === "/api/news") return send(res, 200, news, undefined, req.method);
    if (req.method === "GET" && url.pathname === "/api/stats") return send(res, 200, stats, undefined, req.method);

    if (req.method === "POST" && url.pathname === "/api/messages") {
      const ip = req.socket.remoteAddress || "unknown";
      if (isRateLimited(ip)) return send(res, 429, { message: "Terlalu banyak permintaan. Coba lagi satu menit lagi." }, undefined, req.method);
      try {
        if (!req.headers["content-type"]?.toLowerCase().startsWith("application/json")) {
          return send(res, 415, { message: "Gunakan Content-Type application/json." }, undefined, req.method);
        }
        const payload = JSON.parse(await readBody(req));
        const message = { id: randomUUID(), name: clean(payload.name, 80), email: clean(payload.email, 120), subject: clean(payload.subject, 120), message: clean(payload.message, 2000), receivedAt: new Date().toISOString() };
        if (message.name.length < 2 || !/^\S+@\S+\.\S+$/.test(message.email) || message.message.length < 10) {
          return send(res, 400, { message: "Mohon isi nama, email yang valid, dan pesan minimal 10 karakter." }, undefined, req.method);
        }
        await enqueueMessage(message);
        return send(res, 201, { message: "Pesan Anda telah diterima. Terima kasih!" }, undefined, req.method);
      } catch (error) {
        const message = error.message === "Payload terlalu besar." ? error.message : "Data pesan tidak dapat diproses.";
        return send(res, 400, { message }, undefined, req.method);
      }
    }

    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { message: "Method tidak diizinkan." }, undefined, req.method);
    const filePath = getStaticPath(url.pathname);
    if (!filePath) return send(res, 403, { message: "Akses ditolak." }, undefined, req.method);
    fs.readFile(filePath, (error, data) => {
      if (error) return send(res, 404, { message: "Halaman tidak ditemukan." }, undefined, req.method);
      return send(res, 200, data, mimeTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream", req.method);
    });
  });
}

if (require.main === module) {
  createServer().listen(PORT, () => console.log(`HIMO website berjalan di http://localhost:${PORT}`));
}

module.exports = { createServer, getStaticPath };
