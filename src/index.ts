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
const DB_PATH = "./uploads/db.json";
const FOLDERS_DB_PATH = "./uploads/folders.json";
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
  ".txt",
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
  "text/plain",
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
  ".txt": "text/plain; charset=utf-8",
};

interface FileRecord {
  id: string;
  deleteId: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  size: number;
  uploadedAt: number;
  expiresAt: number;
  isText?: boolean;
  folderId?: string; // optional folder assignment
}

interface FolderRecord {
  id: string; // short slug (a-z0-9-)
  accessId: string; // UUID — owner secret
  title?: string; // optional display title
  createdAt: number;
}

type DB = Record<string, FileRecord>;
type FoldersDB = Record<string, FolderRecord>; // keyed by folder id (slug)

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
  return randomUUID();
}

function sanitizeFolderName(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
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

function loadFoldersDB(): FoldersDB {
  try {
    return JSON.parse(readFileSync(FOLDERS_DB_PATH, "utf-8"));
  } catch {
    return {};
  }
}

function saveFoldersDB(db: FoldersDB) {
  writeFileSync(FOLDERS_DB_PATH, JSON.stringify(db, null, 2));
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
  const safe = asset.replace(/^\/+/, "");
  const filePath = join(WWW_DIR, safe);
  // Resolve both paths and ensure the result stays inside WWW_DIR
  const resolved = require("path").resolve(filePath);
  const root = require("path").resolve(WWW_DIR);
  if (!resolved.startsWith(root + require("path").sep) && resolved !== root) {
    return new Response("Forbidden", { status: 403 });
  }
  const file = Bun.file(resolved);
  if (!(await file.exists())) return new Response("Not found", { status: 404 });
  const ext = extname(resolved).toLowerCase();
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

    // ── GET /d/:folderName — folder view ─────────────────────────────────────
    const folderViewMatch = path.match(/^\/d\/([a-z0-9-]+)$/);
    if (method === "GET" && folderViewMatch) {
      // serve index.html — client-side routing handles rendering
      return serveStatic("index.html");
    }

    // ── GET /api/folder/:name — get folder info + files ──────────────────────
    const folderApiMatch = path.match(/^\/api\/folder\/([a-z0-9-]+)$/);
    if (method === "GET" && folderApiMatch) {
      const name = folderApiMatch[1];
      const folders = loadFoldersDB();
      const folder = folders[name];
      if (!folder) return json({ error: "Folder not found" }, 404);

      const db = loadDB();
      const now = Date.now();
      const files = Object.values(db)
        .filter((r) => r.folderId === folder.id && r.expiresAt > now)
        .map((r) => ({
          id: r.id,
          originalName: r.originalName,
          mimeType: r.mimeType,
          size: r.size,
          uploadedAt: r.uploadedAt,
          expiresAt: r.expiresAt,
          // deleteId intentionally omitted — never expose to public folder view
        }))
        .sort((a, b) => b.uploadedAt - a.uploadedAt);

      return json({
        id: folder.id,
        name: folder.id,
        title: folder.title ?? folder.id,
        createdAt: folder.createdAt,
        files,
      });
    }

    // ── POST /api/folder — create folder ─────────────────────────────────────
    if (method === "POST" && path === "/api/folder") {
      let body: { name?: string; title?: string; accessId?: string };
      try {
        body = await req.json();
      } catch {
        return json({ error: "Invalid JSON" }, 400);
      }

      const rawName = body.name ?? "";
      const name = sanitizeFolderName(rawName);
      if (!name || name.length < 2)
        return json(
          { error: "Folder name must be at least 2 characters (a-z, 0-9, -)." },
          400,
        );
      if (name.length > 40)
        return json({ error: "Folder name too long (max 40 chars)." }, 400);

      const folders = loadFoldersDB();

      // If folder exists, check if they have the access_id
      if (folders[name]) {
        const existing = folders[name];
        if (body.accessId && existing.accessId === body.accessId) {
          // They own it — return existing
          return json({
            id: existing.id,
            name: existing.id,
            title: existing.title ?? existing.id,
            accessId: existing.accessId,
            createdAt: existing.createdAt,
          });
        }
        return json({ error: "Folder name already taken." }, 409);
      }

      const accessId = randomUUID();
      const record: FolderRecord = {
        id: name,
        accessId,
        title: body.title?.trim() || undefined,
        createdAt: Date.now(),
      };
      folders[name] = record;
      saveFoldersDB(folders);

      return json({
        id: name,
        name,
        title: record.title ?? name,
        accessId,
        createdAt: record.createdAt,
      });
    }

    // ── DELETE /api/folder/:name/file/:fileId — owner deletes a file ────────
    const folderFileDeleteMatch = path.match(
      /^\/api\/folder\/([a-z0-9-]+)\/file\/(\d+)$/,
    );
    if (method === "DELETE" && folderFileDeleteMatch) {
      const [, folderName, fileId] = folderFileDeleteMatch;
      const accessId = req.headers.get("x-access-id");
      if (!accessId) return json({ error: "accessId required" }, 401);

      const folders = loadFoldersDB();
      const folder = folders[folderName];
      if (!folder) return json({ error: "Folder not found" }, 404);
      if (folder.accessId !== accessId)
        return json({ error: "Forbidden" }, 403);

      const db = loadDB();
      const record = db[fileId];
      if (!record) return json({ error: "File not found" }, 404);
      if (record.folderId !== folder.id)
        return json({ error: "File does not belong to this folder" }, 403);

      try {
        unlinkSync(join(UPLOAD_DIR, record.storedName));
      } catch {}
      delete db[fileId];
      saveDB(db);
      return json({ message: "File deleted." });
    }

    // ── DELETE /api/folder/:name — delete folder + its files ────────────────
    const folderDeleteMatch = path.match(/^\/api\/folder\/([a-z0-9-]+)$/);
    if (method === "DELETE" && folderDeleteMatch) {
      const name = folderDeleteMatch[1];
      const accessId = req.headers.get("x-access-id");
      if (!accessId) return json({ error: "accessId required" }, 401);

      const folders = loadFoldersDB();
      const folder = folders[name];
      if (!folder) return json({ error: "Folder not found" }, 404);
      if (folder.accessId !== accessId)
        return json({ error: "Forbidden" }, 403);

      // Remove all files in this folder
      const db = loadDB();
      for (const [id, record] of Object.entries(db)) {
        if (record.folderId === folder.id) {
          try {
            unlinkSync(join(UPLOAD_DIR, record.storedName));
          } catch {}
          delete db[id];
        }
      }
      saveDB(db);
      delete folders[name];
      saveFoldersDB(folders);

      return json({ message: "Folder and its files deleted." });
    }

    // ── POST /upload ─────────────────────────────────────────────────────────
    if (method === "POST" && path === "/upload") {
      let formData: FormData;
      try {
        formData = await req.formData();
      } catch {
        return json({ error: "Invalid form data" }, 400);
      }

      // Support multiple files: files[] array
      const fileEntries = formData.getAll("files[]") as File[];
      // fallback: single "file" field (backward compat)
      const singleFile = formData.get("file") as File | null;
      const files =
        fileEntries.length > 0 ? fileEntries : singleFile ? [singleFile] : [];

      if (files.length === 0) return json({ error: "No file provided" }, 400);

      const rawExpire =
        parseInt(formData.get("expireMinutes") as string) ||
        DEFAULT_EXPIRE_MINUTES;
      const expireMinutes = Math.min(
        MAX_EXPIRE_MINUTES,
        Math.max(MIN_EXPIRE_MINUTES, rawExpire),
      );

      // Optional folder
      const folderName = (formData.get("folderId") as string | null)?.trim();
      const folderAccessId = (
        formData.get("folderAccessId") as string | null
      )?.trim();
      let resolvedFolderId: string | undefined;

      if (folderName && folderName !== "anonymous") {
        const folders = loadFoldersDB();
        const folder = folders[folderName];
        if (!folder)
          return json({ error: `Folder "${folderName}" not found.` }, 404);
        if (folder.accessId !== folderAccessId)
          return json({ error: "Invalid folder accessId." }, 403);
        resolvedFolderId = folder.id;
      }

      const db = loadDB();
      const base = getBase(req, url);
      const results: object[] = [];

      for (const file of files) {
        if (file.size > MAX_SIZE_BYTES) {
          results.push({
            error: `${file.name}: exceeds ${MAX_SIZE_MB}MB limit`,
            name: file.name,
          });
          continue;
        }
        if (
          !ALLOWED_MIME.includes(file.type as (typeof ALLOWED_MIME)[number])
        ) {
          results.push({
            error: `${file.name}: type not allowed`,
            name: file.name,
          });
          continue;
        }
        const ext = "." + file.name.split(".").pop()?.toLowerCase();
        if (!ALLOWED_TYPES.includes(ext as (typeof ALLOWED_TYPES)[number])) {
          results.push({
            error: `${file.name}: extension not allowed`,
            name: file.name,
          });
          continue;
        }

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
          ...(resolvedFolderId ? { folderId: resolvedFolderId } : {}),
        };
        db[id] = record;
        results.push({
          downloadUrl: `${base}/file/${id}`,
          deleteUrl: `${base}/delete/${deleteId}`,
          fileName: file.name,
          size: file.size,
          expiresAt: record.expiresAt,
          expireMinutes,
        });
      }

      saveDB(db);
      // If single file, return object (backward compat); else return array
      return json(files.length === 1 ? results[0] : results);
    }

    // ── POST /paste ─────────────────────────────────────────────────────────
    if (method === "POST" && path === "/paste") {
      let body: {
        text?: string;
        expireMinutes?: number;
        folderId?: string;
        folderAccessId?: string;
      };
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

      // Optional folder
      let resolvedFolderId: string | undefined;
      if (body.folderId && body.folderId !== "anonymous") {
        const folders = loadFoldersDB();
        const folder = folders[body.folderId];
        if (!folder)
          return json({ error: `Folder "${body.folderId}" not found.` }, 404);
        if (folder.accessId !== body.folderAccessId)
          return json({ error: "Invalid folder accessId." }, 403);
        resolvedFolderId = folder.id;
      }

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
        ...(resolvedFolderId ? { folderId: resolvedFolderId } : {}),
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
        return new Response(raw.toString("utf-8"), {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            ...CORS_HEADERS,
          },
        });
      }
      const file = Bun.file(join(UPLOAD_DIR, record.storedName));
      return new Response(file, {
        headers: {
          "Content-Type": record.mimeType,
          "Content-Disposition": contentDisposition(record.originalName),
          "Content-Length": String(record.size),
          ...CORS_HEADERS,
        },
      });
    }

    // ── DELETE /delete/:deleteId ──────────────────────────────────────────────
    const deleteMatch = path.match(/^\/delete\/([a-f0-9-]{36})$/);
    if (method === "DELETE" && deleteMatch) {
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
