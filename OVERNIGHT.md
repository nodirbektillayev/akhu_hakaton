# Tungi loop — backlog va jurnal

Boshlandi: 2026-12-01 23:26 · Tugash: 2026-12-02 08:00 (mashina vaqti) yoki backlog tugaganda.
Branch: `overnight/loop` (faqat lokal commit, push yo'q).

## Qoidalar (har iteratsiya)
1. Quyidagi ro'yxatdan birinchi `[ ]` bandni oladi (`[~]` = jarayonda).
2. Workflow: Plan → Execute (subagentlar, fayl egaligi aniq) → Review + Security (mustaqil, adversarial verify) → Fix → Validate (backend `npm test` + `tsc`, frontend `tsc` + `vite build`, jonli E2E smoke + battle oqimi).
3. Hammasi yashil bo'lsa: `git commit` (Co-Authored-By qatori bilan), bandni `[x]` qiladi, jurnalga yozadi.
4. Yashil bo'lmasa: o'zgarishni tuzatadi yoki `git restore` bilan qaytaradi, sababini jurnalga yozadi, keyingi bandga o'tadi.
5. Push, deploy, tashqi xizmatlarga yozish — YO'Q. Ruxsat rad etilgan buyruqni aylanib o'tmaydi, jurnalga yozadi.

## 1-bosqich — Arxitektura: scalability + security
- [ ] A1. Baseline: yuk testi (autocannon) asosiy endpointlarda, SQLite indekslar/so'rovlar profili, N+1 va og'ir so'rovlarni tuzatish; natijalar `docs/perf.md`.
- [ ] A2. Ma'lumotlar qatlami: versiyali migratsiyalar (schema_migrations), repository qatlami, prepared statement keshlash.
- [ ] A3. Gorizontal masshtab: rate-limit va in-memory holatlar (quiz pending, socket presence, limiterlar) uchun almashtiriladigan store interfeysi; ixtiyoriy Redis (`REDIS_URL`) + Socket.IO adapter; stateless ishlash hujjati.
- [ ] A4. Security hardening: token_version (barcha sessiyalardan chiqish/revoke), audit log, CSP va xavfsizlik headerlari (frontend serve uchun ham), `npm audit`, secretlar, mustaqil security review + PoC.
- [ ] A5. Observability: strukturali log (request id), readiness/liveness, asosiy metrikalar, graceful shutdown.
- [ ] A6. Production: backend frontend `dist`ni serve qiladi; Dockerfile + docker-compose; CI workflow fayli (GitHub Actions, faqat fayl).

## 2-bosqich — Dizayn (tushunarli bo'lishi uchun)
- [ ] B1. Vizual QA: Playwright skrinshotlar (360px / 1280px, light/dark) barcha sahifalar; muammolar ro'yxati va tuzatish.
- [ ] B2. Onboarding va tushunarlilik: birinchi kirishdagi yo'riqnoma, bo'sh holatlar, matnlar (o'zbekcha), ikonka/ierarxiya.
- [ ] B3. Accessibility: klaviatura, fokus, kontrast, screen reader; design system hujjatini yangilash.

## 3-bosqich — Yangi funksiyalar (har biri test + ship-ready)
- [ ] C1. Google bilan kirish (Google Identity Services ID token, server tekshiruvi, `GOOGLE_CLIENT_ID` env) + email/parol bilan akkaunt bog'lash.
- [ ] C2. Profil sahifasi: ism, parolni o'zgartirish, barcha qurilmalardan chiqish, statistika.
- [ ] C3. Parolni tiklash (token, muddat, bir martalik; SMTP sozlanmagan bo'lsa dev logga link).
- [ ] C4. Yutuqlar (achievements/badges) + bildirishnomalar.
- [ ] C5. Kurs sertifikati (100% tugatganda).
- [ ] C6. Admin panel: kurs/dars boshqaruvi, YouTube playlistdan import (rol: admin).
- [ ] C7. Ship-readiness: Playwright E2E (asosiy oqimlar), yuk testi, yakuniy security review, hujjatlar, `docs/RELEASE.md`.

## Jurnal
- 23:26 — Loop rejalashtirildi. Oldingi review→fix→validate workflow (wf_48714c35-253) tugashi kutilmoqda; birinchi commit shundan keyin.
