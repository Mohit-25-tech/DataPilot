# DataPilot — Phase 13B.1: UI/UX Research & Design System Proposal

> **Status:** Proposal awaiting user approval. No frontend code has been modified, no packages have been installed, and no backend code has been changed.
>
> **Research transparency note:** Chrome remote debugging (`DevToolsActivePort`) was unavailable during this research pass, so live browser screenshots of `reactbits.dev`, `motionsites.ai`, and `21st.dev` were **not** captured. All component names, categories, URLs, pricing models, and licenses below are grounded in live web search results and repository inspection. No inaccessible templates or invented component slugs are claimed as visually inspected.

---

## 1. Existing Frontend UI/UX Audit

### Audited Files
- Styles & fonts: [globals.css](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/frontend/app/globals.css), [layout.tsx](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/frontend/app/layout.tsx), [package.json](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/frontend/package.json)
- Public & auth routes: [page.tsx](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/frontend/app/page.tsx), [auth-form.tsx](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/frontend/components/auth-form.tsx)
- Shell & UI primitives: [app-shell.tsx](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/frontend/components/app-shell.tsx), [button.tsx](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/frontend/components/ui/button.tsx), [badge.tsx](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/frontend/components/ui/badge.tsx), [card.tsx](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/frontend/components/ui/card.tsx)
- Feature views: `overview.tsx`, `workspace.tsx`, `query-results.tsx`, `query-history.tsx`, `saved-queries.tsx`, `dashboards.tsx`, `explorer.tsx`, `connections.tsx`, `inspector.tsx`, `observability.tsx`, `evaluation.tsx`, `settings.tsx`
- Existing design doc: [design-system.md](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/docs/design-system.md) (references obsolete `frontend/src/style.css`; actual stylesheet is `frontend/app/globals.css`).

### Current Strengths (Preserve)
- Working dark/light token switching via `html.light` and Supabase-persisted user theme preference.
- Clean separation between public routes, auth routes, and `/app` protected workspace.
- Strong functional hygiene: honest empty/unavailable states, no fake metrics or hardcoded analytics, `prefers-reduced-motion` guard, server-side SQL validation feedback, CSV export, keyboard send (`Enter` / `Shift+Enter`), cancellation via `AbortController`, and live elapsed-seconds indicator.
- Existing modern stack already installed in `frontend/package.json`: Next.js `^16.5.3`, React `19`, Tailwind CSS `^4.3.5`, `motion` `^15.0.3`, `lucide-react` `^1.94.0`, `recharts` `^3.11.3`, `@tanstack/react-query` `^5.108.9`, `class-variance-authority`, `clsx`, `tailwind-merge`, `@radix-ui/react-slot`.

### Root Causes of the "Generic AI-Generated Dashboard" Feel
| Issue | Exact Location | Impact |
| --- | --- | --- |
| **Unloaded webfont** | `globals.css:62`, `layout.tsx` | Declares `Inter` in CSS without loading it via `next/font/google`, falling back to Windows Segoe UI / system sans. No dedicated monospace webfont for SQL/IDs/metrics. |
| **Cliché dark-navy + periwinkle + cyan glow** | `globals.css:30-43` | `#090d16` + `#8da6ff` + `#7ce4d4` + `blur-3xl` radial orb + blue-gradient `.brand-mark` is the default "AI startup" palette. |
| **Excessive card boxing & drop shadows** | `globals.css:93-95`, every view | `.panel` puts `border-radius: 16px` and `box-shadow: 0 16px 42px rgb(0 0 0 / .22)` around almost every section and KPI card, flattening hierarchy. |
| **Oversized spacing & sparse topbar/sidebar chrome** | `globals.css:69-90` | 84px sidebar header, 76px topbar, 42px top content padding, 42px tall nav rows — wastes vertical space on laptops (1366×768 / 1440×900) and pushes analytical data below the fold. |
| **Repeated eyebrow + generic marketing headline formula** | Every page | All 11 app pages repeat uppercase colored eyebrow + big `clamp(27px, 3vw, 36px)` tagline (`"Good to have you here."`, `"Ask your data anything."`, `"Every step, accounted for."`, `"Know your data."`, `"See the whole picture."`, `"Measure what matters."`, `"Make it yours."`). Feels like a marketing brochure inside a data tool. |
| **Single-hue charts & unstyled Recharts tooltips** | `query-results.tsx:31`, `observability.tsx`, `evaluation.tsx` | Default white Recharts `<Tooltip />` clashes sharply with dark surfaces; pie chart hardcodes 8 unrelated pastel hexes; no custom theme-aware tooltip component. |
| **Missing essential UI primitives** | `components/ui/` | Only `Button`, `Badge`, and `Card` exist. Native `<select>`, inline `confirmDelete` button swaps, inline status strings (no toasts), and zero `Cmd+K` command palette, `Dialog`, `Sheet`, `Tabs`, `Tooltip`, or `DataTable` controls. |
| **Naive SQL highlighter** | `query-results.tsx:12-18` | Regex tokenizes only 26 keywords with hardcoded `#b4a6ff` / `#83d8b3` / `#f0bd7a` (breaks light-mode contrast and misses SQL comments, PostgreSQL syntax, functions, line numbers). |
| **Flat radial SVG relationship map** | `explorer.tsx:11-16` | Simple ellipse layout overlaps arrow lines and labels as table counts grow, with no zoom/focus highlight of connected tables. |
| **Oversized landing hero mock** | `app/page.tsx:13` | Placeholder gray bars (`h-2.5 bg-muted`) and CSS-bar chart look fabricated compared to an honest product architecture preview showing real SQL + AST guardrail flow. |
| **Raw JSX single-line formatting & duplication** | `overview.tsx`, `inspector.tsx`, `observability.tsx`, etc. | Several components are dense minified-style single-line JSX files, increasing maintenance friction. |

