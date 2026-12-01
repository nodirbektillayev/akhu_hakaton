import type { Db } from "./index.ts";
import { tx } from "./index.ts";
import type { GeneratedQuestion } from "../context.ts";
import { AI_AGENTS_COURSE, seedAiAgentsCourse } from "./seed-ai-agents.ts";

interface SeedTopic {
  title: string;
  videoUrl: string;
  durationSec: number;
  summary: string;
  fallbackQuiz: GeneratedQuestion[];
}

interface SeedCourse {
  slug: string;
  title: string;
  description: string;
  level: string;
  coverUrl: string;
  topics: SeedTopic[];
}

// Video URLs are placeholders: replace with real hosted lesson videos.
const q = (question: string, options: string[], correctIndex: number, explanation: string): GeneratedQuestion => ({
  question,
  options,
  correctIndex,
  explanation,
});

export const SEED_COURSES: SeedCourse[] = [
  {
    slug: "python-asoslari",
    title: "Python asoslari",
    description: "Dasturlashni noldan Python tilida o'rganing: o'zgaruvchilar, shartlar, sikllar va funksiyalar.",
    level: "beginner",
    coverUrl: "/static/covers/python.png",
    topics: [
      {
        title: "O'zgaruvchilar va ma'lumot turlari",
        videoUrl: "https://videos.example.com/python/01-variables.mp4",
        durationSec: 540,
        summary:
          "O'zgaruvchi — qiymatni saqlash uchun nom. Python'da o'zgaruvchi `=` belgisi bilan yaratiladi: `yosh = 18`. Asosiy turlar: int (butun son), float (kasr son), str (matn) va bool (True/False). Turini bilish uchun type() funksiyasidan foydalaniladi. Python dinamik tipli til: o'zgaruvchi turi qiymatiga qarab aniqlanadi.",
        fallbackQuiz: [
          q("Python'da o'zgaruvchi qaysi belgi bilan yaratiladi?", ["==", "=", ":=", "->"], 1, "Qiymat berish uchun bitta `=` ishlatiladi."),
          q("3.14 qiymati qaysi turga tegishli?", ["int", "str", "float", "bool"], 2, "Kasr sonlar float turida bo'ladi."),
          q("O'zgaruvchi turini qaysi funksiya ko'rsatadi?", ["print()", "len()", "type()", "input()"], 2, "type() qiymatning turini qaytaradi."),
        ],
      },
      {
        title: "Shart operatorlari (if/elif/else)",
        videoUrl: "https://videos.example.com/python/02-conditions.mp4",
        durationSec: 600,
        summary:
          "Shart operatorlari dastur qaysi yo'ldan borishini hal qiladi. `if` sharti True bo'lsa uning bloki bajariladi, aks holda `elif` shartlari ketma-ket tekshiriladi, hech biri bajarilmasa `else` bloki ishlaydi. Python'da bloklar chekinish (indentation) bilan belgilanadi. Taqqoslash operatorlari: ==, !=, <, >, <=, >=.",
        fallbackQuiz: [
          q("Python'da kod bloklari nima bilan belgilanadi?", ["Figurali qavslar", "Chekinish (indentation)", "begin/end", "Nuqtali vergul"], 1, "Python bloklarni chekinish orqali ajratadi."),
          q("Hech bir shart bajarilmasa qaysi blok ishlaydi?", ["if", "elif", "else", "while"], 2, "else boshqa barcha shartlar False bo'lganda ishlaydi."),
          q("'Teng emas' operatori qaysi?", ["<>", "!=", "=!", "~="], 1, "Python'da teng emas operatori !=."),
        ],
      },
      {
        title: "Sikllar (for va while)",
        videoUrl: "https://videos.example.com/python/03-loops.mp4",
        durationSec: 660,
        summary:
          "Sikl bir xil amalni ko'p marta bajarish uchun ishlatiladi. `for` ketma-ketlik (ro'yxat, range()) elementlari bo'ylab yuradi: `for i in range(5)` 0 dan 4 gacha. `while` sharti True bo'lgunicha takrorlanadi. `break` siklni to'xtatadi, `continue` keyingi qadamga o'tadi.",
        fallbackQuiz: [
          q("range(5) qaysi sonlarni beradi?", ["1..5", "0..5", "0..4", "1..4"], 2, "range(5) 0 dan boshlab 5 tagacha (5 kirmaydi)."),
          q("Siklni darhol to'xtatuvchi kalit so'z?", ["stop", "exit", "continue", "break"], 3, "break sikldan chiqadi."),
          q("while sikli qachon to'xtaydi?", ["10 marta aylangach", "Sharti False bo'lganda", "Hech qachon", "Ro'yxat tugaganda"], 1, "while sharti False bo'lishi bilan to'xtaydi."),
        ],
      },
      {
        title: "Funksiyalar",
        videoUrl: "https://videos.example.com/python/04-functions.mp4",
        durationSec: 720,
        summary:
          "Funksiya — qayta ishlatiladigan kod bloki. U `def` kalit so'zi bilan e'lon qilinadi: `def salom(ism): return 'Salom, ' + ism`. Parametrlar funksiyaga ma'lumot uzatadi, `return` natijani qaytaradi. return bo'lmasa funksiya None qaytaradi. Funksiyalar kodni takrorlanishdan saqlaydi va tushunarli qiladi.",
        fallbackQuiz: [
          q("Funksiya qaysi kalit so'z bilan e'lon qilinadi?", ["func", "def", "function", "fn"], 1, "Python'da funksiya def bilan e'lon qilinadi."),
          q("return yozilmagan funksiya nima qaytaradi?", ["0", "''", "None", "False"], 2, "return bo'lmasa None qaytariladi."),
          q("Funksiyaga ma'lumot nima orqali uzatiladi?", ["Parametrlar", "Izohlar", "Importlar", "Sikllar"], 0, "Ma'lumot parametrlar orqali uzatiladi."),
        ],
      },
    ],
  },
  {
    slug: "web-dasturlash",
    title: "Web dasturlash: HTML, CSS, JavaScript",
    description: "Zamonaviy veb-sahifalarni yaratishni o'rganing: tuzilma, dizayn va interaktivlik.",
    level: "beginner",
    coverUrl: "/static/covers/web.png",
    topics: [
      {
        title: "HTML tuzilmasi",
        videoUrl: "https://videos.example.com/web/01-html.mp4",
        durationSec: 600,
        summary:
          "HTML veb-sahifaning tuzilmasini belgilaydi. Hujjat <!DOCTYPE html> bilan boshlanadi, <html> ichida <head> (meta ma'lumotlar, sarlavha) va <body> (ko'rinadigan kontent) bo'ladi. Teglar: <h1>-<h6> sarlavhalar, <p> paragraf, <a href> havola, <img src alt> rasm. Semantik teglar (<header>, <main>, <footer>) sahifani tushunarli qiladi.",
        fallbackQuiz: [
          q("Sahifaning ko'rinadigan kontenti qaysi tegda bo'ladi?", ["<head>", "<body>", "<meta>", "<title>"], 1, "Ko'rinadigan kontent <body> ichida."),
          q("Havola qaysi teg bilan yaratiladi?", ["<link>", "<a>", "<href>", "<nav>"], 1, "Havola <a href='...'> bilan yaratiladi."),
          q("Qaysi teg semantik hisoblanadi?", ["<div>", "<span>", "<main>", "<b>"], 2, "<main> sahifaning asosiy qismini bildiruvchi semantik teg."),
        ],
      },
      {
        title: "CSS asoslari",
        videoUrl: "https://videos.example.com/web/02-css.mp4",
        durationSec: 660,
        summary:
          "CSS sahifaning ko'rinishini boshqaradi. Qoida selektor va xususiyatlardan iborat: `p { color: blue; }`. Selektorlar: teg (p), klass (.card), id (#logo). Box model: content, padding, border, margin. Flexbox (`display: flex`) elementlarni qator yoki ustun bo'ylab joylashtirish uchun qulay.",
        fallbackQuiz: [
          q("Klass selektori qaysi belgi bilan yoziladi?", ["#", ".", "@", "*"], 1, "Klass selektori nuqta bilan: .card"),
          q("Box modelda border va content orasidagi qism?", ["margin", "padding", "outline", "gap"], 1, "padding content va border orasida."),
          q("Flexbox qanday yoqiladi?", ["display: flex", "flex: on", "position: flex", "layout: flex"], 0, "display: flex konteynerni flex qiladi."),
        ],
      },
      {
        title: "JavaScript bilan interaktivlik",
        videoUrl: "https://videos.example.com/web/03-js.mp4",
        durationSec: 720,
        summary:
          "JavaScript sahifani interaktiv qiladi. O'zgaruvchilar `let` va `const` bilan e'lon qilinadi (const qayta tayinlanmaydi). DOM orqali elementlarga murojaat qilinadi: `document.querySelector('#btn')`. Hodisalarga `addEventListener('click', fn)` bilan javob beriladi. Funksiyalar `function` yoki arrow `() => {}` ko'rinishida yoziladi.",
        fallbackQuiz: [
          q("Qayta tayinlab bo'lmaydigan o'zgaruvchi qaysi?", ["var", "let", "const", "static"], 2, "const qayta tayinlanmaydi."),
          q("Elementni CSS selektor bo'yicha topadigan metod?", ["getElement()", "querySelector()", "findById()", "select()"], 1, "document.querySelector() CSS selektor qabul qiladi."),
          q("Bosish hodisasiga qanday javob beriladi?", ["onEvent()", "addEventListener('click', fn)", "listen('click')", "click.on(fn)"], 1, "addEventListener hodisaga tinglovchi qo'shadi."),
        ],
      },
    ],
  },
  {
    slug: "algoritmlar",
    title: "Algoritmlar va mantiqiy fikrlash",
    description: "Masalalarni samarali yechish: murakkablik, qidiruv va saralash algoritmlari.",
    level: "intermediate",
    coverUrl: "/static/covers/algo.png",
    topics: [
      {
        title: "Algoritm murakkabligi (Big O)",
        videoUrl: "https://videos.example.com/algo/01-big-o.mp4",
        durationSec: 600,
        summary:
          "Big O algoritm kirish hajmi (n) oshganda ish vaqti qanday o'sishini ko'rsatadi. O(1) — doimiy vaqt, O(log n) — logarifmik (masalan, binar qidiruv), O(n) — chiziqli (ro'yxatni bir marta aylanish), O(n²) — kvadratik (ichma-ich sikllar). Kichik murakkablik katta ma'lumotlarda tezroq ishlaydi.",
        fallbackQuiz: [
          q("Ichma-ich ikki sikl odatda qanday murakkablikka ega?", ["O(1)", "O(n)", "O(log n)", "O(n²)"], 3, "Har bir element uchun yana n qadam: n·n = n²."),
          q("Binar qidiruv murakkabligi?", ["O(n)", "O(log n)", "O(n²)", "O(1)"], 1, "Har qadamda oraliq ikki baravar qisqaradi."),
          q("O(1) nimani bildiradi?", ["Doimiy vaqt", "Chiziqli vaqt", "Eng sekin", "Bitta sikl"], 0, "O(1) — kirish hajmiga bog'liq bo'lmagan vaqt."),
        ],
      },
      {
        title: "Binar qidiruv",
        videoUrl: "https://videos.example.com/algo/02-binary-search.mp4",
        durationSec: 540,
        summary:
          "Binar qidiruv faqat saralangan massivda ishlaydi. O'rtadagi element qidirilayotgan qiymat bilan solishtiriladi: teng bo'lsa topildi, kichik bo'lsa o'ng yarmida, katta bo'lsa chap yarmida qidiruv davom etadi. Har qadamda qidiruv oralig'i ikki baravar qisqaradi, shuning uchun murakkablik O(log n).",
        fallbackQuiz: [
          q("Binar qidiruv uchun massiv qanday bo'lishi kerak?", ["Bo'sh", "Saralangan", "Takrorlanmas", "Juft uzunlikda"], 1, "Binar qidiruv faqat saralangan massivda ishlaydi."),
          q("O'rtadagi element qidirilayotgandan kichik bo'lsa?", ["Chap yarmida qidiriladi", "O'ng yarmida qidiriladi", "Qidiruv tugaydi", "Boshidan boshlanadi"], 1, "Kattaroq qiymat o'ng yarmida bo'ladi."),
          q("1024 elementli massivda eng ko'pi bilan nechta qadam kerak?", ["~10", "~100", "~512", "1024"], 0, "log2(1024) = 10."),
        ],
      },
    ],
  },
];

