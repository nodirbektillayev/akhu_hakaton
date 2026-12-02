# Bilim — Design System

Bilim is the design system of the e-learning platform (UI language: Uzbek, Latin script).
Sources of truth:

| Layer | File |
|---|---|
| Tokens | `src/styles/tokens.css` |
| Base / reset / utilities | `src/styles/base.css` (`.sr-only`, `.tabular`, `.muted`, `.subtle`, global `:focus-visible`) |
| Component styles | `src/styles/components.css` (`.c-*` classes) |
| React components | `src/components/ui.tsx` |
| App shell | `src/layout/AppShell.tsx` + `src/layout/shell.css` |

---

## 1. Principles

1. **Tokens only.** Every color, space, radius, shadow and duration is a `var(--…)`. No hex values, no ad-hoc pixels outside the 4px spacing scale. If a value is missing, add a token; don't hardcode it.
2. **Gamification is a first-class color layer.** Coins (amber), streak (orange) and the five ranks each have their own token family. They mean the same thing everywhere — a coin-colored thing is always about coins.
3. **Status colors are reserved.** Success / warning / danger mean state, never decoration, and always come with an icon or text.
4. **Light and dark are both designed.** Dark values are *chosen* steps, not inversions. Components never branch on theme; tokens do.
5. **Mobile first.** No horizontal scroll at 360px. Multi-column layouts collapse to one column under 900px. Sidebar becomes a bottom nav under 768px.
6. **Every async view has three states:** skeleton while loading, `Alert` + retry on error, `EmptyState` when there's nothing.
7. **Accessible by default.** Semantic headings, a label for every input, visible focus, `role="progressbar"` + `aria-value*` on every progress, numbers never conveyed by color alone.
8. **Calm motion.** Short, eased transitions; all durations collapse to `0ms` under `prefers-reduced-motion`.

### Naming

- Shared components: `.c-<component>`, modifiers `.c-<component>--<variant>`, parts `.c-<component>__<part>`.
- Page styles live next to the page (`src/pages/dashboard.css`) with a page prefix: `.dash-`, `.lb-`, `.auth-`, …
- Shell: `.shell-`.

---

## 2. Tokens

### 2.1 Color — neutrals & surfaces

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-bg` | `#f6f7fb` | `#0e1020` | Page background |
| `--color-surface` | `#ffffff` | `#171a2c` | Cards, sidebar, inputs |
| `--color-surface-2` | `#f1f2f8` | `#1f2338` | Subtle fills, hover rows, tab track |
| `--color-surface-3` | `#e8eaf3` | `#282d46` | Pressed, skeleton, progress track |
| `--color-border` | `#e4e6ef` | `#2a2f4a` | Card / divider borders |
| `--color-border-strong` | `#cfd3e2` | `#3a4062` | Inputs, secondary buttons |
| `--color-text` | `#14162b` | `#eceefb` | Primary text |
| `--color-text-muted` | `#5b6078` | `#a3a8c3` | Secondary text, labels |
| `--color-text-subtle` | `#676c85` | `#9097b5` | Hints, meta, chart axes (AA 4.5:1+ on bg / surface / surface-2 in both themes) |
| `--color-overlay` | `rgb(20 22 43 / .45)` | `rgb(0 0 0 / .6)` | Dialog backdrop |

### 2.2 Color — brand

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-primary` | `#4f46e5` | `#7c83f5` | Primary actions, links, active nav |
| `--color-primary-hover` | `#4338ca` | `#9198fa` | Hover of primary |
| `--color-primary-soft` | `#eef0ff` | `#23264a` | Soft buttons, selected rows, info alert |
| `--color-primary-ink` | `#3730a3` | `#b9bdff` | Primary-colored text on soft bg |
| `--color-on-primary` | `#ffffff` | `#0e1020` | Text/icons on `--color-primary` |
| `--color-focus` | `#6366f1` | `#9198fa` | Focus ring |