### Reference Product Pattern Synthesis
Patterns distilled from industry leaders (adapting principles, not copying brands):
- **Linear:** Neutral near-black void (`#08090a` / `#0f1011`), hairline `1px` borders instead of drop shadows, aggressive tight display tracking, compact 240px/220px sidebar, `Cmd+K` command palette as primary router.
- **Vercel (Geist):** Crisp surface ladder, `Geist Sans` + `Geist Mono` pairing, tabular numerals, minimal ink-forward hierarchy where borders and whitespace communicate structure, high-contrast light mode (`#fafafa` / `#171717`).
- **Supabase:** Calm matte dark graphite surfaces with disciplined PostgreSQL-inspired emerald accent (`#3ecf8e` dark / deep accessible emerald light), clean table explorer & connection management density, honest status dots.
- **Hex:** 3-pane analytics workspace rhythm (navigation rail | primary query/result canvas | contextual inspector/schema drawer), clear cell headers binding question → SQL → validation → result → chart, restrained functional status colors.
- **ChatGPT:** Centered, readable prompt composer with docked bottom input inside a focused conversation stream, unobtrusive suggested prompts, clear user-vs-assistant typographic contrast without cartoon bubbles.
- **Metabase:** Purpose-built BI dashboard density, aligned numeric table columns, clear chart legends and empty/error states, calm non-animated data refreshes.

---

## 2. Selected Template & Component References

> **License policy:** Prefer **free, open-source** components (MIT or MIT + Commons Clause). **Do not purchase** paid packs or MotionSites subscriptions.

### Reference Table

