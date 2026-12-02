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
| Kurs ichida | Chapda video darslar ro'yxati; dars bosilsa YouTube video va tagida tavsif; video ko'rilgach **bot bilan battle** (Rookie / Pro / Master Bot) |
| Community | Har bir kurs ichida Telegramga o'xshash chat: kanallar, real-time xabarlar, reply, tahrirlash, o'chirish, "yozmoqda…" |
| Streak va coin | Platformada faol bo'lgan vaqtni server hisoblaydi; kunlik maqsad (15 daqiqa) bajarilsa coin + streak beriladi |
| Reyting | Coin bo'yicha leaderboard, podium, ranglar jadvali |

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
| `TRUST_PROXY` | Reverse proxy ortida bo'lsa hop soni (masalan `1`) |
| `GOOGLE_CLIENT_ID` | "Google bilan kirish" uchun OAuth Web client ID (bo'lmasa faqat email/parol) |
| `ANTHROPIC_API_KEY` | AI savollar uchun (bo'lmasa zaxira savollar) |
| `DAILY_GOAL_SECONDS` | Kunlik maqsad (standart 900 = 15 daqiqa) |

### Google bilan kirishni yoqish

1. https://console.cloud.google.com → **APIs & Services → Credentials → Create credentials → OAuth client ID**.
2. Application type: **Web application**. *Authorized JavaScript origins*: `http://localhost:5173` (va production manzilingiz).
3. Client ID'ni `backend/.env` ga yozing: `GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com` va backendni qayta ishga tushiring.

Kirish sahifasida "Google bilan kirish" tugmasi paydo bo'ladi. Shu email bilan oldin ro'yxatdan o'tgan bo'lsangiz, Google akkaunt o'sha hisobga bog'lanadi; Gmail + parol bilan kirish ham ishlayveradi.

## Tekshirish

```bash
npm test                                   # backend testlari
cd backend && node scripts/smoke.ts http://localhost:4000   # ishlab turgan serverga E2E
npm run build                              # frontend production build
```

## Hujjatlar

- [PLAN.md](PLAN.md) — talablar va qoidalar
- [frontend/DESIGN_SYSTEM.md](frontend/DESIGN_SYSTEM.md) — tokenlar, komponentlar, patternlar