### 2.3 Color — gamification

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-coin` | `#f59e0b` | `#f5b13d` | Coin icons, coin progress |
| `--color-coin-soft` | `#fff6e0` | `#2e2614` | CoinPill / coin tile background |
| `--color-coin-ink` | `#8a5300` | `#f7c25a` | Coin text on soft bg |
| `--color-streak` | `#f97316` | `#fb8a3c` | Flame icons, goal ring |
| `--color-streak-soft` | `#fff0e6` | `#33211a` | StreakPill / streak tile background |
| `--color-streak-ink` | `#b4440a` | `#fdba8c` | Streak text on soft bg |

> `--color-coin` / `--color-streak` are **icon & fill** colors. Text uses the `-ink` variant (contrast).

### 2.4 Color — ranks (Bronza → Olmos)

Ranks are thresholds on lifetime coins: **Bronza 0 · Kumush 100 · Oltin 300 · Platina 700 · Olmos 1500**.

| Rank | Key | `--rank-*` light / dark | `--rank-*-soft` light / dark |
|---|---|---|---|
| Bronza | `bronze` | `#b8763a` / `#d39058` | `#f8ece1` / `#2e2219` |
| Kumush | `silver` | `#7f8aa3` / `#aab4c8` | `#eef0f5` / `#23283a` |
| Oltin | `gold` | `#d99a06` / `#f2c23a` | `#fff5d6` / `#2e2813` |
| Platina | `platinum` | `#1f9e95` / `#4fd1c5` | `#e1f5f3` / `#142b2b` |
| Olmos | `diamond` | `#4f7ef0` / `#7fa6ff` | `#e6eeff` / `#1b2545` |

**Usage:** put `.c-rank .c-rank--<key>` on a wrapper and use the resolved aliases `var(--rank)` / `var(--rank-soft)` inside it. `RankBadge`, `RankIcon`, `StatTile tone="rank"` and `ProgressBar tone="rank"` all rely on this.

### 2.5 Color — status (reserved)

| Token | Light | Dark |
|---|---|---|
| `--color-success` / `-soft` / `-ink` | `#16a34a` / `#e8f7ee` / `#15803d` | `#34d399` / `#13291f` / `#6ee7b7` |
| `--color-warning` / `-soft` / `-ink` | `#d97706` / `#fff4e0` / `#92400e` | `#fbbf24` / `#2e2512` / `#fcd34d` |
| `--color-danger` / `-soft` / `-ink` | `#dc2626` / `#fdecec` / `#b91c1c` | `#f87171` / `#2f1719` / `#fca5a5` |

### 2.6 Color — charts (validated with the dataviz validator)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--chart-minutes` | `#4f46e5` | `#7c83f5` | "Faol daqiqalar" series |
| `--chart-coins` | `#f59e0b` | `#cf8a0c` | "Coinlar" series (< 3:1 on light surface → visible value labels + table required) |
| `--chart-grid` | `#eceef5` | `#262b44` | Gridlines (hairline, solid) |
| `--chart-goal` | `#81869f` | `#767c9b` | Goal reference line (dashed) |

### 2.7 Color — chat

| Token | Light | Dark |
|---|---|---|
| `--chat-bg` | `#eef1f8` | `#11142a` |
| `--chat-bubble-own` / `-text` | `#4f46e5` / `#ffffff` | `#5b5fe0` / `#ffffff` |
| `--chat-bubble-other` / `-text` | `#ffffff` / `#14162b` | `#1f2338` / `#eceefb` |

### 2.8 Typography

Font: `--font-sans` (Inter → system UI stack), `--font-mono` for code.

| Token | Size | Typical use |
|---|---|---|
| `--text-xs` | 12px | Badges, meta, axis labels, hints |
| `--text-sm` | 14px | Buttons, labels, list rows, body in cards |
| `--text-md` | 16px | Body, card titles |
| `--text-lg` | 18px | `h3` |
| `--text-xl` | 20px | `h2`, brand |
| `--text-2xl` | 24px | Stat values, mobile `h1` |
| `--text-3xl` | 30px | `h1` |
| `--text-4xl` | 36px | Hero numbers |