| # | Name | Exact Source URL | Preview / Screenshot | Reason for Selection | Target DataPilot Page(s) | Dependencies | Next.js 16 / TS | A11y Considerations | License / Cost | Required Customization |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **shadcn/ui Command** (`cmdk`) | https://ui.shadcn.com/docs/components/command | Text docs inspected; no browser screenshot | Global `⌘K` / `Ctrl+K` navigation, switch DB connections, jump to saved queries, run workspace actions. | App shell (global `Cmd+K`), `/app/explorer` quick jump | `cmdk`, `@radix-ui/react-dialog` (if Dialog wrapper used) | Yes (TS, React 19, Tailwind v4) | Built-in combobox ARIA roles, full arrow/Enter/Esc keyboard nav, focus restoration. | MIT / **Free** | Wire to Next.js router, active connection context, and existing query client cache. |
| 2 | **shadcn/ui Dialog** | https://ui.shadcn.com/docs/components/dialog | Text docs inspected; no browser screenshot | Replaces cramped inline forms & inline delete buttons with focused modals and confirmation dialogs. | `/app/connections`, `/app/saved`, `/app/dashboards`, `/app/history` | `@radix-ui/react-dialog` | Yes | Focus trap, `aria-labelledby`, `Esc` close, inert background. | MIT / **Free** | Restyle with hairline border, tighter padding, and DataPilot surface tokens. |
| 3 | **shadcn/ui Sheet** | https://ui.shadcn.com/docs/components/sheet | Text docs inspected; no browser screenshot | Accessible mobile navigation drawer and desktop contextual inspector / schema detail drawer. | App shell mobile nav, `/app/workspace` inspector drawer, `/app/explorer` | `@radix-ui/react-dialog` | Yes | Same Radix focus trap & keyboard handling as Dialog; announces open state. | MIT / **Free** | Set `side="left"` for mobile nav and `side="right"` for contextual details. |
| 4 | **shadcn/ui Sonner** (`sonner`) | https://ui.shadcn.com/docs/components/sonner | Text docs inspected; no browser screenshot | Replaces ephemeral inline green/red paragraphs across 5 pages with consistent non-blocking toasts. | Global (save query, copy SQL, connection test, delete, preferences, errors) | `sonner` | Yes | `aria-live="polite"` / `assertive` announcements; respects `prefers-reduced-motion`. | MIT / **Free** | Theme-sync with dark/light root class; never show success before API resolves. |
| 5 | **shadcn/ui Table** | https://ui.shadcn.com/docs/components/table | Text docs inspected; no browser screenshot | Consistent dense data table markup with sticky header, right-aligned numbers, and clean scroll containers. | `/app/workspace` results, `/app/explorer` columns, `/app/history`, `/app/evaluation` | None (pure React + Tailwind) | Yes | Semantic `<table>`, `<thead>`, `<th scope="col">`, caption/aria-label. | MIT / **Free** | Add tabular-nums alignment, sort indicators, row-click affordance, compact density toggle. |
| 6 | **shadcn/ui Tabs** | https://ui.shadcn.com/docs/components/tabs | Text docs inspected; no browser screenshot | Clean switching between Results / Chart / SQL / Trace without cluttering the viewport with stacked panels. | `/app/workspace`, `/app/explorer` (Columns / Map / Relations), `/app/settings` | `@radix-ui/react-tabs` | Yes | `role="tablist"`, arrow-key tab navigation, proper `aria-controls`. | MIT / **Free** | Style as crisp underline or compact segmented bar (no puffy pills). |
| 7 | **shadcn/ui Tooltip** | https://ui.shadcn.com/docs/components/tooltip | Text docs inspected; no browser screenshot | Collapsed-sidebar labels, truncated SQL/cell value previews, icon button hints, and metric definitions. | App shell (collapsed rail), tables, chart headers | `@radix-ui/react-tooltip` | Yes | Hover + keyboard focus trigger, `Esc` dismiss, `TooltipProvider` at root. | MIT / **Free** | Use compact delay (`250ms`) and high-contrast border surface. |
| 8 | **shadcn/ui Skeleton** | https://ui.shadcn.com/docs/components/skeleton | Text docs inspected; no browser screenshot | Layout-matched loading placeholders replacing generic boxes so pages don't jump on load. | All `/app/*` pages | None (pure CSS/Tailwind) | Yes | Pair with `aria-busy="true"` container and `sr-only` status text; calm opacity pulse under reduced motion. | MIT / **Free** | Replace bright shimmer gradient with subtle surface-step pulse. |
| 9 | **shadcn/ui Select** | https://ui.shadcn.com/docs/components/select | Text docs inspected; no browser screenshot | Replaces inconsistent native `<select>` elements for DB switcher, TLS mode, filters, and chart type. | Topbar DB selector, `/app/history` filters, `/app/connections`, `/app/settings`, `/app/dashboards` | `@radix-ui/react-select` | Yes | Proper listbox semantics, typeahead search, keyboard selection. | MIT / **Free** | Compact `h-8` / `h-9` variants matching control scale. |
| 10 | **React Bits — `BlurText`** | https://reactbits.dev/text-animations/ | Search result verified; no browser screenshot | Subtle crisp entrance on public landing hero headline only (never inside `/app`). | Landing page (`/`) hero `<h1>` only | `motion` (already installed) | Yes (`TS-TW` flavor) | Ensure immediate readable text for screen readers & instant fallback under `prefers-reduced-motion`. | MIT + Commons Clause / **Free** (cannot resell component source) | Shorten duration (`< 0.5s`), subtle y-offset + slight blur, disable completely when reduced motion is preferred. |
| 11 | **React Bits — `DotGrid` / `Squares`** | https://reactbits.dev/backgrounds/ | Search result verified; no browser screenshot | Very subtle monochrome/emerald hairline grid atmosphere behind landing hero (replaces generic `blur-3xl` blue orb). | Landing page (`/`) hero backdrop only | Canvas / CSS (zero extra heavy deps in Tailwind variant) | Yes (`TS-TW` flavor) | `aria-hidden="true"`, `pointer-events-none`, low opacity (`<= 0.12`), static fallback on reduced motion. | MIT + Commons Clause / **Free** | Strip loud cursor trails; keep calm, architectural, low-CPU static/subtle grid. |
| 12 | **React Bits — `SpotlightCard`** | https://reactbits.dev/components/ | Search result verified; no browser screenshot | Restrained hover-edge lighting on the 3 core feature cards on the public landing page only. | Landing page (`/`) feature cards | CSS custom props + React pointer handler (no extra dep) | Yes (`TS-TW` flavor) | Purely decorative (`pointer-events` safe), never affects contrast or focus ring. | MIT + Commons Clause / **Free** | Reduce glow intensity to 6–8% opacity matching emerald/graphite border token. |
| 13 | **React Bits — `CountUp`** *(optional)* | https://reactbits.dev/ | Search result verified; no browser screenshot | Listed for awareness only — **do not use** inside analytical tables or live KPI dashboards (violates calm data rule). | Not recommended for `/app`; optional only if non-fabricating numeric display ever needed on `/`. | `motion` / RAF | Yes | Must expose final value immediately to assistive tech. | MIT + Commons Clause / **Free** | **Intentionally excluded** from workspace dashboards to avoid fake motion during refresh. |
| 14 | **21st.dev — `ai-prompt-box` pattern** | https://21st.dev/s/ai-chat | Search result verified; no browser screenshot | Auto-growing composer, keyboard hint badge, attached active-DB pill, stop/cancel morphing action. | `/app/workspace` prompt composer | Existing `lucide-react` + `motion` | Yes (React/TS/Tailwind) | Proper `<label>`, `aria-keyshortcuts`, live elapsed status, disabled empty submit. | Community (verify exact author license before copying; pattern reimplemented cleanly in-house) / **Free** | Reimplement using existing tokens & `AbortController` — omit unneeded voice/file-upload buttons DataPilot doesn't support. |
| 15 | **21st.dev — `beui-code-block` / Shiki SQL pattern** | https://21st.dev/s/data-table & search-verified `code-block` | Search result verified; no browser screenshot | Clean SQL viewer with line numbers, dialect badge (`SQLite` / `PostgreSQL`), copy feedback, and theme-aware syntax colors. | `/app/workspace`, `/app/history`, `/app/saved`, `/app/inspector` | Pure lightweight tokenizer OR `shiki` (MIT; optional) | Yes (React/TS/Tailwind) | High-contrast tokens in **both** dark & light themes; keyboard-copyable button with `aria-live`. | MIT (check individual 21st.dev author) / **Free** | Prefer extending our zero-dependency tokenizer with CSS-var theme tokens first (dark+light safe, 0 bundle bloat); evaluate `shiki` only if needed later. |
| 16 | **21st.dev — `timeline` pattern** | https://21st.dev/ | Search result verified; no browser screenshot | Clean proportional Gantt/waterfall step timeline showing real backend node latencies (not just identical dot rows). | `/app/inspector` execution timeline | None (pure CSS proportional bar + existing `motion`) | Yes | Show exact ms values and status text alongside color bar; never rely on color alone. | Pattern only / **Free** | Render real `step.duration_ms / total_latency_ms` proportional bars so bottlenecks jump out visually. |
| 17 | **21st.dev — `command-palette` & `sidebar` patterns** | https://21st.dev/s/command-palette, https://21st.dev/s/sidebar | Search result verified; no browser screenshot | Grouped, compact Linear-style rail sidebar + keyboard-first `⌘K` overlay. | App shell across all `/app/*` routes | `cmdk`, `@radix-ui/react-tooltip`, `@radix-ui/react-dialog` | Yes | `aria-current="page"`, keyboard roving/tab order, skip link, mobile sheet. | Pattern only / **Free** | Adopt layout density and active-indicator restraint without liquid-glass effects. |
| 18 | **MotionSites.ai** *(inspiration only)* | https://motionsites.ai/ , https://motionsites.ai/templates | Search result verified; full library paid/prompt-gated | Reviewed for SaaS landing hero rhythm & section pacing only. | None copied directly | N/A | N/A (AI prompt templates) | N/A | **Paid** for full access (packs ~$49–$149, quarterly ~$129, yearly ~$279, lifetime ~$399); limited free tier | **Do not purchase or copy.** Reference structure conceptually only; build clean original Next.js code. |

