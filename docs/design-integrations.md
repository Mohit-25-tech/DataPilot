# Design resource integrations

Use [the DataPilot design system](design-system.md) as the source of truth. Review source, dependencies, accessibility, and responsive behavior before adopting any third-party component. Install only the pieces a screen needs.

## 21st.dev

The official 21st CLI is not installed globally and the 21st agent skill is not available in this Codex session. The CLI runs through `npx`, but component search currently reports `Not signed in`; code retrieval therefore remains unverified. No credentials are stored in this repository.

To connect it on your own machine:

1. From a terminal, run `npx @21st-dev/cli login`. Complete the browser sign-in; do not paste a token into chat or commit it.
2. Run `npx @21st-dev/cli skills install --global` to make the official skill available to Codex, then restart Codex so it can discover the skill.
3. Verify with `npx @21st-dev/cli find "analytics dashboard" --limit 3 --json`. To retrieve source for a chosen result, use `npx @21st-dev/cli find <result-id>`.

21st components are candidates for selected public or high-visibility surfaces. Adapt their colors, spacing, semantics, and dependency list to DataPilot before use. See [21st CLI and MCP setup](https://21st.dev/mcp).

## MotionSites

No MotionSites MCP server or design discovery tools are connected in this Codex session. MotionSites uses browser authorization and has no API key to put in the project. Connecting is free; full design access may depend on a paid plan. Do not purchase a plan for this project.

In the Codex desktop app, open **Settings → MCP servers → Add server**. Choose **Streamable HTTP**, name it `MotionSites`, and enter `https://studio.motionsites.ai/api/mcp`. Save and restart Codex, then select **Authenticate** for the server and approve access in the MotionSites Studio browser window. Afterward, confirm it appears in `/mcp` and ask Codex to search for enterprise SaaS dashboard references. Use results for layout, typography, and motion inspiration rather than copying a whole site. See [MotionSites MCP setup](https://motionsites.ai/mcp) and [Codex MCP setup](https://learn.chatgpt.com/docs/extend/mcp).

## React Bits

The free React Bits registry is configured in `frontend/components.json` as `@react-bits`. The shadcn CLI reads the project as TypeScript with Tailwind v4. A dry run of `@react-bits/SplitText-TS-TW` resolved one source file and its two optional animation dependencies without modifying the project. No React Bits component is installed yet.

From `frontend`, choose a component on [React Bits](https://reactbits.dev/get-started/installation), select its TypeScript + Tailwind variant, then run `npx shadcn@latest add @react-bits/<ComponentName>-TS-TW --dry-run` to inspect its footprint. Remove `--dry-run` only when that component is needed. Use motion sparingly in data-heavy screens and respect reduced-motion preferences.

## shadcn/ui

`frontend/components.json`, the `@/` import alias, and semantic Tailwind tokens prepare shadcn/ui as the base component system. `npx shadcn@latest info` recognizes the Vite project, Tailwind v4, the CSS file, and the React Bits registry. No shadcn component is installed yet. Add controls individually from `frontend`, for example `npx shadcn@latest add button`, as their screens are implemented. See the [shadcn Vite guide](https://ui.shadcn.com/docs/installation/vite).
