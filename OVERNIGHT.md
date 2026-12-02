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
- [x] A2. Ma'lumotlar qatlami: versiyali migratsiyalar (schema_migrations), repository qatlami, prepared statement keshlash.
- [ ] A3. Gorizontal masshtab: rate-limit va in-memory holatlar (quiz pending, socket presence, limiterlar) uchun almashtiriladigan store interfeysi; ixtiyoriy Redis (`REDIS_URL`) + Socket.IO adapter; stateless ishlash hujjati.
- [x] A4. Security hardening: token_version (barcha sessiyalardan chiqish/revoke), audit log, CSP va xavfsizlik headerlari (frontend serve uchun ham), `npm audit`, secretlar, mustaqil security review + PoC.
- [x] A5. Observability: strukturali log (request id), readiness/liveness, asosiy metrikalar, graceful shutdown.
- [x] A6. Production: backend frontend `dist`ni serve qiladi; Dockerfile + docker-compose; CI workflow fayli (GitHub Actions, faqat fayl).

## 2-bosqich — Dizayn (tushunarli bo'lishi uchun)
- [ ] B1. Vizual QA: Playwright skrinshotlar (360px / 1280px, light/dark) barcha sahifalar; muammolar ro'yxati va tuzatish.
- [x] B2. Onboarding va tushunarlilik: birinchi kirishdagi yo'riqnoma, bo'sh holatlar, matnlar (o'zbekcha), ikonka/ierarxiya.
- [x] B3. Accessibility: klaviatura, fokus, kontrast, screen reader; design system hujjatini yangilash.

## 3-bosqich — Yangi funksiyalar (har biri test + ship-ready)
- [x] C1. Google bilan kirish (Google Identity Services ID token, server tekshiruvi, `GOOGLE_CLIENT_ID` env) + email/parol bilan akkaunt bog'lash.
- [x] C2. Profil sahifasi: ism, parolni o'zgartirish, barcha qurilmalardan chiqish, statistika.
- [x] C3. Parolni tiklash (token, muddat, bir martalik; SMTP sozlanmagan bo'lsa dev logga link).
- [x] C4. Yutuqlar (achievements/badges) + bildirishnomalar.
- [x] C5. Kurs sertifikati (100% tugatganda).
- [x] C6. Admin panel: kurs/dars boshqaruvi, YouTube playlistdan import (rol: admin).
- [ ] C7. Ship-readiness: Playwright E2E (asosiy oqimlar), yuk testi, yakuniy security review, hujjatlar, `docs/RELEASE.md`.

## Jurnal
- 23:26 — Loop rejalashtirildi. Oldingi review→fix→validate workflow (wf_48714c35-253) tugashi kutilmoqda; birinchi commit shundan keyin.
- 23:5x — Review→fix→validate workflow tugadi: 29 topilma, 27 tasdiqlandi va tuzatildi (eski quiz endpointlari orqali coin olish, taymer video paytida to'xtashi, auth logout, mobil chat, kontrast). Backend 92/92, frontend build OK, jonli E2E OK. Commit b91b6fa.
- Iteratsiya 1 boshlandi: A1 + A2 (yuk testi + migratsiyalar/ma'lumotlar qatlami).
  - Iteratsiya workflow skripti (qayta ishlatiladi): C:\Users\user\.claude\projects\d--hakaton\c03889d6-b9e7-4312-bd2e-783f5a2efa3e\workflows\scripts\bilim-iteration-wf_b568b4ac-e8c.js — args: {root, scratch, portBase (har iteratsiyada +100), item, reviewFocus, e2eExtra, steps:[[{key, owns, prompt}]]}. Iteratsiya 1 run: wf_b568b4ac-e8c (portBase 4800).
- Tunda Claude jarayoni to'xtab qoldi (iteratsiya 1 workflow tugallanmadi). 09:10 — foydalanuvchi so'rovi bilan loop/workflow to'xtatildi, ish oddiy usulda davom ettirildi.
- 09:1x — A2 (versiyali migratsiyalar) tekshirildi: 102/102 test, eski baza toza yangilanadi. Commit ec6e938.
- 09:3x — C1 Google bilan kirish (ID token tekshiruvi, akkaunt bog'lash, tugma). 107/107 test, frontend build OK. Commit df12f6c.
- Sayt ishga tushirildi: backend :4000, frontend :5173; smoke E2E o'tdi. Eski baza zaxirada: backend/data/app.backup-20261202.db.
- 10:0x — "Bot bilan battle" → "Battle". Yangi funksiyalar: Profil (ism, parol, barcha qurilmalardan chiqish, token_version), Yutuqlar + bildirishnomalar (14 yutuq, qo'ng'iroqcha, socket push), Kurs sertifikati (ommaviy tekshirish /verify/:code). Parol almashganda ochiq socketlar ham uziladi. Dizayn tanqidi asosida: "Davom ettirish" bloki, top-bar halqa, mobil 2x2 statistika, 360px top-bar, 16:9 HD muqovalar (migratsiya v6), o'zbekcha sanalar. Backend 145/145, frontend build OK.
- 11:xx — 8 ta parallel agent: parolni tiklash, admin panel, production (Docker/CI/log/health/CSP), onboarding+a11y, jonli video xona (WebRTC), Duel (PvP), mini o'yinlar (Xotira, Tezkor savollar), vazifalar/do'kon/liga. Hamyon balansi header'da. Backend 253/253, frontend build OK. Commit e656f24. Mustaqil xavfsizlik review ishga tushirildi.
