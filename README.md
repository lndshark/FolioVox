# FolioVox — Self-Hosted EPUB Audiobook Studio

Convert EPUB (or TXT) books into natural-sounding audiobooks with on-the-fly streaming playback, batch conversion, chapter navigation, speed & pitch tuning, and offline PWA caching.

## Deploy with Docker

1. Copy `.env.example` to `.env` and set your `GEMINI_API_KEY`.
2. Start the container:

```bash
docker compose up -d --build
```

3. Open `http://localhost:3000` in your browser. All uploaded EPUBs, extracted covers, generated chapter WAVs, and queue history persist under `./data` (mounted to `/app/data`).

## Local Development

```bash
npm install
npm run dev
```