Weights: `--weight-regular 400`, `--weight-medium 500`, `--weight-semibold 600`, `--weight-bold 700`.
Leading: `--leading-tight 1.2` (headings), `--leading-snug 1.35` (compact UI), `--leading-normal 1.55` (body).
Numbers that change or line up use `.tabular` (`font-variant-numeric: tabular-nums`).

### 2.9 Spacing (4px base)

| Token | Value | | Token | Value |
|---|---|---|---|---|
| `--space-1` | 4px | | `--space-6` | 24px |
| `--space-2` | 8px | | `--space-8` | 32px |
| `--space-3` | 12px | | `--space-10` | 40px |
| `--space-4` | 16px | | `--space-12` | 48px |
| `--space-5` | 20px | | `--space-16` | 64px |

Conventions: card padding `--space-5`; gap between cards `--space-6` (`--space-4` on mobile content); page gutter `--space-6` desktop / `--space-4` mobile.

### 2.10 Radius

| Token | Value | Use |
|---|---|---|
| `--radius-sm` | 8px | Small buttons, tooltips, tabs, skeleton |
| `--radius-md` | 12px | Buttons, inputs, list rows, icon tiles |
| `--radius-lg` | 16px | Cards, toasts, dialogs |
| `--radius-xl` | 24px | Hero / auth card |
| `--radius-full` | 999px | Pills, badges, progress, avatars |

### 2.11 Elevation

| Token | Light | Use |
|---|---|---|
| `--shadow-sm` | `0 1px 2px rgb(20 22 43/.06)` | Resting cards |
| `--shadow-md` | `0 4px 16px rgb(20 22 43/.08)` | Hovered cards, tooltips, logo |
| `--shadow-lg` | `0 12px 40px rgb(20 22 43/.14)` | Toasts, dialogs, sticky bars |

Dark mode uses deeper black shadows (`.3 / .35 / .5` alpha); elevation in dark relies mostly on surface steps.

### 2.12 Motion

| Token | Value | Use |
|---|---|---|
| `--duration-fast` | 120ms | Hover, color changes |
| `--duration-base` | 200ms | Card lift |
| `--duration-slow` | 320ms | Progress fill, chart bars, toast in |
| `--ease-out` | `cubic-bezier(.2,.8,.2,1)` | Default |
| `--ease-spring` | `cubic-bezier(.34,1.56,.64,1)` | Celebratory entrances (toast) |

Under `prefers-reduced-motion: reduce` all durations become `0ms`; keyframe animations (skeleton shimmer, chart grow) are switched off explicitly.

### 2.13 Layout & z-index

`--sidebar-width 248px`, `--topbar-height 64px`, `--bottom-nav-height 64px`, `--content-max 1200px`; `--z-sticky 10`, `--z-nav 20`, `--z-toast 50`.

### 2.14 Theming

Dark mode applies when the OS prefers dark **and** the user hasn't forced light (`:root:not([data-theme="light"])`), or when `data-theme="dark"` is set on `<html>` (theme toggle in the top bar, `src/state/theme.ts`).

---

## 3. Components (`src/components/ui.tsx`)

### Button

Action trigger. One `primary` per view region.

| Variant | Use when |
|---|---|
| `primary` | Main action (Kirish, Davom etish) |
| `secondary` | Neutral alternative, "Qayta urinish" |
| `soft` | Low-emphasis action inside cards/lists |
| `ghost` | Toolbar / icon actions, dismiss |
| `danger` | Destructive confirmation |

| Prop | Type | Default | Description |
|---|---|---|---|
| `variant` | `ButtonVariant` | `"primary"` | Visual style |
| `size` | `"sm" \| "md" \| "lg"` | `"md"` | Heights 32 / 40 / 48px |
| `loading` | `boolean` | — | Shows spinner, disables, sets `aria-busy` |
| `icon` | `ReactNode` | — | Leading icon (replaced by spinner when loading) |
| `block` | `boolean` | — | Full width |
| `iconOnly` | `boolean` | — | Square button; **requires `aria-label`** |
| `type` | — | `"button"` | Defaults to `button` (no accidental submits) |

