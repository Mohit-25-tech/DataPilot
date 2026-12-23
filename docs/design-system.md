# DataPilot Design System (Direction A — Graphite & Emerald)

> **Source of truth:** [frontend/app/globals.css](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/frontend/app/globals.css) and [frontend/app/layout.tsx](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/frontend/app/layout.tsx).
> *(Replaces obsolete `frontend/src/style.css` reference and the earlier dark-navy/periwinkle palette.)*

## 1. Visual Direction & Theme Switching

DataPilot uses **Direction A — Graphite & Emerald Technical SaaS**:
- Matte dark graphite surfaces by default (`:root`) with hairline `1px` borders instead of heavy drop shadows.
- Crisp high-contrast light mode toggled via `html.light`, preserving existing Supabase-persisted theme preferences (`account.theme`) and `localStorage` fallback.
- Restrained emerald accent (`#2ECF8E` dark / `#067647` light) symbolizing verified read-only SQL and PostgreSQL safety.
- No excessive gradients, glassmorphism, decorative animations inside `/app`, or generic marketing headlines inside workspace pages.

## 2. Verified Color Tokens & WCAG 2.1 Contrast

All foreground/background combinations below were programmatically calculated using WCAG 2.1 relative luminance.

> **Correction from Phase 13B.1 proposal:** `#0E8F5B` on `#FFFFFF` scored **4.12:1 (FAIL)** for normal text. Light primary/success emerald was darkened to **`#067647`** (**5.69:1 on `#FFFFFF`**, **5.40:1 on `#F8F9FA`**).

| Token | Dark Value | Light Value | Verified Contrast (Dark / Light) | Purpose |
| --- | --- | --- | --- | --- |
| `--background` | `#0B0D0F` | `#F8F9FA` | — | Page canvas |
| `--sidebar` | `#0E1114` | `#F1F3F5` | — | Navigation rail |
| `--card` | `#12161A` | `#FFFFFF` | — | Primary surface |
| `--popover` | `#161B21` | `#FFFFFF` | — | Dialogs, sheets, tooltips, menus |
| `--surface-2` | `#181D23` | `#ECEFF2` | — | Secondary fills, table headers |
| `--surface-3` | `#1F262E` | `#E2E7EC` | — | Hover/active nested surface |
| `--foreground` | `#EDF1F5` | `#14191F` | `17.15:1` / `16.76:1` (on `--background`) | Primary text |
| `--muted` (`--muted-foreground`) | `#8B98A5` | `#525D6A` | `6.17:1` / `6.70:1` (on `--card`) | Secondary text, labels |
| `--border` | `#232A32` | `#DFE4E9` | — | Hairline structural border |
| `--border-strong` | `#343E4A` | `#C5CDD6` | — | Hover / popover border |
| `--primary` / `--success` | `#2ECF8E` | `#067647` | `9.67:1` (on `#0B0D0F`) / `5.69:1` (on `#FFFFFF`) | Primary CTA, validated SQL |
| `--primary-foreground` | `#062016` | `#FFFFFF` | `8.51:1` / `5.69:1` (on `--primary`) | Label on primary buttons |
| `--warning` | `#E5A93C` | `#9A5B00` | `8.72:1` / `5.43:1` (on `--card`) | Fallbacks, timeouts, caveats |
| `--danger` (`--destructive`) | `#F06B77` | `#B42332` | `6.12:1` / `6.51:1` (on `--card`) | Errors, guardrail rejections |
| `--info` | `#6AA6F8` | `#1D4ED8` | `7.29:1` / `6.70:1` (on `--card`) | Informational highlights |

### SQL Syntax Tokens (Verified on `--card`)
| Token | Dark | Contrast | Light | Contrast |
| --- | --- | --- | --- | --- |
| `--sql-keyword` | `#6EE7B7` | `11.92:1` | `#047857` | `5.48:1` |
| `--sql-string` | `#93C5FD` | `10.08:1` | `#1D4ED8` | `6.70:1` |
| `--sql-number` | `#FCD34D` | `12.61:1` | `#9A4A00` | `6.26:1` |
| `--sql-function` | `#C4B5FD` | `9.85:1` | `#6D28D9` | `7.10:1` |
| `--sql-comment` | `#8A94A0` | `5.91:1` | `#5C6672` | `5.84:1` |

### Shared Chart Palette (`frontend/lib/chart-theme.ts`)
Use `CHART_SERIES_VARS` (`--chart-1`..`--chart-6`) instead of hardcoded hex arrays, and pair every series with labels or legends so color is never the sole indicator.

