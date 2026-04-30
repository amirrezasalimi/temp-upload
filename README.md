# 🚀 Temp Upload Server

A lightweight Bun-based file upload and text paste service with expiring links and a minimal web UI.

## 🖼️ Preview

![Preview](./preview.png)

## ✨ Features

- ⏱️ Upload files with configurable expiry time.
- 📝 Create text pastes stored as `.txt`.
- 📁 Organize uploads into folders with owner access IDs.
- 📤 Multi-file uploads in a single request.
- 🔗 Download links for uploaded files and pastes.
- 🗑️ Delete links for removing files early.
- 🧹 Automatic cleanup of expired files.
- ✅ File type and size validation.
- 🖥️ Static web UI served from `www/`.
- 🌍 CORS-enabled JSON API.

## 📦 Supported file types

- 🗜️ Archives: `.zip`, `.rar`, `.7z`
- 🖼️ Images: `.jpeg`, `.jpg`, `.png`, `.gif`, `.webp`
- 🎬 Video: `.mp4`
- 🎵 Audio: `.mp3`, `.wav`, `.ogg`, `.weba`, `.aac`, `.flac`, `.m4a`
- 📄 Text: `.txt`

## 📁 Folder API

- Create or claim a folder: `POST /api/folder` with `name`, optional `title`, and optional `accessId` (to reclaim an existing folder).
- Fetch a folder view: `GET /api/folder/:name`.
- Delete a file in a folder (owner): `DELETE /api/folder/:name/file/:fileId` with `x-access-id` header.
- Delete a folder and its files (owner): `DELETE /api/folder/:name` with `x-access-id` header.

## 📤 Upload API

- Upload one or many files via `POST /upload` using `files[]` (multi-file) or `file` (single-file).
- Optional folder fields: `folderId` and `folderAccessId`.