States: default · hover (darker / surface-2) · active (`translateY(1px)`) · focus-visible (global focus ring) · disabled (55% opacity, not-allowed) · loading.
A11y: native `<button>`; Enter/Space; icon-only needs `aria-label`.
For navigation, use a router `<Link className="c-btn c-btn--soft c-btn--sm">` instead of a Button with `onClick={navigate}`.

| ✅ Do | ❌ Don't |
|---|---|
| Use verbs: "Davom etish", "Qayta urinish" | Two primary buttons side by side |
| Use `loading` during submits | Disable without explaining why |

### Spinner

Inline indeterminate loader with `role="status"` and an sr-only label (default "Yuklanmoqda"). Use for whole-page boot only; content areas use **Skeleton**.

### Card / CardHeader

Surface container (`section` by default; `as` = `div | article | aside`).

| Prop | Type | Default | Description |
|---|---|---|---|
| `pad` | `boolean` | `true` | `--space-5` padding |
| `interactive` | `boolean` | — | Hover lift (only if the whole card is clickable) |
| `className`, any attr | — | — | Passed through |

`CardHeader({ title, icon?, action? })` renders an `h2.c-card__title` + right-aligned action (e.g. "Hammasi →" link). Keep page `h1` → card `h2` → inner `h3`.

### Badge

Small pill label. Tones: `neutral` (default) · `primary` · `success` · `warning` · `danger` · `coin` · `streak`. Sizes `md` (24px) / `lg` (32px). Props: `tone`, `size`, `icon`, `title`.
Status tones must carry a glyph or word (▲ 12%, "Tugallandi"), never color only.

### CoinPill / StreakPill

Preset badges: `CoinPill({ value, size })` (Coins icon, `uz-UZ` formatted, sr-only " coin"), `StreakPill({ days, size })` (Flame icon + "kun"). Use in the top bar and wherever a compact balance is shown.

### RankBadge / RankIcon

`RankBadge({ rank: { key, name }, size: "md" | "lg" })` — rank-soft pill with Medal (Bronza–Oltin) or Gem (Platina, Olmos) icon in `--rank` color + name in text color.
`RankIcon({ rank, size })` — icon only; pair with sr-only/`title` name when used alone (e.g. narrow list rows).
Both set `.c-rank--<key>` themselves.

| ✅ Do | ❌ Don't |
|---|---|
| Show the name — color alone doesn't identify a rank | Recolor rank colors per page |

### ProgressBar

Linear determinate progress. `role="progressbar"`, `aria-valuemin/max/now`, **`label` required**.

| Prop | Type | Default |
|---|---|---|
| `value` | `number` (0–100, clamped & rounded) | — |
| `tone` | `primary \| success \| coin \| streak \| rank` | `primary` |
| `size` | `sm (6px) \| md (8px) \| lg (12px)` | `md` |
| `label` | `string` | required |

`tone="rank"` needs an ancestor with `.c-rank--<key>`. Pair with a visible number ("42%", "120 coin qoldi").

### ProgressRing

Circular determinate progress with centered children. Props: `value`, `size` (72), `stroke` (8), `color` (token string, e.g. `"var(--color-streak)"`), `label` (required), `children`. Same ARIA as ProgressBar. Used for the daily goal (top bar 36px, dashboard 56px).

### Avatar

Initials circle (`aria-hidden`; the name must be visible next to it). Props: `name`, `id` (picks a stable background), `size` `sm 28 / md 36 / lg 48`.

Colors come from tokens only: background `var(--avatar-N)` with `N = |id| % 8 + 1`, initials `--color-on-avatar`. Every pair is at least 4.5:1.

| Token | Light | Dark |
|---|---|---|
| `--color-on-avatar` | `#ffffff` | `#ffffff` |
| `--avatar-1` | `#4f46e5` | `#4338ca` |
| `--avatar-2` | `#047857` | `#047857` |
| `--avatar-3` | `#b45309` | `#b45309` |
| `--avatar-4` | `#db2777` | `#be185d` |
| `--avatar-5` | `#0e7490` | `#0e7490` |
| `--avatar-6` | `#7c3aed` | `#6d28d9` |
| `--avatar-7` | `#c2410c` | `#c2410c` |
| `--avatar-8` | `#2563eb` | `#1d4ed8` |