| Series | Dark | Light |
| --- | --- | --- |
| `--chart-1` (Emerald) | `#2ECF8E` | `#067647` |
| `--chart-2` (Steel Blue) | `#5B9BF0` | `#2563EB` |
| `--chart-3` (Amber) | `#E5A93C` | `#B45309` |
| `--chart-4` (Slate Violet) | `#9B8CF2` | `#6D28D9` |
| `--chart-5` (Coral) | `#E57A6A` | `#C2410C` |
| `--chart-6` (Teal) | `#38B2AC` | `#0F766E` |

## 3. Typography, Spacing & Elevation

- **Fonts:** `Geist` (`--font-sans`) and `Geist_Mono` (`--font-mono`) loaded via built-in `next/font/google` in `frontend/app/layout.tsx` (automatically self-hosted during Next.js production builds, with system sans/mono fallbacks).
- **Scale:**
  - App page title (`h1`): `clamp(20px, 2.1vw, 26px)`, weight `620`, tracking `-0.025em`.
  - Section title (`h2`/`h3`): `14px`, weight `600`.
  - Body / UI: `13.5px–14px`, line-height `1.5`.
  - Table cells / SQL: `12.5px–13px`, `tabular-nums` on numbers, `font-mono` for SQL/IDs/latencies.
  - Uppercase labels/headers: `11px`, weight `600`, tracking `0.06em`.
- **Spacing & chrome tokens:** `4px` base grid; `--sidebar-width: 240px`; `--sidebar-collapsed-width: 64px`; `--topbar-height: 56px`; desktop content padding `24px`.
- **Radii:** `--radius-xs` (`4px`), `--radius-sm` (`6px`, buttons/nav), `--radius-md` (`7px`, inputs/selects), `--radius-lg` (`10px`, cards/dialogs/SQL blocks), `--radius-xl` (`12px`).
- **Elevation:** Default cards use `1px solid var(--border)` with no heavy drop shadow. `--shadow-popover` is reserved strictly for floating overlays (`Dialog`, `Sheet`, `Tooltip`, `CommandDialog`, `Select`, `ChartTooltip`, `Toaster`).

## 4. Reusable UI Primitives (`frontend/components/ui/`)

| Component | File | Underlying Package | Notes |
| --- | --- | --- | --- |
| `Button` | `button.tsx` | `@radix-ui/react-slot`, `cva` | `default`, `secondary`, `outline`, `ghost`, `destructive`; `sm`, `default`, `lg`, `icon` |
| `Badge` | `badge.tsx` | `cva` | `default`, `success`, `warning`, `danger`, `info`, `outline` |
| `Card` | `card.tsx` | Native | Hairline surface + `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter` |
| `Dialog` | `dialog.tsx` | `@radix-ui/react-dialog` | Focus trap, `Esc` dismiss, close button, accessible title/description |
| `AlertDialog` | `alert-dialog.tsx` | `@radix-ui/react-dialog` | Explicit `role="alertdialog"`, Cancel + destructive Action (zero extra package) |
| `Sheet` | `sheet.tsx` | `@radix-ui/react-dialog` | Slide-over drawer (`left`, `right`, `top`, `bottom`) |
| `Command` | `command.tsx` | `cmdk` + `Dialog` | `⌘K` / `Ctrl+K` palette primitives |
| `Toaster` / `toast` | `sonner.tsx` | `sonner` | Auto-syncs with `html.light` via `MutationObserver` |
| `Tabs` | `tabs.tsx` | `@radix-ui/react-tabs` | Arrow-key roving focus |
| `Tooltip` | `tooltip.tsx` | `@radix-ui/react-tooltip` | Wrapped globally in `TooltipProvider` (`delayDuration=250`) |
| `Select` | `select.tsx` | `@radix-ui/react-select` | Replaces native `<select>` elements |
| `Table` | `table.tsx` | Native | Semantic responsive table with horizontal scroll wrapper |
| `Skeleton` | `skeleton.tsx` | Native | Calm opacity pulse, respects reduced motion |
| `Input`, `Textarea`, `Label` | `input.tsx`, `textarea.tsx`, `label.tsx` | Native | Consistent border, focus ring, and `aria-invalid` styles |

## 5. Shared Domain Components (`frontend/components/shared/`)

Subsequent phases (13B.3–13B.6) should consume these instead of re-implementing patterns per page:

