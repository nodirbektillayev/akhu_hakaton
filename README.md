# Bilim — gamifikatsiyalangan o'quv platformasi

Har kuni o'rgan, streak yig', coin to'pla, Bronzadan Olmosgacha ko'taril.

```
hakaton/
├── backend/    Node.js 24 + TypeScript, Express 5, SQLite (node:sqlite), Socket.IO
├── frontend/   React 19 + Vite + TypeScript, "Bilim" design system
├── PLAN.md     talablar, arxitektura, qoidalar
└── package.json  umumiy skriptlar
```

## Imkoniyatlar

| Bo'lim | Nima bor |
|---|---|
| Bosh sahifa | Reyting (top-5), kunlik streak, coinlar, rank (Bronza → Olmos) va keyingisigacha progress, bugungi taymer, yozilgan kurslar % bilan, o'ngda haftalik o'sish statistikasi |
| Kurslar | Tepada yozilgan kurslar, pastda barcha kurslar, yozilish |
| Kurs ichida | Chapda video darslar ro'yxati; dars bosilsa YouTube video va tagida tavsif; video ko'rilgach **Battle** (Rookie / Pro / Master) |
| Community | Har bir kurs ichida Telegramga o'xshash chat: kanallar, real-time xabarlar, reply, tahrirlash, o'chirish, "yozmoqda…" |
| Streak va coin | Platformada faol bo'lgan vaqtni server hisoblaydi; kunlik maqsad (15 daqiqa) bajarilsa coin + streak beriladi |
| Reyting | Coin bo'yicha leaderboard, podium, ranglar jadvali |
| Jonli xona | Har bir kurs ichida 6 kishigacha video/ovozli qo'ng'iroq (kamera, mikrofon, ekran ulashish; WebRTC peer-to-peer) |
| O'yinlar | **Duel** — kursdosh bilan jonli bellashuv (navbat yoki chaqiruv); **Xotira** — atama va ta'rifni juftlash; **Tezkor savollar** — 60 soniyada iloji boricha ko'p javob; haftalik o'yin reytingi |
| Vazifalar | Har kuni 3 ta vazifa + bonus sandiq, do'kon (streak muzlatgich, avatar ramkalari), haftalik liga (top-3 nishon) |
| Yutuqlar | 14 ta yutuq coin mukofoti bilan, bildirishnomalar (qo'ng'iroqcha, real-time) |
| Profil | Ism, parolni o'zgartirish, barcha qurilmalardan chiqish, statistika; parolni email orqali tiklash |
| Sertifikat | Kurs 100% tugaganda, ommaviy tekshirish havolasi (`/verify/:code`) |
| Admin | Kurs/dars boshqaruvi, nashr qilish, YouTube playlist'dan import, statistika (`npm run make-admin -- <username>`) |

