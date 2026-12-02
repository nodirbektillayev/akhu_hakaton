# Bilim — ekspluatatsiya (operations)

Bitta Node jarayoni: REST API (`/api`), Socket.IO (`/socket.io`) va production'da build qilingan SPA. Ma'lumotlar bitta SQLite faylida (`DB_PATH`, WAL rejimi).

## Health endpointlar

| Endpoint | Ma'nosi | Javob |
|---|---|---|
| `GET /api/health/live` | Jarayon tirik, event loop javob beradi (liveness) | doim `200 {"ok":true,"uptimeSec":…}` |
| `GET /api/health/ready` | Baza `SELECT 1` ga javob beradi, bu build bilgan barcha migratsiyalar qo'llangan, server to'xtatilmayapti (readiness) | `200` yoki `503` + `{"ok","checks":{"db","migrations","shuttingDown"},"schemaVersion"}` |
| `GET /api/health` | Eski qisqa holat (`ai` yoqilganmi) | `200 {"ok":true,"ai":…}` |

- Health so'rovlari rate limitdan oldin, `Cache-Control: no-store` bilan; muvaffaqiyatli probe'lar access logga yozilmaydi.
- Docker `HEALTHCHECK` va load balancer `/api/health/ready` dan foydalansin; restart qarori uchun (Kubernetes liveness) `/api/health/live`.

## Loglar

- `LOG_FORMAT=json` (production standarti): har qatorda bitta JSON — `time`, `level`, `msg` va maydonlar. `info` → stdout, `warn`/`error` → stderr.
- Access log (`msg:"request"`): `reqId`, `method`, `path` (query string'siz), `status`, `durationMs`, autentifikatsiya qilingan bo'lsa `userId`. Token, parol, sarlavhalar, body va query string hech qachon yozilmaydi. `status: 0` = mijoz javobdan oldin uzildi.
- `LOG_FORMAT=pretty` (development): `GET /api/courses 200 3.1ms user=7`. `silent` (test): faqat xatolar.
- **Request id**: har javobda `X-Request-Id` sarlavhasi. Mijoz yuborgan qiymat qisqa xavfsiz token bo'lsa (`[A-Za-z0-9._:-]{1,64}`) o'sha ishlatiladi, aks holda UUID yaratiladi. 500 javobida `error.requestId` ham bor — foydalanuvchi shikoyatini `reqId` bo'yicha logdan toping:
  ```bash
  docker compose logs bilim | grep '"reqId":"<id>"'
  ```
- Kutilmagan xatolar `msg:"unhandled error"` bilan `reqId`, `path`, `userId` va `err.stack` bilan yoziladi.

## To'xtatish (graceful shutdown)

`SIGTERM` yoki `SIGINT` kelganda:

1. `/api/health/ready` darhol `503` qaytaradi (load balancer trafikni olib tashlaydi);
2. Socket.IO mijozlari uziladi (frontend avtomatik qayta ulanadi), HTTP server yangi ulanishlarni qabul qilmaydi, bo'sh keep-alive ulanishlar yopiladi;
3. tugallanmagan so'rovlar `SHUTDOWN_TIMEOUT_MS` (standart 10 s) gacha kutiladi, keyin qolgan ulanishlar uziladi;
4. baza yopiladi (WAL checkpoint), jarayon `0` kodi bilan chiqadi.

Ikkinchi signal darhol chiqaradi. `docker-compose.yml` da `stop_grace_period: 15s`. Kutilmagan istisno (uncaught exception / unhandled rejection) logga yoziladi va jarayon `1` bilan tugaydi — `restart: unless-stopped` uni qayta ishga tushiradi.

## Zaxira nusxa (SQLite)

Baza WAL rejimida: faylni (`app.db`) ishlayotgan serverdan oddiy `cp` bilan nusxalamang — `app.db-wal` dagi oxirgi yozuvlar yo'qolishi yoki nusxa buzilishi mumkin. Server ishlab turganda ham xavfsiz usul — `VACUUM INTO` (izchil, siqilgan nusxa):

```bash
# Docker
docker compose exec bilim node -e "new (require('node:sqlite').DatabaseSync)('/app/data/app.db').exec(\"VACUUM INTO '/app/data/backup-$(date +%Y%m%d-%H%M).db'\")"
docker compose cp bilim:/app/data/backup-YYYYMMDD-HHMM.db ./backups/

# Docker'siz (yoki sqlite3 CLI bilan: sqlite3 app.db ".backup backup.db")
node -e "new (require('node:sqlite').DatabaseSync)(process.argv[1]).exec(\"VACUUM INTO '\" + process.argv[2] + \"'\")" backend/data/app.db /backups/app-$(date +%F).db
```

- Kuniga kamida bir marta (cron), nusxalarni boshqa mashina/bucket'ga ko'chiring va bir nechta kunni saqlang.
- **Tiklash**: serverni to'xtating, `app.db-wal` va `app.db-shm` ni o'chiring, nusxani `app.db` nomi bilan qo'ying, serverni ishga tushiring. Eski build'dagi nusxa bo'lsa, ishga tushishda yetishmayotgan migratsiyalar avtomatik qo'llanadi.
- Docker volume: `bilim-data` (`docker volume inspect hakaton_bilim-data`).

## Production'da statik fayllar va xavfsizlik sarlavhalari

- `SERVE_STATIC=1` (Docker'da standart) yoki `NODE_ENV=production` + mavjud `frontend/dist`: backend SPA'ni o'zi beradi. `/assets/*` — `public, max-age=31536000, immutable`; `index.html` va SPA yo'llari — `no-cache`; `/api/*` va `/socket.io/*` hech qachon SPA'ga tushmaydi (noma'lum `/api` — JSON 404).
- Frontend yangilansa serverni qayta ishga tushiring (`index.html` va CSP hash'i ishga tushishda o'qiladi).
- CSP: o'z skriptlari + `index.html` dagi inline tema skripti (sha256 hash), YouTube IFrame API / `youtube-nocookie.com` iframe, Google Identity Services, Google Fonts; rasmlar va media — `https:`; `connect-src 'self'` + `APP_URL` ning `ws(s)://` manbasi. `APP_URL` `https://` bo'lsa `upgrade-insecure-requests` qo'shiladi.
- `Referrer-Policy: strict-origin-when-cross-origin` (YouTube embed referrer'siz ishlamaydi), `Cross-Origin-Opener-Policy: same-origin-allow-popups` (Google kirish popup'i), `Permissions-Policy`: kamera, mikrofon, ekran ulashish faqat o'z domeni uchun.
- Yangi tashqi manba (CDN, analytics...) qo'shilsa `backend/src/middleware/security.ts` dagi CSP'ga qo'shing.

## Reverse proxy (nginx misoli)

```nginx
location / {
  proxy_pass http://127.0.0.1:4000;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_set_header X-Request-Id $request_id;
  proxy_set_header Upgrade $http_upgrade;     # Socket.IO websocket
  proxy_set_header Connection "upgrade";
}
```

Proxy ortida `TRUST_PROXY=1` qo'ying (rate limit to'g'ri IP'ni ko'rishi uchun).
