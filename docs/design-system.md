# DataPilot design system

## Direction and foundations

DataPilot uses a restrained enterprise analytics visual language: dark navy surfaces, clear information hierarchy, electric blue actions, and teal status or exploration accents. Dense data remains easy to scan. The default theme is dark; a `.light` class on the document root switches to the prepared light token set.

The source of truth for theme values is `frontend/src/style.css`. Tailwind CSS v4 exposes the semantic values through classes such as `bg-background`, `text-foreground`, `border-border`, `bg-card`, and `text-muted-foreground`. Use those names in application components rather than embedding palette values. shadcn/ui is the base for controls and overlays. Add its source components individually when a screen needs them; adapt any 21st.dev or React Bits source to these tokens.

## Tokens

| Role | Dark value | Light value | Use |
| --- | --- | --- | --- |
| Background | `#0b1220` | `#f5f8fc` | Page canvas |
| Foreground | `#edf3fc` | `#172337` | Primary text |
| Card | `#121d2d` | `#ffffff` | Panels and data surfaces |
| Primary | `#61adff` | `#145da8` | Main action and active selection |
| Accent | `#42d6c4` | `#086e69` | Secondary emphasis and positive exploration |
| Muted foreground | `#a8b9cd` | `#53677f` | Supporting text |
| Border | `#34445b` | `#cad5e3` | Dividers and control edges |
| Destructive | `#ff7d88` | `#b42332` | Dangerous actions and errors |

`--primary-foreground`, `--accent-foreground`, and `--destructive-foreground` provide the corresponding label colors. `--ring` defines keyboard focus. The five chart tokens distinguish series; pair each series with a legend label, pattern, or direct annotation so color is not the only signal. `--sidebar-*` tokens keep navigation distinct from the workspace. `--shadow-card` and `--shadow-popover` provide two elevation levels; prefer borders for dense data panels.

## Typography and layout

- Use Inter when available, then system sans-serif. Do not require a remote font to render the app.
- Page title: 30–36 px, semibold. Section title: 20–24 px, semibold. Body: 14–16 px. Metadata: 12–13 px with sufficient contrast. SQL, IDs, and numbers use a readable monospace stack and tabular numerals.
- Use a 4 px spacing unit. Common gaps are 8, 12, 16, 24, and 32 px. Keep a consistent 24 px desktop content inset and 16 px mobile inset.
- Use `--radius` (12 px) for cards and dialogs, 8 px for controls, and a smaller radius for badges. Use the provided `radius-sm` through `radius-xl` utilities.
- Keep the public landing page wider and more expressive. App workspaces should favor a stable sidebar, a compact header, and a flexible main pane. At narrow widths, collapse the sidebar into an accessible sheet and allow tables to scroll horizontally.

## Component rules

| Element | Design rule |
| --- | --- |
| Buttons | Primary for one main action per region; secondary, outline, ghost, and destructive variants for clear hierarchy. Minimum 40 px target height, visible focus, and explicit disabled state. |
| Cards | Use `card` surface and `border`; reserve shadows for floating or featured surfaces. Headers identify the metric or task, with source and time range near values. |
| Inputs | Pair every field with a visible label, hint when needed, and inline error text. Do not rely on placeholder text as a label. |
| Navigation | Show current location with text and state, not color alone. Preserve keyboard order and include a skip link when the app shell is built. |
| Sidebar | Group destinations by task. Keep its active item persistent, support a collapsed state, and use a sheet on small screens. |
| Tables | Default to compact but readable rows, aligned numeric columns, sortable headers with announced state, and clear empty/error states. Avoid animation during data refresh. |
| Modals | Use shadcn Dialog or AlertDialog as appropriate. Give each a title, focus management, Escape behavior, and a clear cancel path. |
| Loading | Prefer skeletons matching the final layout; use a spinner only for short local actions. Announce long operations with a status message. |
| Errors | Show what failed, the affected scope, and a safe retry or recovery action. Destructive alerts use the destructive token and plain language. |

## Screen architecture for later phases

The public landing page and authentication pages use a public shell. Product screens share an application shell with sidebar, header, workspace area, and contextual status. Keep feature routes separate from reusable primitives, layout components, and domain components. Do not place feature logic in the shared UI layer.

| Future screen | Main UI composition |
| --- | --- |
| Public landing | Hero, product explanation, trust and guardrail story, call to action |
| Authentication | Focused form card, validation, recovery and account states |
| Analytics dashboard | KPI cards, filters, charts, and recent activity |
| AI query workspace | Prompt area, query state, explanation, result preview |
| SQL editor and results | Editor, run controls, results table, safety feedback |
| Query history | Search and filters, history table, detail panel |
| Observability dashboard | Health metrics, time range, trace or event lists |
| Guardrail and security dashboard | Policy summaries, findings, review details |
| Evaluation dashboard | Metric summaries, comparisons, case detail |
| Settings and user management | Section navigation, forms, member table, permissions |

## Motion and accessibility

Use motion selectively to explain state changes. React Bits effects belong mainly on the public landing page or small, noncritical moments. Keep chart and table updates calm. Respect `prefers-reduced-motion`; the global stylesheet already minimizes transitions and animations for that preference. Support keyboard operation, visible focus, semantic headings, labels, accessible contrast, and responsive layouts. Review imported components for these requirements before use.