### Field / Input / Textarea

`Field({ label, hint?, error?, children })` — render-prop that wires `id`, `aria-invalid`, `aria-describedby` into the control. Error replaces hint and is styled `--color-danger-ink`.

```tsx
<Field label="Username" hint="3–32 ta lotin harfi, raqam yoki _" error={errors.username}>
  {(p) => <Input {...p} name="username" autoComplete="username" value={v} onChange={…} />}
</Field>
```

States: default · hover (border subtle) · focus (primary border + 3px primary-soft ring) · invalid (danger border) · disabled.
Validation: validate on blur and on submit (not on every keystroke before first blur); mirror backend rules; map server `details[].path` to fields; show anything unmapped in a danger `Alert` above the form.

### Skeleton

Shimmering placeholder (`aria-hidden`). Props `width`, `height`, `radius`. Mirror the real layout (same cards, same rows); set `aria-busy="true"` on the skeleton container. Shimmer stops under reduced motion.

### EmptyState

Centered icon + title + optional text + action. Props: `icon`, `title`, `children`, `action`. Always offer the next step ("Kurslarni ko'rish").

### Alert

Inline message. Tones `info` (default) · `success` · `warning` · `danger`. `danger` uses `role="alert"`, others `role="status"`. For load errors combine with a "Qayta urinish" button.

### StatTile

KPI tile: icon square + label + big value + meta + optional children.

| Prop | Type | Default | Description |
|---|---|---|---|
| `icon` | `ReactNode` | — | Decorative (aria-hidden) |
| `label` | `string` | — | e.g. "Streak" |
| `value` | `ReactNode` | — | Big tabular value |
| `meta` | `ReactNode` | — | Secondary line |
| `tone` | `primary \| coin \| streak \| rank` | `primary` | Icon tile colors |
| `rank` | `RankKey` | — | Required with `tone="rank"` (adds `.c-rank--<key>`) |
| `children` | `ReactNode` | — | Extra content, e.g. a ProgressBar |

### Tabs

Button tabs: `Tabs({ value, onChange, items, label })` → `role="tablist"` / `role="tab"` + `aria-selected`. For route tabs use `<NavLink className="c-tab">` (`.active` styled the same).

### ConfirmDialog

Native `<dialog>` modal (focus trap + Esc for free). Props: `open`, `title`, `children`, `confirmLabel` ("Tasdiqlash"), `cancelLabel` ("Bekor qilish"), `danger`, `onConfirm`, `onClose`. Confirm button autofocuses.

### ToastProvider / useToast

`const toast = useToast(); toast({ tone, title, body? })`. Tones `info · success · danger · coin · streak`. Max 4 visible, auto-dismiss 5s, close button, live region `aria-live="polite"`. Bottom-right desktop; above the bottom nav on mobile.
Use for events that happen *to* the user (coins earned, goal reached), not for form validation.

---

## 4. Patterns

### 4.1 App shell

- **≥ 768px:** sticky left sidebar (brand, nav links with active `primary-soft` pill, user card with RankBadge, "Chiqish") + sticky translucent top bar (daily goal ring + timer, StreakPill, CoinPill, theme toggle).
- **< 768px:** sidebar hidden; mobile logo in the top bar; fixed **bottom nav** with the 5 NAV items flagged `mobile: true` (icon + label). Content gets extra bottom padding so nothing hides behind it; sticky/fixed page elements offset by `--bottom-nav-height`.
- Content max width `--content-max`, centered.

### 4.2 Page layout

Two-column pages (Dashboard, Leaderboard): `minmax(0,2fr) minmax(0,1fr)` from 1080px (sidebar takes 248px, so the main column needs that width), one column below. The side column is `position: sticky` under the top bar on desktop. Always `minmax(0, …)` / `min-width: 0` so long text truncates instead of overflowing.

### 4.3 StatTile row