*(Note: Individual `21st.dev` community author URLs could not be opened directly in-browser due to unavailable Chrome remote debugging; therefore we recommend referencing their verified **patterns** and implementing clean, license-clean originals using MIT shadcn/ui primitives + React Bits `TS-TW` free components only where noted.)*

---

## 3. Three Proposed Visual Directions

### Direction A — **Graphite & Emerald Technical SaaS** *(Recommended)*
Inspired by **Supabase + Linear + Hex**: disciplined dark graphite surfaces, hairline `1px` borders, crisp ink contrast, single restrained emerald signal accent paired with cool slate neutrals.

- **Dark palette:**
  - Canvas `--background`: `#0B0D0F`
  - Sidebar `--sidebar`: `#0E1114`
  - Surface 1 `--card`: `#12161A`
  - Surface 2 `--secondary`: `#181D23`
  - Border `--border`: `#232A32` (subtle hover `#303945`)
  - Text `--foreground`: `#EDF1F5` | Muted `--muted-foreground`: `#8B98A5`
  - Primary `--primary`: `#2ECF8E` (emerald) | Primary fg: `#062016`
  - Accent/info `--accent`: `#3B82F6` (restrained link/chart pair only)
  - Warning: `#E5A93C` | Destructive: `#E55865`
- **Light palette:**
  - Canvas: `#F8F9FA` | Sidebar: `#F1F3F5` | Card: `#FFFFFF` | Surface 2: `#ECEFF2`
  - Border: `#DFE4E9` | Text: `#14191F` | Muted: `#5A6572`
  - Primary: `#0E8F5B` (WCAG AA compliant on white) | Primary fg: `#FFFFFF`
  - Warning: `#A66A00` | Destructive: `#C22D3C`
- **Typography:** `Geist` (or `Inter` via `next/font/google`) for UI + `Geist Mono` / `JetBrains Mono` for SQL, IDs, latencies, and tabular KPI numerals. Tight heading tracking (`-0.03em`).
- **Layout:** Compact 232px collapsible left rail (56px collapsed), crisp 52px topbar with breadcrumb + `⌘K` search button + DB switcher pill, tighter 24px content padding. Flat hairline panels with no heavy drop shadows.
- **Component styling:** `8px` (`rounded-md`) inputs/buttons, `10px` (`rounded-lg`) cards, `1px` border elevation ladder, subtle segmented controls instead of bubbly pills.
- **Chart palette (colorblind-friendly, dual dark/light safe):**
  1. Emerald `#2ECF8E` / `#0E8F5B`
  2. Steel Blue `#5B9BF0` / `#2563EB`
  3. Amber `#E5A93C` / `#B45309`
  4. Slate Violet `#9B8CF2` / `#6D28D9`
  5. Coral `#E57A6A` / `#C2410C`
  6. Teal `#38B2AC` / `#0F766E`
- **Animation:** Marketing page only: subtle `BlurText` headline + faint static/slow `DotGrid`. Workspace: zero decorative motion; `120–180ms` opacity/border transitions and smooth Radix overlays only; full `prefers-reduced-motion` support.
- **Visual references:** Supabase Studio, Linear, Hex dark notebook mode, Vercel Geist density.

### Direction B — **Minimal Monochrome Enterprise Analytics**
Inspired by **Vercel Geist strict monochrome**: near-zero color outside semantic status dots and charts.

- **Dark palette:** Canvas `#0A0A0A`, Sidebar `#0D0D0D`, Card `#121212`, Surface 2 `#1C1C1C`, Border `#262626`, Text `#FAFAFA`, Muted `#8A8A8A`, Primary `#FAFAFA` (`#0A0A0A` fg), Status-only Emerald `#22C55E` / Amber `#F59E0B` / Red `#EF4444`.
- **Light palette:** Canvas `#FAFAFA`, Card `#FFFFFF`, Surface 2 `#F2F2F2`, Border `#E5E5E5`, Text `#111111`, Muted `#666666`, Primary `#111111` (`#FFFFFF` fg).
- **Typography:** `Geist` + `Geist Mono`. Ultra-clean Swiss spacing and tabular numerals.
- **Layout & components:** Ultra-crisp `6px` radii, flat `1px` dividers, strong monochrome button hierarchy (black/white primary CTA, hairline outline secondary).
- **Chart palette:** Neutral slate gradient + single cobalt `#3B82F6` highlight series + semantic red/green deltas.
- **Animation:** Strictly functional micro-transitions (`120ms`). Almost no landing decoration.
- **Tradeoff:** Feels ultra-precise and trustworthy, though slightly sterile/generic when distinguishing DataPilot from developer hosting consoles (like Vercel itself).

### Direction C — **Modern Editorial Analytics Workspace**
Inspired by **warm-toned modern knowledge tools (Notion/Readwise/Hex light editorial)**: distinctive off-white paper light mode, warm charcoal dark mode, refined serif display headings paired with geometric sans body.

- **Dark palette:** Canvas `#141311`, Sidebar `#191715`, Card `#1E1C19`, Border `#2F2B26`, Text `#F4F1EA`, Muted `#A1998E`, Primary `#D97745` (terracotta) / `#4FA381` (sage).
- **Light palette:** Canvas `#FAF8F4`, Sidebar `#F3EFE8`, Card `#FFFFFF`, Border `#E5DFD5`, Text `#1F1D19`, Muted `#6B6359`, Primary `#B85A2A`, Accent `#2F7A5E`.
- **Typography:** `Instrument Serif` or `Newsreader` for landing/auth display headlines only; `Inter` for dense workspace UI; `JetBrains Mono` for SQL.
- **Layout & components:** Editorial wide reading column for landing page & AI explanations, crisp structured tables/cards for analytical views.
- **Chart palette:** Sage, terracotta, slate blue, ochre, plum, muted gray.
- **Animation:** Gentle ease-out fade reveals on landing.
- **Tradeoff:** Very memorable brand on the landing page, but warm/serif aesthetics feel slightly softer and less aligned with a technical SQL/observability/PostgreSQL security tool than Direction A.