- `PageHeader` — Consistent compact `/app` header (`title`, `description`, `badge`, `actions`).
- `EmptyState` — Icon + title + guidance + optional CTA (never fake content).
- `ErrorBanner` — `role="alert"` inline error with optional `Retry` button.
- `ConfirmDialog` — Reusable destructive/non-destructive modal confirmation.
- `CommandPalette` — Global `⌘K` palette; accepts parent `connections` prop to avoid duplicate API requests.
- `SqlCodeBlock` — Line-numbered, dark/light-safe SQL highlighter with dialect pill, validated lock icon, clipboard copy + `toast` + `aria-live` status.
- `ChartTooltip` — Shared theme-aware Recharts tooltip with tabular-nums formatting.
- `StatusBadge` — Unified semantic status badges (`completed`, `connected`, `live`, `rejected`, `failed`, `timeout`, `degraded`, `mocked`, `demo`, etc.).
- `KpiStrip` — Hairline-divided compact grid supporting 2–5 metrics cleanly with optional info tooltips (eliminates orphan cards).

## 6. Dependencies & Verified Licenses

Newly installed in Phase 13B.2 (all **MIT**, free, React 19 / Next.js 16 compatible):

| Package | Version | License |
| --- | --- | --- |
| `@radix-ui/react-dialog` | `1.3.6` | MIT |
| `@radix-ui/react-tabs` | `1.2.6` | MIT |
| `@radix-ui/react-select` | `2.5.1` | MIT |
| `@radix-ui/react-tooltip` | `1.5.1` | MIT |
| `cmdk` | `1.1.1` | MIT |
| `sonner` | `2.0.8` | MIT |

External design references ([reactbits.dev](https://reactbits.dev/), [21st.dev](https://21st.dev/), [motionsites.ai](https://motionsites.ai/)) — no paid templates purchased; free MIT + Commons Clause React Bits accents are reserved for the public landing page in Phase 13B.3.

## 7. Motion & Accessibility Rules

- Keep `/app` workflows calm: zero entrance bounce, zero animations on table/chart data refresh, `120–160ms` micro-transitions only.
- Honor `@media (prefers-reduced-motion: reduce)` globally.
- Always pair status colors with icons/text, label every form field explicitly, preserve single `<h1>` per page, maintain keyboard navigation (`Esc`, `⌘K`, arrow keys in `Tabs`/`Select`/`Command`), and verify contrast in both dark and light modes.

## 8. Phase 13B Progress

- **13B.1 — UI/UX Research & Design System Proposal:** Complete ([ui-ux-redesign-plan.md](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/docs/ui-ux-redesign-plan.md)).
- **13B.2 — Design Foundations & Reusable UI Primitives:** Complete (tokens, Geist fonts, 13 new + 3 refined `ui/` primitives, 9 `shared/` domain components, `chart-theme.ts`, unit tests, updated docs).
- **13B.3 — Public Landing & Auth Pages:** Complete (sticky hairline nav + mobile Sheet, `BlurText`, `DotGrid`, `SpotlightCard`, interactive `ProductPreview`, asymmetric bento features, 7-stage pipeline, security matrix, footer with repo link, split-screen auth with password visibility toggle, verified across 6 viewports & dark/light screenshots).
- **13B.4 — App Shell, Overview & AI Workspace:** Complete (compact 240/64px collapsible rail sidebar with persisted state & collapsed tooltips, mobile Radix `Sheet`, 56px topbar with `⌘K` CommandPalette, styled DB `Select`, Account menu, compact Overview with `KpiStrip` / schema table / persistent-vs-session recent activity / schema-aware quick analysis, flagship AI Workspace with collapsible 360px Execution Details rail + mobile `Sheet`, upgraded `QueryResults` using `SqlCodeBlock` & `ChartTooltip`, `Save visualization` dialog, and actionable error banners).
- **13B.5 — Personal Workspace & Data Pages:** Complete (Query History dense table + filters + detail `Sheet` + `ConfirmDialog`, Saved Queries search + `Dialog` CRUD + visualization modal + `SqlCodeBlock`, Personal Dashboards library + widget grid + partial refresh isolation + `Dialog`/`ConfirmDialog`, Database Explorer sticky split pane + `Tabs` + interactive FK highlight map, Connections overview + sectioned PostgreSQL `Dialog` + password toggle + `ConfirmDialog`).
- **13B.6 — Operations, Polish & Final QA:** Complete (Agent Inspector master-detail timeline + expandable stages + SQL inspection, Observability balanced 4+4 KPI strips + provider bar chart + honest integrations, Evaluation Lab mocked/live badges + horizontal category chart + provider comparison table, Settings vertical sections + theme swatches + Radix Selects, unused legacy CSS removed from `globals.css`, `55/55` Vitest, `190/190` pytest, full `eslint .` clean, `tsc --noEmit` clean, `next build` `23/23` routes, `0` prod npm vulnerabilities, live Supabase `001`/`002`/`003` tables verified; see [phase-13b-final-report.md](file:///C:/Users/MOHIT/OneDrive/Desktop/personal_pro/mcp-project/docs/phase-13b-final-report.md)).
