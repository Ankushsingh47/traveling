# Wildroot — Full-Stack Expeditions Platform

Complete frontend and Vercel-ready Node.js/Express backend for **Wildroot Expeditions**.

## Quick Start (Local)

```bash
npm install
npm start
```

Open `http://localhost:3000`.

Demo explorer credentials:
- **Email:** `demo@wildroot.in`
- **Password:** `wildroot123`

Run automated API & server checks:
```bash
npm test
```

## Deploying to Vercel

1. Deploy this `site/` directory as the project root on Vercel (Framework Preset: **Other**).
2. `vercel.json` routes `/api/(.*)` to `api/index.js` while static `.html` and `assets/` files are served from Vercel's CDN.
3. **Optional persistent cloud database (recommended for production):**
   Link either **Neon / Vercel Postgres** (`POSTGRES_URL` or `DATABASE_URL`) or **Upstash Redis / Vercel KV** (`KV_REST_API_URL` + `KV_REST_API_TOKEN`) in Project Settings -> Environment Variables, and set `AUTH_SECRET` to a random 32+ character string.
   - Without an external DB linked, the backend runs with HMAC-signed `wr_session` cookies and `/tmp/wildroot-db.json` container fallback on Vercel (and `.data/db.json` locally).