Grid of 4 tiles: Streak (`streak`), Coins (`coin`), Rang (`rank` + RankBadge + rank ProgressBar + "N coin qoldi"), Bugungi maqsad (ProgressRing + `mm:ss / 15:00`). Container query: 1 column < 440px container, 2 columns ≥ 440px, 4 columns ≥ 1000px.

### 4.4 Charts

- Inline SVG, one series per chart; **never dual-axis** — two measures = two charts.
- Single series → no legend box; the title names it (with a short line key in the series color).
- Bars: ≤ 24px wide, 4px rounded top, square on the baseline, ≥ 2px gap; non-current bars at reduced opacity, today's bar full strength.
- Grid: `--chart-grid` hairlines, solid; axis text `--color-text-subtle`, `--text-xs`. Reference/goal line: dashed `--chart-goal` with a text label.
- Text (values, axis, tooltip) uses **text tokens**, never the series color. Label selectively: today + max only.
- Hover/focus tooltip per bar; hit target = the whole day slot (taller and wider than the bar); each slot focusable with a descriptive `aria-label`.
- Every chart has an sr-only `<table>` with the same data.
- Responsive: viewBox width follows the container (ResizeObserver) so text stays 1:1.
- Bars grow in on mount; disabled under reduced motion.
- Comparison to previous period as a Badge: `success` "▲ 12%", `danger` "▼ 8%", neutral "—" when there's no baseline.

### 4.5 Leaderboard rows & podium

Row = position · Avatar · name + @username · RankBadge (RankIcon under 560px) · coins. The current user's row gets `primary-soft` + inset ring + "Siz" badge + `aria-current`. Podium DOM order is 1-2-3 (reading order), visual order 2-1-3 via CSS `order`, steps colored by each user's rank. When the user's row is off-screen, a sticky "Sizning o'rningiz" bar shows their position with a "Ko'rish" jump.

### 4.6 Loading / error / empty

| State | Pattern |
|---|---|
| Loading (first) | Skeleton mirroring the final layout; container `aria-busy` |
| Loading (refresh) | Keep old data visible |
| Error, no data | Danger `Alert` with the server message + secondary "Qayta urinish" |
| Error, stale data | Alert above the still-visible data |
| Empty | `EmptyState` with a next-step action |

### 4.7 Forms (auth)

Split layout: brand panel (primary gradient, `--color-on-primary` text) + form card. Under 900px the brand panel collapses to a compact header with icon chips. Inline field errors (blur/submit), server errors in a danger Alert with field-mapped details, `autocomplete` attributes set, password visibility toggle (`aria-pressed`).

### 4.8 Toasts & celebrations

Goal reached → `streak` toast ("Kunlik maqsad bajarildi! 🔥 N kunlik streak", "+X coin"). Coins earned → `coin` toast. Errors from background actions → `danger` toast.

### 4.9 Onboarding (first visit)

`src/components/onboarding/Onboarding.tsx` — `useOnboarding(userId, hasEnrollments)` + `OnboardingCard` + `OnboardingLink`.