### Recommendation: **Direction A — Graphite & Emerald Technical SaaS**
- Directly communicates **trust, read-only database safety, and technical precision** (emerald = verified/validated/PostgreSQL-safe; graphite = calm, low-fatigue extended analysis).
- Escapes the cliché "AI purple/blue-glow" aesthetic immediately while keeping the dashboard familiar to engineers and analysts coming from Supabase, Linear, and Hex.
- Pairs cleanly with high-contrast light mode (`#F8F9FA` / `#0E8F5B`) and supports colorblind-safe Recharts visualizations.
- Requires zero experimental CSS effects or heavy WebGL shaders.

---

## 4. Recommended Design System (Direction A Spec)

### 4.1 Color Tokens (`frontend/app/globals.css`)
- **Surface ladder (no heavy drop shadows for cards):**
  - Dark: `--background: #0B0D0F` → `--sidebar: #0E1114` → `--card: #12161A` → `--surface-2: #181D23` → `--surface-3: #1F262E`
  - Light: `--background: #F8F9FA` → `--sidebar: #F1F3F5` → `--card: #FFFFFF` → `--surface-2: #ECEFF2` → `--surface-3: #E2E7EC`
- **Semantic status tokens (never used decoratively):**
  - Success / Validated: `--success: #2ECF8E` (dark) / `#0E8F5B` (light), subtle bg `10%` opacity
  - Warning / Fallback / Degraded: `--warning: #E5A93C` (dark) / `#A66A00` (light)
  - Danger / Rejected / Error: `--destructive: #E55865` (dark) / `#C22D3C` (light)
  - Info / Link / Chart-2: `--info: #5B9BF0` (dark) / `#2563EB` (light)
- **Borders & focus:**
  - `--border: #232A32` (dark) / `#DFE4E9` (light)
  - `--border-strong: #343E4A` (dark) / `#C5CDD6` (light)
  - `--ring: var(--primary)` (2px solid, 2px offset)
- **SQL syntax tokens (both dark & light WCAG AA verified):**
  - Dark: keyword `#6EE7B7`, string `#93C5FD`, number `#FCD34D`, function `#C4B5FD`, comment `#6B7280`
  - Light: keyword `#047857`, string `#1D4ED8`, number `#B45309`, function `#6D28D9`, comment `#6B7280`

### 4.2 Typography (`next/font/google` in `frontend/app/layout.tsx`)
- **Sans:** `Inter` (`400, 500, 600, 700`, `--font-sans`, fallback system sans) — OR `Geist` if bundled in Next.js 16 (`next/font/google` `Geist` + `Geist_Mono`). *Prefer `Geist` + `Geist_Mono` (native Vercel/Next.js pairing, zero extra packages, crisp tabular numerals & code legibility).*
- **Scale:**
  - Landing H1: `48px` (`3rem`) desktop / `34px` mobile, `600`, tracking `-0.035em`, line-height `1.08`
  - App Page Title (`h1`): `22px` (`1.375rem`), `600`, tracking `-0.02em`, line-height `1.25` *(replaces huge 36px marketing titles inside `/app`!)*
  - Section Title (`h2`): `14px`, `600`, line-height `1.4`
  - Body / Table Cell: `13.5px–14px`, `400`, line-height `1.5`
  - Compact Meta / Table Header / Label: `11px–12px`, `500–600` (avoid unreadable `10px`!)
  - KPI Figure: `24px–28px`, `600`, `font-variant-numeric: tabular-nums`, tracking `-0.03em`
  - Code / SQL: `12.5px`, `font-mono`, line-height `1.6`

### 4.3 Spacing, Radii & Elevation
- **Grid unit:** `4px`. Standard app padding: `24px` desktop (`px-6 py-5`), `16px` mobile.
- **Chrome dimensions:** Sidebar `232px` (collapsed `56px`); Topbar `52px` (mobile `48px`).
- **Radii:** Badges `4px–6px` (`rounded-md` or subtle pill only for status dot tags), Controls/Buttons/Inputs `7px` (`rounded-md`), Cards/Panels/Dialogs `10px` (`rounded-lg`), Composer `12px` (`rounded-xl`).
- **Elevation:** Default cards use **border only** (`1px solid var(--border)`). Subtle shadow reserved strictly for floating popovers, `Cmd+K`, dialogs, toasts, and tooltips.

### 4.4 Chart & Visualization Palette
- Shared `CHART_COLORS` constant synced to CSS variables for Recharts `Bar`, `Line`, `Pie`, `Scatter`.
- Mandatory custom `<ChartTooltip />` themed with `--card`, `--border`, `--foreground`, and tabular-nums formatting.
- Subtle horizontal gridlines only (`stroke="var(--border)" strokeDasharray="3 3"`), no noisy axis lines.
- Always pair color with legend labels, direct values, or category names.

### 4.5 Motion Guidelines
- **Landing page (`/`):** `BlurText` on hero H1 (0.45s), faint static/subtle `DotGrid`, subtle `SpotlightCard` edge glow on feature cards.
- **Inside `/app`:** Zero entrance bounce or page-slide theater. Fast `120–160ms` fade/color transitions; Radix Dialog/Sheet/Tooltip native transitions only; calm `motion` indicator for active query progress; **zero animations on table/chart data refresh**.
- **Reduced motion:** Global `@media (prefers-reduced-motion: reduce)` + `useReducedMotion()` check disables all non-essential transitions.

---

