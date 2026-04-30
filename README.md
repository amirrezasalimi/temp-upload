# 🚀 Temp Upload Server

A lightweight Bun-based file upload and text paste service with expiring links and a minimal web UI.

## 🖼️ Preview

![Preview](./preview.png)

## ✨ Features

- ⏱️ Upload files with configurable expiry time.
- 📝 Create text pastes stored as `.txt`.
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
