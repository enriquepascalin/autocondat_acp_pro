# Autocondat ACP Client Pro

**AACP** — the Autocondat client for the [Agent Client Protocol](https://agentclientprotocol.com/), running inside VS Code.

Bring any ACP agent (OpenCode, and any other ACP-speaking agent) into the editor as a first-class chat, with multiple independent sessions, live editor context, and per-tab model/effort/mode control. No shell. No embedded website. Just your agent, in your workspace.

---

## Why AACP

Most VS Code agent extensions are either a terminal wrapper or an iframe around a remote web app. AACP is neither:

- It speaks **ACP** over stdio to the agent binary — the same protocol Zed uses.
- It renders its own TypeScript chat UI against VS Code's native theme tokens.
- Every agent session is a **tab**, and every tab is a **session**.

## Features

| | |
|---|---|
| 🗂 **Multi-session tabs** | N tabs, N independent sessions, concurrent and isolated. |
| 🧠 **Model / effort / mode** | Picker per tab, driven by the agent's own `configOptions`. |
| 📎 **Attachments** | Files (project / computer / typed path), images, pasted inline. |
| 🎯 **Editor context** | Active file + cursor line, visible editors, and your selection sent automatically. |
| 🕘 **Session history** | Active Sessions vs Historic, with rename and archive. |
| 🔁 **Persistence** | Open tabs and their sessions reopen with the workspace. |
| 🧭 **Traceability** | Tool calls carry clickable `path:line` locations that jump into the editor. |
| 🔐 **Permissions** | Auto-approve, or route every request through the owning tab. |

## Architecture

```
src/
  domain/        pure types — session, tab, notification, ids (no VS Code, no I/O)
  ports/         agent-transport, logger
  application/   session-registry (routing), session-host, tab, tab-manager, session-tree
  adapters/      acp (JSON-RPC over stdio), vscode (editor context, webview)
  ui/            protocol.ts (typed host↔webview contract) + Preact webview
```

- `domain` and `application` never import `vscode`, which is what makes the hard
  logic — multi-session routing, capacity, permission brokering — unit-testable.
- There is no "active session". Every notification is routed by its session id
  to every tab bound to it. Focus exists only as a default command target.

## Development

```bash
npm install
npm run typecheck     # strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes
npm test              # vitest (unit + opt-in live agent integration)
npm run build         # esbuild: dist/extension.js + dist/webview.{js,css}
npm run package       # build + vsce -> .vsix
```

Run the live protocol test against a real agent:

```bash
ACP_LIVE=1 npx vitest run test/integration
```

## Configuration

All settings live under `aacp.*`:

| Setting | Default | Meaning |
|---|---|---|
| `aacp.agentCommand` | `opencode` | Executable that speaks ACP. |
| `aacp.agentArgs` | `["acp"]` | Arguments for the agent executable. |
| `aacp.maxConcurrentTabs` | `5` | Chat tabs open at once; a closed tab frees its slot. |
| `aacp.autoApprovePermissions` | `true` | Approve agent permission requests automatically. |
| `aacp.editorContext` | `auto` | `auto` / `hint` / `attach` / `off`. |
| `aacp.openOnStartup` | `true` | Reopen the tabs that were open last time. |
| `aacp.activeSessionWindowDays` | `7` | How old a session may be before it becomes Historic. |

## License

Apache License 2.0 — see the SPDX header in each source file.

## Author

Enrique Pascalin — <enrique.pascalin@proton.me>

---

*© 2026 Enrique Pascalin. Built for the Autocondat workspace.*