- Opens automatically on the Dashboard only for users **with no enrollments** who haven't dismissed it. Dismissal is stored per user in `localStorage["bilim:onboarding:v1:<userId>"] = "dismissed"` (all storage access in `try/catch`; blocked storage just means the guide shows again).
- 5 steps as a vertical timeline (`<ol>`; each step = icon tile + "N-qadam" eyebrow + `h3` + one sentence): Kursga yoziling → Video darsni ko'ring → Battle'da g'olib bo'ling (+ O'yinlar) → Coin va streak yig'ing (kunlik maqsad from `goalSeconds`, + Vazifalar) → Rangingizni oshiring (RankBadge ladder Bronza → Olmos, names always visible).
- Actions: primary "Kurs tanlash" (only without enrollments) + "Tushunarli"; icon-only close (`aria-label="Qo'llanmani yopish"`).
- Closed → a ghost "Qanday ishlaydi?" button under the greeting reopens it. Focus: reopening moves focus to the card's `h2` (`tabIndex=-1`); closing returns focus to "Qanday ishlaydi?".
- Colors: tokens only (`--color-primary-soft` → `--color-surface` gradient, step tiles reuse primary / accent / streak / coin soft+ink pairs).

### 4.10 Empty states in use

Every empty state names what's missing **and** offers the next action:

| Where | Title | Action |
|---|---|---|
| Dashboard · Mening kurslarim | Hali kursga yozilmagansiz | Kurslarni ko'rish |
| Dashboard · Reyting | Reyting hali bo'sh | Kurslarni ko'rish |
| Dashboard · Haftalik o'sish | Bu hafta hali faollik yo'q | (text: dars ko'ring / Battle o'ynang) |
| Leaderboard (nobody) | Reyting hali bo'sh | Kurslarni ko'rish |
| Leaderboard (only me) | Hozircha reytingda faqat siz bor | Kurslarga o'tish |
| Community · empty channel | Hali xabar yo'q | Birinchi xabarni yozish (focuses the composer) |
| Achievements · none unlocked | Hali yutuq ochilmagan — birinchisi yaqin! (+ closest achievement) | Darsni boshlash |

---

## 5. Accessibility rules

1. **Skip link.** `AppShell` renders "Asosiy kontentga o'tish" as the first Tab stop (`.shell-skip`, hidden off-screen until focused). It focuses `<main id="main" tabIndex={-1}>` without changing the URL. Don't put focusable elements before it.
2. **Visible focus everywhere.** Global `:focus-visible` = 2px `--color-focus` outline, offset 2px (≥ 3:1 on every surface in both themes). Never write `outline: none` without a `:focus-visible` replacement. Inputs use a 2px primary ring (border + 1px inset shadow) plus a soft halo. Programmatic focus targets (`tabIndex={-1}` headings, `<main>`) may drop the ring on `:focus` but keep it on `:focus-visible`.
3. **Names for icon-only controls.** `Button iconOnly` and icon-only links always get `aria-label` (Yopish, Yuborish, Javob berish, Tahrirlash, O'chirish, Kanallarga qaytish, theme toggle, notifications with unread count). Icons inside labelled controls are `aria-hidden`.
4. **Progress is exposed.** `ProgressBar` / `ProgressRing` render `role="progressbar"` with `aria-valuemin/max/now` and a required `label`; always pair with a visible number.
5. **Form labels.** Every input has a `<label>` (visible via `Field`, or `.sr-only` + `htmlFor` where the design has none, e.g. the chat composer, whose label also says what it does: "Xabar yozing" / "…ga javob yozing" / "Xabarni tahrirlash"). Placeholder is never the label.
6. **Live regions are quiet.** Use one polite `.sr-only` region per widget and announce *events*, not ticks. Battle announces the question when it appears and the round result once; the countdown is `role="timer" aria-live="off"` (read on demand, never every second); the bot's answer isn't announced mid-question. Chat history is `role="log" aria-live="off"`; new messages go through the announce region.
7. **Keyboard parity.** Everything clickable is a `<button>`/`<a>`. Battle: options are buttons (Tab + Enter/Space), plus `1–4` shortcuts (`aria-keyshortcuts`, ignored while typing in a field); focus moves to the question heading on each new question and to the result on finish.
8. **Color is never the only signal.** Ranks show their name; growth badges show ▲/▼ + sr-only text; Battle's picked answer shows a ✓/✗ glyph + sr-only "to'g'ri/noto'g'ri" next to the green/red state; streak days have an `aria-label` per day.
9. **Reduced motion.** Duration tokens collapse to 0ms; `base.css` adds a `prefers-reduced-motion` safety net (all animations/transitions ≈ 0, `animation-iteration-count: 1`, except the spinner which slows down). In JS use `scrollBehavior()` from `src/lib/motion.ts` for `scrollIntoView` instead of hard-coding `"smooth"`. Decorative motion (confetti, dots, chart grow) is also turned off explicitly in page CSS.
10. **Contrast.** New colors are tokens only. Text uses `--color-text`, `-muted`, `-subtle` (all ≥ 4.5:1 on bg/surface/surface-2 and on `--color-primary-soft`) or the `-ink` variant of a soft background; `--color-coin` / `--color-streak` are for icons and fills only.