## 5. Page-by-Page Redesign Strategy

| Route | Current Pain | Redesign Strategy |
| --- | --- | --- |
| **`/` Landing Page** | Generic blue orb, placeholder gray bars in hero mock, repetitive marketing sections | Hairline header (logo + compact nav + Login / Get Started). Crisp editorial-technical hero with `BlurText` H1, subtle `DotGrid` backdrop, and an **honest, interactive-looking static architecture preview** showing a real question → SQL → AST guardrail check → read-only status (explicitly labeled illustrative, zero fake stats/testimonials). 3-column `SpotlightCard` feature row. Compact 4-stage pipeline strip (`Intent → Schema & MCP → SQLGlot Policy → Read-Only Result`). Security boundaries grid (SQLite + PostgreSQL, AES-256-GCM, SSRF protection, RLS). Crisp minimalist footer. |
| **`/login`, `/signup`, `/forgot-password`, `/auth/reset-password`** | Centered box floating in empty void | Refined 2-column split on desktop: focused clean auth card on left + calm graphite technical summary panel on right (real capabilities only: read-only execution, Supabase Auth, encrypted connections, isolated workspaces). Single crisp card on mobile. Consistent `Button`/`Input`/`Label`, inline field errors, clear loading state. |
| **App Shell (`/app/*`)** | Tall 84px brand bar, 76px topbar, native `<select>` DB picker, no `⌘K`, no mobile Sheet | 232px/56px crisp rail sidebar grouped into **Workspace** (`Overview`, `AI Workspace`, `History`, `Saved`, `Dashboards`), **Data** (`Explorer`, `Connections`), **Operations** (`Inspector`, `Observability`, `Evaluation`), footer (`Settings` + compact user menu with avatar/email/theme/logout). 52px topbar: breadcrumb, `⌘K` Command trigger, styled DB switcher `Select`, compact backend health dot. Mobile uses accessible Radix `Sheet`. |
| **`/app` Overview** | Big marketing greeting, sparse vertical space, large boxed cards | Functional dashboard header (`Overview` + active DB summary + single primary `Ask Data` CTA). Compact 4-metric KPI strip (hairline divided row inside a single flat container or crisp compact cards — database status, approved tables, API requests, avg latency). 2-column balanced workspace: **Recent Queries** (persistent history, click to open/re-ask) + **Quick Start** suggested prompts & **Approved Tables** preview; bottom **System Posture** inline bar distinguishing backend connectivity vs AI readiness (`Checked on ask`). |
| **`/app/workspace` AI Workspace** | Bubble-style chat + cramped right column + unstyled SQL block + raw white chart tooltip | **Hex + ChatGPT inspired focused layout:** Clean docked prompt stream on left/center with flat user question header & crisp assistant response block (no cartoon bubbles). Below response: tabbed **Result card** (`Chart` / `Table` / `SQL` / `Execution`) with CSV export, Save Query, and Save Visualization modal triggers. Optional collapsible right **Context Drawer** (`Sheet` on smaller screens, sleek 320px rail on `xl`) showing schema quick-reference, suggested questions, provider routing attempts, and honest elapsed-seconds status bar. Zero fabricated progress stages. |
| **`/app/history` Query History** | Heavy stacked cards, raw SQL `<pre>`, inline delete | Compact filter toolbar (`Search`, `Connection Select`, `Status Select`, `Date`, `Clear history` Dialog confirmation). Scannable dense table rows (Question + status badge + connection + duration + rows + timestamp + actions: `Expand SQL`, `Save`, `Delete`). Clicking a row opens clean inline expansion or detail `Sheet` showing syntax-highlighted SQL (never representing failed SQL as validated). |
| **`/app/saved` Saved Queries** | Long full-width stacked cards, inline edit/viz forms | Grid/table toggle or clean compact card list with `Dialog` for Create/Edit and `Dialog` for Save Visualization (no pushing the page down!). Inline expandable execution result frame with Recharts theme tooltip & guardrail status badge. `Dialog` confirm for delete. |
| **`/app/dashboards` Personal Dashboards** | Inline create/edit forms, bare boxes before refresh | Clean dashboard index grid with metadata badges (chart count, updated date). Detail view: compact toolbar (`Back`, title/edit Dialog, `Add Chart` Dialog, `Refresh All` with per-item progress/error boundary). Crisp 2-col responsive grid with `full`/`half` width toggle, accessible reorder controls, and calm non-animated data refreshes. |
| **`/app/explorer` Database Explorer** | Wide radial SVG with overlapping lines, large spacing | IDE-style split pane: sticky searchable table tree on left (with column counts & PK/FK icons); right pane uses `Tabs` (**Columns**, **Relationships**, **Map**). Highlighted selected table + **interactive hover dimming** on SVG relationship map so connected edges stand out clearly (keyboard accessible). |
| **`/app/connections` Connections** | Large inline form pushing cards away, native `<select>` | Clean connection cards grid (Chinook Demo clearly tagged `Built-in`, PostgreSQL cards showing masked host/port/DB, TLS badge, credential version, last status). `Add / Edit PostgreSQL` moves into a spacious two-column `Dialog` with live **Test Connection** status feedback, security notice, and `Confirm Delete` Dialog. |
| **`/app/inspector` Agent Inspector** | Equal-sized dot timeline hides real bottlenecks | Master-detail split: compact session run list on left (status dot, truncated question, latency). Right pane: compact metric strip (`Nodes`, `MCP Calls`, `Repairs`, `Fallbacks`), **proportional waterfall latency bar chart** per real backend node (immediately highlights LLM vs MCP vs SQL time!), and clean Provider Routing table. Explicit `"Session trace only — no hidden prompts or reasoning"` badge. |
| **`/app/observability` Observability** | 5 KPIs in 4-col grid leaving orphan card! | Fix orphan card layout immediately: clean **5-up or 3+2 / 4+4 balanced KPI grid**. Theme-aware Recharts bar chart for provider requests, compact model usage table (tokens/fallbacks/cost marked `Unavailable` when unconfigured), guardrail/MCP/SQL timeout row, and external Grafana/Langfuse integration cards. |
| **`/app/evaluation` Evaluation** | Hard-to-scan layout, unstyled horizontal bar chart | Crisp status badge (`Mocked fixtures` vs `Live provider`), balanced 4-KPI strip, clean horizontal accuracy-by-category chart with custom dark/light tooltip, benchmark metadata key-value table, and crisp provider comparison table. Honest empty/unconfigured state explaining how to point `EVALUATION_REPORT_PATH`. |
| **`/app/settings` Settings** | Flat 2×2 boxy layout | Clean grouped settings layout with left anchor tabs or single centered `max-w-3xl` vertical sections (**Appearance**, **Workspace Defaults**, **Connections Health**, **Security & Providers**). Visual dark/light preview swatches, `Select` controls for preferred DB & default chart type, toast confirmation on backend save. |

