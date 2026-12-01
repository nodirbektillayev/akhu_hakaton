# EduPlatform — Backend reja

Ish tartibi (rasmdagi kabi): **Understand → Plan → Execute → Review/Safety → Test → Validate**, subagentlar bilan.

## 1. Understand — talablar

| # | Talab | Backend javobi |
|---|-------|----------------|
| 1 | Bosh sahifa: reyting, kunlik streak, coinlar, yozilgan kurslar (foiz bilan), o'ngda haftalik o'sish statistikasi | `GET /api/dashboard` — hammasi bitta javobda |
| 2 | Kurslar bo'limi: yozilish, tepada yozilgan kurslar, pastda barcha kurslar | `GET /api/courses` → `{ enrolled, all }`, `POST /api/courses/:id/enroll` |
| 3 | Kurs ichida: chapda video mavzulari, mavzu bosilganda video + qisqa matnli tushuntirish | `GET /api/courses/:id` (mavzular ro'yxati), `GET /api/courses/:id/topics/:topicId` |
| 4 | Eng pastda mavzu bo'yicha AI generated quiz; user AI dan foydalana olmaydi | Quiz serverda, faqat bazadagi mavzu matnidan yaratiladi va keshlanadi. Userga AI chat/prompt endpointi **yo'q**. To'g'ri javoblar topshirishdan oldin yuborilmaydi |
| 5 | Community kurs ichida, Telegramga o'xshash | Kurs kanallari, xabarlar, reply, real-time (Socket.IO), typing |
| 6 | Streak: vaqt sanaladi, maqsadga yetganda coin beriladi | Heartbeat — vaqtni **server** o'lchaydi (aldab bo'lmaydi). Kunlik maqsad (15 daqiqa) → coin + streak |
| 7 | Coin bo'yicha ranking: Bronzadan Olmosgacha | Bronza → Kumush → Oltin → Platina → Olmos, leaderboard |

## 2. Plan — arxitektura

- **Stack:** Node.js 24 + TypeScript (native type stripping, build yo'q), Express 5, `node:sqlite`, Socket.IO, Zod, JWT, bcryptjs, helmet, express-rate-limit, `@anthropic-ai/sdk`.
- **Test:** `node:test` + supertest.

```
src/
  config.ts            env sozlamalari
  app.ts               Express ilova (createApp)
  server.ts            HTTP + Socket.IO
  db/                  sxema, migratsiya, seed
  lib/                 time (Toshkent kuni), ranks, coins, errors
  middleware/          auth, validate, error
  modules/
    auth/              register, login, me
    courses/           kurslar, yozilish, mavzular, progress
    quiz/              AI generator (Claude), keshlash, baholash
    gamification/      heartbeat, streak, dashboard, leaderboard, statistika
    community/         kanallar, xabarlar, socket
tests/
```

### Ma'lumotlar modeli
`users`, `courses`, `topics`, `enrollments`, `topic_progress`, `quizzes`, `quiz_attempts`, `daily_activity`, `coin_transactions`, `channels`, `messages`.

### Qoidalar
- **Progress %** = o'tilgan mavzular / jami mavzular. Mavzu quizdan ≥60% olinganda o'tilgan hisoblanadi.
- **Heartbeat:** client har 30 soniyada yuboradi; server oxirgi heartbeatdan beri o'tgan vaqtni hisoblaydi: oraliq ≤ 120 s bo'lsa min(oraliq, 60) s qo'shiladi (taymer kechikishi / fon tab sekinlashuvi), > 120 s bo'lsa 0 (user yo'q edi). Yarim tunni kesib o'tgan oraliq ikki kunga bo'linadi va ikkala kun maqsadi tekshiriladi. Kunlik maqsad: 900 s.
- **Coinlar:** kunlik maqsad = 10 + streak bonusi (min(streak, 7) × 2); mavzu quizini birinchi marta o'tish = 5.
- **Ranklar (jami coin):** Bronza 0, Kumush 100, Oltin 300, Platina 700, Olmos 1500.
- **Kun** Asia/Tashkent (UTC+5) bo'yicha.

## 3. Execute — subagentlar

1. **Men (core):** loyiha, config, DB sxema + seed, auth, middleware, lib, app/server ulanishi, test helper.
2. **Parallel subagentlar:**
   - A — Kurslar + Quiz (AI)
   - B — Gamification (streak, coin, rank, dashboard, statistika)
   - C — Community (REST + Socket.IO)

## 4. Review + Safety (subagentlar, mustaqil)
- Code review: to'g'rilik, edge case.
- Security review: auth/IDOR, injection, rate limit, AI/prompt injection, ma'lumot sizishi, quiz javoblari sizishi, heartbeat aldash.

## 5. Test
- Har modul uchun integratsion testlar (`npm test`).

## 6. Validate
- Serverni ishga tushirib, haqiqiy HTTP + socket oqimini tekshirish (register → enroll → topic → quiz → heartbeat → dashboard → chat).
