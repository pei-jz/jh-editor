# Building and architecture

[日本語](DEVELOPMENT.ja.md) · [Back to the README](../README.md)

How to build J.H Editor, how it is put together, and where things live in the source.

## Getting started

### Prerequisites

- [Node.js](https://nodejs.org/) v18+
- [Rust](https://rustup.rs/) (latest stable)
- [Tauri CLI](https://tauri.app/start/) v2

> AI features need `@jh/ai-client`, an optional dependency resolved from
> `../jh-ai-agent/packages/jh-ai-client`. Check out
> [jh-ai-agent](https://github.com/pei-jz/jh-ai-agent) next to this repository to
> include them. Without it, `npm install`, `npm test` and the build still work — the
> editor runs with AI turned off, and the AI commands say so.

```sh
npm install

# Development (Tauri shell + Vite HMR)
npm run tauri dev

# Production build
npm run tauri build
```

### Testing

```sh
# Unit tests (vitest, jsdom)
npm test

# With coverage — thresholds are checked when run with coverage
npm run test:coverage
```

Coverage thresholds (90% statements / lines / functions, 85% branches) apply to
the **logic** layer (utils, `Store`, `Session`, `Panes`, `ShortcutManager`,
`PluginManager`) and are enforced by `npm run test:coverage` — `npm test` runs the
unit suite without the coverage gate. On Windows it ends by building `jhdoc.exe` and
trying it out (`npm run test:exe`), which needs the Rust toolchain. Views and editors are driven by real
widgets; they are covered by the Playwright suite in `tests/e2e/`, which verifies
UI wiring that runs in a plain browser (settings/theme switching, new-file and
shortcut-guide modals).

### Recommended IDE setup

[VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)

---

## Architecture

```mermaid
graph TB
    subgraph Frontend ["Frontend — vanilla ES modules + CodeMirror 6"]
        App[App.js] --> Editor[Editor.js<br/>tabs, panes, view dispatch]
        Editor --> Views[Views: CodeMirror / Markdown / Structure /<br/>CSV / Office / Deck / LargeFile / DirDiff]
        Editor --> Panes[Panes.js<br/>split-pane state]
        Editor --> Session[Session.js<br/>tabs + drafts]
        App --> Explorer[Explorer + Git panel]
        App --> Shortcuts[ShortcutManager<br/>scope-aware]
        App --> AI[JhAiMcp<br/>MCP server surface]
    end

    subgraph Backend ["Backend — Rust / Tauri 2"]
        FS[fs · encoding · office]
        Search[search · grep]
        Git[git]
        Large[large_file<br/>mmap + ropey]
        Lsp[lsp bridge]
        Pty[pty]
    end

    Frontend <-->|Tauri IPC| Backend
    AI <-->|MCP over WebSocket| Agent[J.H AI Agent server]
```

### Design principles

- **No frontend framework** — plain ES modules with explicit DOM updates
- **Singleton state** — a small `Store.js`; pane/session logic is factored into pure,
  testable modules (`Panes.js`, `Session.js`) rather than living inside the DOM code
- **Rust-first I/O** — file access, encoding detection, grep, git and huge-file handling
  all happen in Rust
- **The editor is the context source, not the brain** — AI capability comes from the
  agent it connects to; the editor's job is to expose the document accurately and to
  make every AI edit reviewable

---

## Project structure

```
jh-editor/
├── src/
│   ├── modules/
│   │   ├── ai/            # JhAiMcp (MCP surface), jhai-adapter, activity dock
│   │   ├── core/          # App, Editor, Panes, Session, Store, Explorer, shortcuts
│   │   ├── editors/       # Csv, Merge (2-way), Conflict (3-way), Structure, Table, Compare, Vim
│   │   ├── lsp/           # LspClient, completion / hover / diagnostics widgets
│   │   ├── ui/            # Modals, Git panel + auth dialog, search, terminal, HTML preview, Mermaid helper
│   │   ├── utils/         # Parsers, highlighters, Markdown, VirtualScroll, FileSystem
│   │   ├── views/         # CodeMirror, Markdown, Structure, Csv, LargeFile, DirDiff, Office, Deck, GitCompare
│   │   └── workers/       # CSV / parser / formatter web workers
│   └── styles/            # Themes and component CSS
├── src-tauri/
│   └── src/commands/      # fs, search, git, large_file, office, lsp, parser, pty, app, window
├── docs/                  # Per-module reference docs (ja / en)
└── tests/                 # vitest unit tests + tests/e2e (Playwright)
```

---

## Documentation

Per-file reference docs (methods and branches) live under `docs/`, in Japanese and English.

| Module | 日本語 | English |
|--------|--------|---------|
| Core | [docs/ja/core/](ja/core/README.md) | [docs/en/core/](en/core/README.md) |
| AI | [docs/ja/ai/](ja/ai/README.md) | [docs/en/ai/](en/ai/README.md) |
| Editors | [docs/ja/editors/](ja/editors/README.md) | [docs/en/editors/](en/editors/README.md) |
| UI | [docs/ja/ui/](ja/ui/README.md) | [docs/en/ui/](en/ui/README.md) |
| LSP | [docs/ja/lsp/](ja/lsp/README.md) | [docs/en/lsp/](en/lsp/README.md) |
| Utils | [docs/ja/utils/](ja/utils/README.md) | [docs/en/utils/](en/utils/README.md) |
| Views | [docs/ja/views/](ja/views/README.md) | [docs/en/views/](en/views/README.md) |
| Workers | [docs/ja/workers/](ja/workers/README.md) | [docs/en/workers/](en/workers/README.md) |
| Backend | [docs/ja/backend/](ja/backend/README.md) | [docs/en/backend/](en/backend/README.md) |

> These docs trail the source. Modules added recently — `Panes.js`, `Session.js`,
> `HtmlPreview.js`, `DirDiffView.js`, `MermaidHelper.js`, `SearchResultsView.js` — are not
> covered yet.

For cutting a build — version bumping, why releases are unsigned, and wiring
automatic updates — see **[docs/RELEASE.md](RELEASE.md)**. For adding a
theme, or writing a component that follows one, see
**[docs/THEMING.md](THEMING.md)**.

---

## Rendering untrusted documents

Opening a file is not consent to run what is inside it. Markdown permits raw
HTML and `marked` passes it through, so everything rendered from document text
goes through `utils/SanitizeHtml.js` before it reaches the DOM — script tags,
event-handler attributes and `javascript:` URLs are removed, while tables, task
lists, code highlighting, images and Mermaid blocks are kept. Mermaid runs at
`securityLevel: 'strict'`, so a diagram's `click` directive cannot call into the
page. AI task results go through the same sanitiser, and file names and error
messages are always inserted as text, never as markup. HTML files preview inside a
sandboxed iframe with scripts off by default.

The CSP lets a document load `https://` images and nothing else from the web:
scripts, frames and objects stay local. Opening a document that shows web images
therefore fetches them from their server.

Git runs through `git_exec`, which takes an argument array — there is no general
shell command reachable from the webview.
