import {
  existsSync,
  mkdirSync,
  unlinkSync,
  writeFileSync,
  readFileSync,
} from "fs";
import { join, extname } from "path";
import { randomUUID } from "crypto";

// ─── CONFIG ──────────────────────────────────────────────────────────────────
const PORT = 3000;
const UPLOAD_DIR = "./uploads";
const WWW_DIR = "./www";
const DB_PATH = "./db.json";
const MAX_SIZE_MB = 100;
const MAX_SIZE_BYTES = MAX_SIZE_MB * 1024 * 1024;
const MIN_EXPIRE_MINUTES = 5;
const MAX_EXPIRE_MINUTES = 120;
const DEFAULT_EXPIRE_MINUTES = 30;
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

const ALLOWED_TYPES = [
  ".zip",
  ".rar",
  ".7z",

  ".jpeg",
  ".jpg",
  ".png",
  ".gif",
  ".webp",

  ".mp4",

  ".mp3",
  ".wav",
  ".ogg",
  ".weba",
  ".aac",
  ".flac",
  ".m4a",

  ".txt", // ← new
] as const;

const ALLOWED_MIME = [
  "application/zip",
  "application/x-zip-compressed",

  "application/x-rar-compressed",
  "application/vnd.rar",

  "application/x-7z-compressed",

  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",

  "video/mp4",

  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/webm",
  "audio/aac",
  "audio/flac",
  "audio/mp4",

  "text/plain", // ← new
] as const;

// ─────────────────────────────────────────────────────────────────────────────

const MIME_MAP: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",

  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",

  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",

  ".zip": "application/zip",
  ".rar": "application/x-rar-compressed",
  ".7z": "application/x-7z-compressed",

  ".mp4": "video/mp4",

  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".weba": "audio/webm",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",

  ".txt": "text/plain; charset=utf-8", // ← new
};

interface FileRecord {
  id: string; // 5-digit numeric string
  deleteId: string; // 5-digit numeric string
  originalName: string;
  storedName: string;
  mimeType: string;
  size: number;
  uploadedAt: number;
  expiresAt: number;
  isText?: boolean; // ← new: flag for text pastes
}

type DB = Record<string, FileRecord>;

if (!existsSync(UPLOAD_DIR)) mkdirSync(UPLOAD_DIR, { recursive: true });
if (!existsSync(WWW_DIR)) mkdirSync(WWW_DIR, { recursive: true });

// ─── ID helpers ───────────────────────────────────────────────────────────────

function generateNumericId(db: DB, digits: number): string {
  const min = Math.pow(10, digits - 1);
  const max = Math.pow(10, digits) - min;
  let id: string;
  let attempts = 0;
  do {
    id = String(Math.floor(min + Math.random() * max));
    attempts++;
    if (attempts > 100000) throw new Error("ID space exhausted");
  } while (db[id] !== undefined);
  return id;
}

function generateDeleteId(): string {
  // UUID-based delete token — long and unguessable
  return randomUUID();
}

// ─────────────────────────────────────────────────────────────────────────────

function loadDB(): DB {
  try {
    return JSON.parse(readFileSync(DB_PATH, "utf-8"));
  } catch {
    return {};
  }
}