const CHANNELS = [
  { name: "Umumiy", description: "Kurs bo'yicha umumiy suhbat", position: 0 },
  { name: "Savol-javob", description: "Mavzular bo'yicha savollar", position: 1 },
];

export function seedCourses(db: Db, now: Date): void {
  const ts = now.toISOString();
  tx(db, () => {
    const insCourse = db.prepare(
      "INSERT INTO courses (slug, title, description, level, cover_url, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    );
    const insTopic = db.prepare(
      `INSERT INTO topics (course_id, position, title, video_url, summary, duration_sec, fallback_quiz_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const insChannel = db.prepare(
      "INSERT INTO channels (course_id, name, description, position) VALUES (?, ?, ?, ?)",
    );
    for (const c of SEED_COURSES) {
      const courseId = Number(insCourse.run(c.slug, c.title, c.description, c.level, c.coverUrl, ts).lastInsertRowid);
      c.topics.forEach((t, i) =>
        insTopic.run(courseId, i + 1, t.title, t.videoUrl, t.summary, t.durationSec, JSON.stringify(t.fallbackQuiz)),
      );
      for (const ch of CHANNELS) insChannel.run(courseId, ch.name, ch.description, ch.position);
    }
  });
}

/**
 * Seed catalogue data on start. Production seeds ONLY the "AI Agents for Beginners" course
 * (the Uzbek demo courses above have placeholder videos and are kept for tests). The course
 * is inserted whenever its slug is missing, so existing databases get it too; nothing else
 * is touched.
 */
export function seedIfEmpty(db: Db, now: Date): void {
  const exists = db.prepare("SELECT 1 FROM courses WHERE slug = ?").get(AI_AGENTS_COURSE.slug);
  if (!exists) seedAiAgentsCourse(db, now);
}