---

## 6. Shared Component Inventory

### New Reusable Primitives (`frontend/components/ui/`)
- `dialog.tsx` — Modal dialog + confirmation alert dialog (`@radix-ui/react-dialog`)
- `sheet.tsx` — Slide-over drawer for mobile nav & contextual inspector (`@radix-ui/react-dialog`)
- `command.tsx` — Global `⌘K` command palette (`cmdk`)
- `sonner.tsx` — Theme-aware toast provider & helper (`sonner`)
- `tabs.tsx` — Underline / segmented tabs (`@radix-ui/react-tabs`)
- `tooltip.tsx` — Accessible tooltip (`@radix-ui/react-tooltip`)
- `select.tsx` — Styled accessible select (`@radix-ui/react-select`)
- `table.tsx` — Consistent semantic data table primitives
- `skeleton.tsx` — Calm layout-matched loading skeleton
- `input.tsx`, `textarea.tsx`, `label.tsx` — Standardized form controls with error/hint slots

### New Shared Domain Components (`frontend/components/shared/`)
- `page-header.tsx` — Compact consistent `/app` header (title, 1-line description, status badge, actions slot)
- `empty-state.tsx` — Calm icon + title + concise guidance + optional CTA (never fake content)
- `error-banner.tsx` — Accessible `role="alert"` error message with affected scope + Retry action
- `confirm-dialog.tsx` — Reusable destructive confirmation modal (replaces inline delete toggles)
- `command-palette.tsx` — Global `⌘K` navigating all 11 routes, switching DB connections, toggling theme, jumping to Workspace
- `sql-code-block.tsx` — Upgraded line-numbered, dark/light-safe SQL viewer with dialect pill + copy toast
- `chart-tooltip.tsx` — Shared Recharts theme-aware tooltip with tabular numerals
- `status-badge.tsx` — Unified semantic status badges (`completed`, `rejected`, `failed`, `connected`, `degraded`, `demo`, `mocked`, `live`)
- `kpi-strip.tsx` — Hairline-divided compact metric row/card with tabular numerals & tooltip hint

### Existing Components Refactored (Zero Logic/API Changes)
- `app-shell.tsx`, `providers.tsx`, `overview.tsx`, `workspace.tsx`, `query-results.tsx`, `query-history.tsx`, `saved-queries.tsx`, `dashboards.tsx`, `explorer.tsx`, `connections.tsx`, `inspector.tsx`, `observability.tsx`, `evaluation.tsx`, `settings.tsx`, `auth-form.tsx`, `app/page.tsx`.

---

## 7. Required Dependencies & License Review

*(None installed yet — pending approval in Phase 13B.2.)*

### Already Installed (Reuse)
- `next`, `react`, `react-dom`, `tailwindcss` v4, `motion` `^15`, `lucide-react`, `recharts` `^3`, `@tanstack/react-query` `^5`, `class-variance-authority`, `clsx`, `tailwind-merge`, `@radix-ui/react-slot`.

### Minimal New Additions Recommended (All MIT, Free, React 19 / Next.js 16 Compatible)
| Package | Purpose | License | Est. Impact |
| --- | --- | --- | --- |
| `@radix-ui/react-dialog` | `Dialog`, `Sheet`, `ConfirmDialog`, `CommandDialog` | MIT | Tiny, tree-shakeable |
| `@radix-ui/react-tabs` | Accessible `Tabs` | MIT | Tiny |
| `@radix-ui/react-select` | Accessible `Select` (replaces native `<select>`) | MIT | Small |
| `@radix-ui/react-tooltip` | Accessible `Tooltip` (collapsed rail, truncated cells) | MIT | Tiny |
| `cmdk` | `⌘K` command palette | MIT | Small |
| `sonner` | Toast notifications | MIT | Small |

**Explicitly NOT adding:** heavy component libraries (MUI, AntD, Chakra), icon duplicates, paid UI kits, Three.js / WebGL shaders, or `gsap` (we already have `motion`). Optional later: `shiki` only if the upgraded lightweight SQL tokenizer proves insufficient.

**Font loading:** Load `Geist` and `Geist_Mono` via built-in `next/font/google` (zero external npm packages, self-hosted automatically by Next.js).

**React Bits usage:** Only 2–3 free `TS-TW` components adapted inline on `/` (`BlurText`, `DotGrid`/`Squares`, `SpotlightCard`) — MIT + Commons Clause allows full commercial & app use (only prohibits reselling component source as a competing UI kit).

---

## 8. Responsive Design Strategy