function saveDB(db: DB) {
  writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function cleanupExpired() {
  const db = loadDB();
  const now = Date.now();
  let deleted = 0;
  for (const [id, record] of Object.entries(db)) {
    if (record.expiresAt <= now) {
      try {
        unlinkSync(join(UPLOAD_DIR, record.storedName));
      } catch {}
      delete db[id];
      deleted++;
    }
  }
  if (deleted > 0) {
    saveDB(db);
    console.log(`[cleanup] Removed ${deleted} expired file(s)`);
  }
}

setInterval(cleanupExpired, CLEANUP_INTERVAL_MS);
cleanupExpired();

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

function getBase(req: Request, url: URL): string {
  const proto =
    req.headers.get("x-forwarded-proto") ??
    req.headers.get("cf-visitor")?.match(/"scheme":"(\w+)"/)?.[1] ??
    url.protocol.replace(":", "");
  const host =
    req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  return `${proto}://${host}`;
}

function contentDisposition(filename: string): string {
  const encoded = encodeURIComponent(filename);
  return `inline; filename*=UTF-8''${encoded}`;
}

async function serveStatic(asset: string): Promise<Response> {
  const safe = asset.replace(/\.\./g, "").replace(/^\/+/, "");
  const filePath = join(WWW_DIR, safe);
  const file = Bun.file(filePath);
  if (!(await file.exists())) return new Response("Not found", { status: 404 });
  const ext = extname(filePath).toLowerCase();
  const contentType = MIME_MAP[ext] ?? "application/octet-stream";
  return new Response(file, {
    headers: { "Content-Type": contentType, ...CORS_HEADERS },
  });
}

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    if (method === "OPTIONS")
      return new Response(null, { status: 204, headers: CORS_HEADERS });

    // ── GET /config ──────────────────────────────────────────────────────────
    if (method === "GET" && path === "/config") {
      return json({
        maxSizeMb: MAX_SIZE_MB,
        allowedTypes: ALLOWED_TYPES,
        minExpireMinutes: MIN_EXPIRE_MINUTES,
        maxExpireMinutes: MAX_EXPIRE_MINUTES,
        defaultExpireMinutes: DEFAULT_EXPIRE_MINUTES,
      });
    }

    // ── GET / or /index.html ─────────────────────────────────────────────────
    if (method === "GET" && (path === "/" || path === "/index.html")) {
      return serveStatic("index.html");
    }

    // ── POST /upload ─────────────────────────────────────────────────────────
    if (method === "POST" && path === "/upload") {
      let formData: FormData;
      try {
        formData = await req.formData();
      } catch {
        return json({ error: "Invalid form data" }, 400);
      }

      const file = formData.get("file") as File | null;
      if (!file) return json({ error: "No file provided" }, 400);

      if (file.size > MAX_SIZE_BYTES)
        return json({ error: `File exceeds ${MAX_SIZE_MB}MB limit` }, 413);

      if (!ALLOWED_MIME.includes(file.type as (typeof ALLOWED_MIME)[number]))
        return json(
          {
            error: `File type not allowed. Allowed: ${ALLOWED_TYPES.join(", ")}`,
          },
          415,
        );

      const ext = "." + file.name.split(".").pop()?.toLowerCase();
      if (!ALLOWED_TYPES.includes(ext as (typeof ALLOWED_TYPES)[number]))
        return json({ error: "Extension not allowed" }, 415);

      const rawExpire =
        parseInt(formData.get("expireMinutes") as string) ||
        DEFAULT_EXPIRE_MINUTES;
      const expireMinutes = Math.min(
        MAX_EXPIRE_MINUTES,
        Math.max(MIN_EXPIRE_MINUTES, rawExpire),
      );

      const db = loadDB();
      const id = generateNumericId(db, 12);
      const deleteId = generateDeleteId();
      const storedName = `${randomUUID()}${ext}`;

      writeFileSync(
        join(UPLOAD_DIR, storedName),
        Buffer.from(await file.arrayBuffer()),
      );

      const now = Date.now();
      const record: FileRecord = {
        id,
        deleteId,
        originalName: file.name,
        storedName,
        mimeType: file.type,
        size: file.size,
        uploadedAt: now,
        expiresAt: now + expireMinutes * 60 * 1000,
      };

      db[id] = record;
      saveDB(db);

      const base = getBase(req, url);
      return json({
        downloadUrl: `${base}/file/${id}`,
        deleteUrl: `${base}/delete/${deleteId}`,
        fileName: file.name,
        size: file.size,
        expiresAt: record.expiresAt,
        expireMinutes,
      });
    }

    // ── POST /paste ─────────────────────────────────────────────────────────
    // Accepts JSON { text, expireMinutes, title? } and stores as .txt
    if (method === "POST" && path === "/paste") {
      let body: { text?: string; expireMinutes?: number };
      try {
        body = await req.json();
      } catch {
        return json({ error: "Invalid JSON body" }, 400);
      }

      const text = body.text ?? "";
      if (!text.trim()) return json({ error: "Text cannot be empty" }, 400);

      const textBytes = Buffer.from(text, "utf-8");
      if (textBytes.length > MAX_SIZE_BYTES)
        return json({ error: `Text exceeds ${MAX_SIZE_MB}MB limit` }, 413);

      const rawExpire = Number(body.expireMinutes) || DEFAULT_EXPIRE_MINUTES;
      const expireMinutes = Math.min(
        MAX_EXPIRE_MINUTES,
        Math.max(MIN_EXPIRE_MINUTES, rawExpire),
      );

      const originalName = `paste.txt`;
      const storedName = `${randomUUID()}.txt`;

      writeFileSync(join(UPLOAD_DIR, storedName), textBytes);

      const db = loadDB();
      const id = generateNumericId(db, 5);
      const deleteId = generateDeleteId();

      const now = Date.now();
      const record: FileRecord = {
        id,
        deleteId,
        originalName,
        storedName,
        mimeType: "text/plain; charset=utf-8",
        size: textBytes.length,
        uploadedAt: now,
        expiresAt: now + expireMinutes * 60 * 1000,
        isText: true,
      };

      db[id] = record;
      saveDB(db);

      const base = getBase(req, url);
      return json({
        downloadUrl: `${base}/file/${id}`,
        deleteUrl: `${base}/delete/${deleteId}`,
        fileName: originalName,
        size: textBytes.length,
        expiresAt: record.expiresAt,
        expireMinutes,
      });
    }

    // ── GET /file/:id ─────────────────────────────────────────────────────────
    const fileMatch = path.match(/^\/file\/(\d{5}|\d{12})$/);
    if (method === "GET" && fileMatch) {
      const db = loadDB();
      const record = db[fileMatch[1]];
      if (!record) return json({ error: "File not found" }, 404);
      if (record.expiresAt <= Date.now()) {
        try {
          unlinkSync(join(UPLOAD_DIR, record.storedName));
        } catch {}
        delete db[record.id];
        saveDB(db);
        return json({ error: "File has expired" }, 410);
      }
      const isText = record.mimeType.startsWith("text/plain");
      if (isText) {
        const raw = readFileSync(join(UPLOAD_DIR, record.storedName));
        const body = raw.toString("utf-8");
        return new Response(body, {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            ...CORS_HEADERS,
          },
        });
      }
      const file = Bun.file(join(UPLOAD_DIR, record.storedName));
      const contentType = record.mimeType.startsWith("text/plain")
        ? "text/plain; charset=utf-8"
        : record.mimeType;
      return new Response(file, {
        headers: {
          "Content-Type": contentType,
          "Content-Disposition": contentDisposition(record.originalName),
          "Content-Length": String(record.size),
          ...CORS_HEADERS,
        },
      });
    }

    // ── DELETE /delete/:deleteId ──────────────────────────────────────────────
    const deleteMatch = path.match(/^\/delete\/([a-f0-9-]{36})$/);
    if ((method === "DELETE" || method === "GET") && deleteMatch) {
      const db = loadDB();
      const record = Object.values(db).find(
        (r) => r.deleteId === deleteMatch[1],
      );
      if (!record) return json({ error: "Not found or already deleted" }, 404);
      try {
        unlinkSync(join(UPLOAD_DIR, record.storedName));
      } catch {}
      delete db[record.id];
      saveDB(db);
      return json({ message: "File deleted successfully" });
    }

    // ── Fallback: serve www/ ──────────────────────────────────────────────────
    if (method === "GET") return serveStatic(path);

    return json({ error: "Not found" }, 404);
  },
});

console.log(`🚀 Temp Upload server running on http://localhost:${PORT}`);
console.log(`📁 Static assets served from ${WWW_DIR} at /www/*`);