Kurs: **AI Agents for Beginners** (Microsoft YouTube playlisti, 1 soatlik to'liq video chiqarib tashlangan, 14 ta qisqa dars, inglizcha tavsif va savollar).

**AI va xavfsizlik:** foydalanuvchi AI dan foydalana olmaydi — savollar faqat serverda, dars matnidan yaratiladi (`ANTHROPIC_API_KEY` bo'lsa Claude, bo'lmasa tayyor zaxira savollar). To'g'ri javoblar faqat o'tilgandan keyin ko'rsatiladi; vaqt, bot javoblari va coinlar serverda hisoblanadi.

## Ishga tushirish

Talab: **Node.js 24+**.

```bash
npm run install:all          # backend + frontend paketlari
cp backend/.env.example backend/.env   # ixtiyoriy: sozlamalar

npm run dev:backend          # http://localhost:4000/api
npm run dev:frontend         # http://localhost:5173  (boshqa terminalda)
```

Brauzerda http://localhost:5173 ni oching, ro'yxatdan o'ting va "Kurslar" bo'limidan kursga yoziling.

### Sozlamalar (`backend/.env`)

| O'zgaruvchi | Tavsif |
|---|---|
| `PORT` | Backend porti (standart 4000) |
| `JWT_SECRET` | Production'da majburiy (≥ 32 belgi, tasodifiy) |
| `DB_PATH` | SQLite fayli (standart `./data/app.db`) |
| `CORS_ORIGINS` | Frontend manzillari, vergul bilan |
| `APP_URL` | Saytning ommaviy manzili, masalan `https://bilim.example.uz` (email havolalari, CSP). Bo'sh = `CORS_ORIGINS`dagi birinchisi |
| `TRUST_PROXY` | Reverse proxy (nginx, Caddy, Render...) ortida bo'lsa ishonchli hop soni, odatda `1`. Proxysiz yoqmang |
| `SERVE_STATIC` | `1` = backend `frontend/dist`ni o'zi tarqatadi, `0` = yo'q, bo'sh = production'da dist bo'lsa avtomatik |
| `STATIC_DIR` | Build qilingan frontend papkasi (standart `../frontend/dist`) |
| `LOG_FORMAT` | `json` (production standarti), `pretty` (development), `silent` (test) |
| `SHUTDOWN_TIMEOUT_MS` | To'xtatishda tugallanmagan so'rovlarni kutish (standart 10000) |
| `GOOGLE_CLIENT_ID` | "Google bilan kirish" uchun OAuth Web client ID (bo'lmasa faqat email/parol) |
| `ANTHROPIC_API_KEY` | AI savollar uchun (bo'lmasa zaxira savollar) |
| `DAILY_GOAL_SECONDS` | Kunlik maqsad (standart 900 = 15 daqiqa) |

### Google bilan kirishni yoqish

1. https://console.cloud.google.com → **APIs & Services → Credentials → Create credentials → OAuth client ID**.
2. Application type: **Web application**. *Authorized JavaScript origins*: `http://localhost:5173` (va production manzilingiz).
3. Client ID'ni `backend/.env` ga yozing: `GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com` va backendni qayta ishga tushiring.

Kirish sahifasida "Google bilan kirish" tugmasi paydo bo'ladi. Shu email bilan oldin ro'yxatdan o'tgan bo'lsangiz, Google akkaunt o'sha hisobga bog'lanadi; Gmail + parol bilan kirish ham ishlayveradi.

## Production

Production'da bitta Node jarayoni API, Socket.IO va build qilingan SPA'ni bitta portda (4000) beradi:
`/assets/*` bir yillik immutable kesh bilan, `index.html` `no-cache` bilan, boshqa sahifalar (`/courses`, ...) SPA fallback orqali.

```bash
npm run install:all
npm run build                               # frontend/dist
cp backend/.env.example backend/.env        # NODE_ENV=production, JWT_SECRET, APP_URL, CORS_ORIGINS
npm start                                   # = cd backend && node src/server.ts  ->  http://localhost:4000
```

`backend/.env` uchun minimal production sozlamalari:

```env
NODE_ENV=production
JWT_SECRET=<node -e "console.log(require('crypto').randomBytes(48).toString('hex'))">
APP_URL=https://bilim.example.uz
CORS_ORIGINS=https://bilim.example.uz
TRUST_PROXY=1            # faqat nginx/Caddy kabi reverse proxy ortida
DB_PATH=/var/lib/bilim/app.db
```

TLS'ni reverse proxy (nginx, Caddy) bajaradi; WebSocket uchun `/socket.io/` da `Upgrade`/`Connection` sarlavhalarini o'tkazing.
Health, loglar, zaxira nusxa va to'xtatish: [docs/OPERATIONS.md](docs/OPERATIONS.md).

### Docker

```bash
cp backend/.env.example backend/.env        # JWT_SECRET, APP_URL, CORS_ORIGINS ni to'ldiring
docker compose up -d --build                # http://localhost:4000
docker compose logs -f bilim                # JSON loglar
```

Image ko'p bosqichli: frontend build → `node:24-slim` runtime (root bo'lmagan `node` foydalanuvchi).
SQLite bazasi `/app/data` volume'ida (`bilim-data`), `HEALTHCHECK` `/api/health/ready` ni tekshiradi.
`docker-compose.yml` `NODE_ENV=production`, `DB_PATH=/app/data/app.db` va `SERVE_STATIC=1` ni `.env` ustidan o'rnatadi.

## Tekshirish

```bash
npm test                                   # backend testlari
cd backend && node scripts/smoke.ts http://localhost:4000   # ishlab turgan serverga E2E
npm run build                              # frontend production build
```

## Hujjatlar

- [PLAN.md](PLAN.md) — talablar va qoidalar
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — health endpointlar, loglar, zaxira nusxa, to'xtatish
- [frontend/DESIGN_SYSTEM.md](frontend/DESIGN_SYSTEM.md) — tokenlar, komponentlar, patternlar