| Breakpoint | Target | Layout Adaptation |
| --- | --- | --- |
| `< 640px` (Mobile) | 390×844 | Topbar `48px` with hamburger opening Radix `Sheet` nav + compact active DB icon/button. Single-column cards/KPIs (2×2 compact KPIs where legible). Tables scroll horizontally with sticky first column hints. Composer stays docked comfortably with `44px` touch targets. |
| `640px–1023px` (Tablet) | 768×1024 | Drawer nav (`Sheet`), 2-column KPIs & dashboard grids, Inspector & Explorer stack cleanly with tab switcher. |
| `1024px–1279px` (Laptop) | 1024–1280px | Collapsible rail sidebar defaults to `232px` (auto-collapsible to `56px` with tooltips), full 4-col KPI strip, 2-col Explorer & Workspace (context drawer collapsible via button). |
| `>= 1280px` (Desktop / Wide) | 1440px+ | Full crisp workspace density, `max-w-[1440px]` centered canvas, 3-pane Workspace option (rail + conversation/result canvas + contextual inspector rail). |

---

## 9. Accessibility Strategy (WCAG 2.1 AA)

- **Color contrast:** Verify every text/bg pair in **both** dark (`#0B0D0F`) and light (`#F8F9FA`) modes >= `4.5:1` (`>= 3:1` for large text and UI borders). Emerald primary light token darkened to `#0E8F5B` specifically to pass AA on white.
- **Keyboard navigation:** Global skip-to-content link in `AppShell`, `⌘K` / `Ctrl+K` command palette, `Esc` closes every `Dialog`/`Sheet`/`Tooltip`/`Select`, roving arrow keys inside `Tabs` & `Command`, `Enter`/`Space` on SVG relationship map nodes.
- **Focus management:** Consistent `2px solid var(--ring)` `:focus-visible`, Radix focus trapping on modals/sheets, focus return on close.
- **Screen readers & semantics:** Single `<h1>` per page, semantic landmarks (`<header>`, `<nav>`, `<main>`, `<aside>`, `<footer>`), `aria-current="page"` on active nav, `aria-live="polite"` on Workspace query status and toast container, `role="alert"` on errors, explicit `<label>` on every form input (never placeholder-only).
- **Non-color cues:** Every status badge and chart pairs color with text label/icon/legend; SVG relationship map uses highlighted stroke weight + label focus.
- **Motion:** Full `prefers-reduced-motion: reduce` support across CSS, `motion`, `BlurText`, and `DotGrid`.

---

## 10. Phased Implementation Plan (13B.2–13B.6)

| Phase | Scope | Key Deliverables | Verification Gate |
| --- | --- | --- | --- |
| **13B.2 — Foundations & Primitives** | Install 6 minimal MIT packages; update `globals.css` & `layout.tsx` (`Geist` + `Geist_Mono`, Direction A dark+light tokens, SQL tokens); add `components/ui/*` and `components/shared/*`; fix stale `docs/design-system.md`. | New design system live behind existing routes; `CommandPalette`, `Toaster`, `Dialog`, `Sheet`, `Tabs`, `Select`, `Tooltip`, `SqlCodeBlock`, `ChartTooltip`. | `tsc --noEmit`, `eslint`, existing Vitest tests pass, zero backend changes. |
| **13B.3 — Public Landing & Auth** | Redesign `/` with restrained `BlurText`, `DotGrid`, `SpotlightCard`, honest architecture preview, and minimal footer; refine `/login`, `/signup`, `/forgot-password`, `/auth/reset-password` split layout. | Crisp, non-generic public entry & auth flows with dark/light parity. | Lighthouse/contrast check, desktop+mobile Playwright auth check, zero console errors. |
| **13B.4 — App Shell, Overview & AI Workspace** | Upgrade `AppShell` (compact 232/56px rail, 52px topbar, `⌘K`, Radix `Sheet` mobile nav, DB `Select`); redesign `/app` Overview & `/app/workspace` (Hex/ChatGPT focused layout, tabbed Result/Chart/SQL/Execution card, contextual drawer, upgraded SQL block & Recharts tooltips). | Flagship analytical workflow redesigned without altering API calls, `AbortController`, or `elapsedSeconds`. | Live Chinook query verification, Vitest `workspace.test.tsx`, `tsc`, `eslint`. |
| **13B.5 — Personal Workspace & Data Pages** | Redesign `/app/history`, `/app/saved`, `/app/dashboards`, `/app/explorer`, `/app/connections` using `Dialog`, `ConfirmDialog`, `Tabs`, `Table`, `Select`, and enhanced interactive SVG relationship map. | Cohesive density and modal-based CRUD across all data/workspace screens. | Full Vitest suite (all 32+ tests), connection CRUD & workspace persistence regression checks. |
| **13B.6 — Operations, Polish & Final QA** | Redesign `/app/inspector` (proportional latency waterfall timeline!), `/app/observability` (balanced KPI grid — no orphan card!), `/app/evaluation`, `/app/settings`; audit dark/light contrast, responsive viewports (`390`, `768`, `1280`, `1440`), keyboard nav, and update docs. | Production-grade, cohesive SaaS UI across all 16 routes. | `tsc --noEmit`, `eslint`, full Vitest, full Playwright E2E, `next build`, `git diff --check`, browser visual walkthrough & screenshots in dark + light themes. |

---

## Approval Gate

Before starting **Phase 13B.2**, please confirm:
1. **Visual direction:** Approve **Direction A (Graphite & Emerald)** (or choose B / C).
2. **Dependencies:** Approve installing the 6 minimal MIT packages (`@radix-ui/react-dialog`, `@radix-ui/react-tabs`, `@radix-ui/react-select`, `@radix-ui/react-tooltip`, `cmdk`, `sonner`) plus loading `Geist` / `Geist_Mono` via `next/font/google`.
3. **Typography preference:** Confirm `Geist` + `Geist_Mono` (or prefer `Inter` + `JetBrains Mono`).
4. **Live browser reference check (optional):** If you'd like visual screenshots captured from `reactbits.dev`, `21st.dev`, or `motionsites.ai`, enable Chrome remote debugging (`chrome://inspect/#remote-debugging`) before Phase 13B.2.
