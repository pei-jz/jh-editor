# Features

[日本語](FEATURES.ja.md) · [Back to the README](../README.md)

Everything J.H Editor does, in detail. For the short tour, see the [README](../README.md).

## Editing modes

Each file opens in the view that suits it: **CSV** as a table, **Markdown** as rendered
blocks, Office files and PDFs in a preview, and
everything else — JSON, XML, HTML and TSV included — as **Text**. `Ctrl+Shift+E`, or the
view button at the top right of the editor, switches modes for that tab; the current mode
is always shown in the status bar.

| Mode | What it is |
|------|-----------|
| **Text** | CodeMirror 6 with per-language syntax highlighting, bracket & selected-word matching, whitespace markers, code folding, word wrap, and a scrollbar minimap of search hits |
| **Markdown (block)** | Notion-style block editing. `Enter` (or a second click on the selected block) edits a paragraph, heading, list or quote in place, as its Markdown source; `Ctrl+Enter` or a click elsewhere keeps the change, `Esc` drops it. `F2` or the block's pencil opens a large split modal — source on the left, live preview on the right — which code, diagrams and math always use. Tables are edited where they stand: click a cell to type in it, drag or `Shift`+click to select cells, `Delete` to clear them, `Ctrl+C` / `Ctrl+V` to copy and paste ranges with Excel, and right-click to insert or delete rows and columns (`Ctrl+;` adds a row below and `Ctrl+-` removes it; with `Shift` they act on columns: `Ctrl+Shift+;` adds one to the right, `Ctrl+Shift+-` removes it) |
| **Structure** | Tree + source dual pane for JSON / XML / HTML / JSP, with drag-and-drop node manipulation |
| **Table (CSV/TSV)** | Spreadsheet-style grid: double-click or `F2` edits a cell; virtual scrolling, row/column select, resize, sort, transpose, insert/delete rows and columns with the same keys as Markdown tables (`Ctrl+;` / `Ctrl+-` for rows, with `Shift` for columns) |
| **Diff** | Side-by-side merge where either side can be edited: line-first diff (patience) with word-level highlights, changes marked as left-only / right-only / conflict, ← / → per change and *keep both* (either order) for conflicts (`Alt+M`), paired lines lined up inside a change, sync points to line up two lines by hand (`Alt+S`), Recompare to read both sides again and line them up anew (`Alt+R`, also on returning to the tab or window; unsaved edits stay), a draggable divider to give one side more room (double-click evens it out), a line-details pane showing the cursor line and its counterpart wrapped one above the other (`Alt+D`), one horizontal scrollbar moving both panes, whitespace-ignore toggle, a change minimap, and `Ctrl+F` searching only the side the cursor is in |
| **3-way merge** | For a Git conflict: base, ours and theirs lined up row for row with the result. One click takes a side (or both); *Save and mark resolved* moves on to the next conflicted file |
| **Book** | Page-turning reading view (`Ctrl+Alt+B`) for long documents, with syntax highlighting intact. The arrow keys or `Ctrl+←` / `Ctrl+→` turn the page |
| **Office preview** | Read-only look inside `.xlsx` / `.xlsm` / `.xls` / `.ods` / `.docx` / `.pptx`, without waiting for Excel or Word to start |
| **PDF preview** | Read-only, in an editor tab — beside the code, for a spec. Zoom, fit to width, go to a page by number, select and copy text, and `Ctrl+F` across every page. Only the pages in view are drawn, so a few hundred pages open lightly. Password-protected PDFs go to the default app instead |

## Markdown

- **Live split preview** in the block edit modal
- **Mermaid** diagrams, with a **recipe helper** — pick a diagram type (sequence, flowchart,
  class, ER, state, gantt, mindmap, …) instead of re-reading the syntax every time
- **KaTeX** math, `[[WikiLinks]]` with backlink lookup, and **PDF export**
- **Paste or drop an image** — it is saved next to the document and linked relatively
- Click any diagram or image to open it full-size in a lightbox
- Reusable document **templates**
- **Document font** — choose the face and size used for Markdown prose (Meiryo by
  default, Yu Gothic, BIZ UD Gothic, …), the same in the scrolling and the page-turning view
- The block editor and the Mermaid helper go full screen with `F11` (or `Ctrl+Alt+F`);
  `Ctrl+S` saves without closing the block editor
- Prose is set in a reading face and code stays in the editor's fixed pitch, in both the
  scrolling and the page-turning view

## JH Doc

A `.jhdoc` file is a document drawn from data, parts and a theme. Click any text in the preview to
edit it in place (`E` switches to a read-only view).

- **Format bar** — select words in a field and a small bar appears just above them: bold (`Ctrl+B`),
  italic (`Ctrl+I`), strikethrough, code, text color and link (`Ctrl+K`). Press again to take it off.
  It can be taken off part of a run, or put on several lines at once. It works the same in a line you are still
  writing, in table cells and on slides, and stays away where formatting has no effect, such as code
  and chapter titles
- **Text color** — chosen by role (accent, muted, danger, success, …) rather than by a fixed color, so it
  still fits after you change the theme
- **Link targets** — a web address, a block in the same document (`#id`), or a relative path to another
  document (`other.html`)
- **Part settings** — right-click a block, or click the handle on its left, and choose *Part settings*: the kind
  of a callout, the emphasis of a card, column widths, the direction of a figure, how an image fits, and so on,
  with the result in view as you choose. The current value is marked, *(default)* removes it, and `Ctrl+Z` works.
  For custom parts (`x-`), you choose the values that the template puts into a field with fixed choices
- **Slides** — `+` on a slide's handle puts a part into that slide, or adds a new slide after it. An empty slide shows a
  button for its first part, and an unfilled spot can be written in or swapped for a part. A subtitle, a small heading
  or a date that is not there yet is added from the same handle
- **Search** (`Ctrl+F`) — works in the preview. `F3` / `Ctrl+K` also open what hides a hit: another tab, a folded
  section, another slide. The table of contents is not searched. To replace, switch to the source (`Ctrl+Shift+E`)
  (such as `variant: "{{level}}"`)

## Files & search

- **Explorer** — a virtual-scrolled tree that behaves like an ordinary file manager:
  multi-select with the usual keys, drag to move or copy, `Delete` to the Recycle Bin,
  copy and paste to and from Windows Explorer (a name already taken asks whether to overwrite or keep both),
  *Copy path* / *Copy relative path*, "Reveal in File Explorer", and open tabs that
  follow a moved or renamed file. Drag rows out to Windows Explorer, mail or chat to hand
  over a copy; type a letter to jump to the next name starting with it; *Show only this
  folder* roots the tree at one folder (`Alt+↑` steps up). The eye button beside the filter
  box also lists the files the editor cannot open: images and archives go to their default
  app on double-click, while programs (`.exe`, `.jar` …) are never started from the editor.
  *Open with Default App* hands documents (Excel, Word, HTML, CSV …) to the program the OS
  has for them — never scripts or macro-enabled Office files
- **Folder list** (`Ctrl+Alt+E`) — a folder's contents in an editor tab, with size and date
  columns to sort and resize. It works like a file manager: `Ctrl+N` / `Ctrl+Shift+N` for a
  new file or folder, cut / copy / paste, `F2` to rename, `Delete` to the Recycle Bin,
  `Backspace` or `Alt+↑` to go up, and the path at the top is clickable. Pick two items to
  compare them; drag between the list and the tree to move (`Ctrl` to copy). A setting
  makes the list follow the folder selected in the tree
- **Workspaces** — several at once, and a recent-workspaces menu (`Ctrl+Alt+O`) to
  switch in one click. The menu is split into open now, pinned and the rest; picking
  a folder open in another window brings that window forward
- **Folder Jump** (`Ctrl+Alt+J`) — type part of a folder's name and go: `Enter` or a click
  opens it as a workspace; `Ctrl+Enter` shows it in Explorer, bringing forward a window
  already on it instead of opening another; `Alt+Enter` opens a terminal there, `Ctrl+C` copies
  the path. Pin a folder with `Ctrl+D` and the folders below it are searched too. Before
  anything is typed the list is split, like the workspace menu, into open now, pinned and
  the rest. Turned on
  in Settings, the app stays in the notification area and `Win+Shift+E` (or a key of your
  choosing) brings the search up from any app
- **Grep** (`Ctrl+G`) from the open file's folder or the workspace root, or in the open file alone, with **glob filters** (`*.java`), opening into its own results tab of editable text that shows each hit's whole line (clicking a folder or file path opens and closes it, `Ctrl+Click` on a path or line goes there, and hit counts show in total and per file). Results from a folder are drawn as a folder tree that opens and closes row by row; the text keeps its full paths, and **Tree view** in the header turns the drawing off to see and edit them. **Excel files** looks inside .xlsx / .xlsm / .xls / .ods too (off by default): each matching cell is a row, `[Sheet1!C12] value`, and `Ctrl+Click` opens the workbook at that cell.
- **Search in file** (`Ctrl+F`) — a bar docked under the editor of the pane you are in, not a dialog over it, so the text stays editable beside it. Hits update as you type; `Enter` / `Shift+Enter` close the bar and put the editor's cursor on the hit (next / previous); the search stays in the status strip, with the options that are on shown at its right, and `F3` / `Ctrl+K` carry on from the text. `Esc` also closes it, and `Esc` in the text afterwards clears the search; `Ctrl+F` moves between the box and the text. In Markdown book mode the book turns to the page holding the hit. The replace keys (`Alt+Enter`, `Alt+A`) only act while the replace row is showing. Regex, case, whole word, search-in-selection (`Alt+L`), this-sheet-only and the regex templates sit in one Options menu (tap `Alt` alone, or `Alt+O`); each option that is on shows as a chip beside the box, and clicking the chip turns it off. Every option keeps its `Alt` key without opening the menu. `↑` / `↓` bring back earlier queries, and the replace row opens under the find row (`Alt+P`). While it is showing the bar stays open: `Enter` / `Shift+Enter` in the find box only move to the next / previous hit, and `Enter` in the replace box replaces the current hit and moves on. After a click in the text, the first press shows the next hit from there and the second replaces it.
- **File search** (`Ctrl+Shift+R`) — the workspace's file list is indexed
  once, then every keystroke narrows it in milliseconds. The best match comes first —
  exact name, then a name that starts with the query, then one that contains it, then
  the folder path — and the letters in order are enough (`flsrch` finds
  `FileSearch.js`); recently opened files win a tie. Globs work (`*設計*.xlsx`, or a
  path glob with `/`), and `Enter` opens the hit — a workbook straight into the Office
  preview, so finding one design document among thousands and reading it is a few keys
- **One palette for finding anything** — the first character picks what it searches:
  nothing for files, `@` open tabs (most recently used first, so `Ctrl+T` `Enter` goes
  back to the previous tab), `>` commands, `#` headings and functions in the file, `:` a
  line, `?` text across the workspace. `Ctrl+Shift+R`, `Ctrl+T`, `Ctrl+Shift+P`, `Ctrl+O`
  and `Ctrl+L` open it with their prefix already typed
  — shown as a list or as a **folder tree** (`Ctrl+Alt+T`), and resizable by dragging
  its edges
- **Path in the title bar** — each folder opens a list of what is in it (step into
  subfolders, open a sibling file); the file name lists its headings and functions
- **Compare** two files from the explorer, or two whole **folders** (recursive: differing files
  open as a diff, files present on only one side are marked `+` / `-`)
- **Printing** (`Ctrl+P`) — a preview first, where you choose to keep the theme's
  colours (the dark background included) or print on white; code gets syntax colours and
  optional line numbers, Markdown prints fully rendered. "Save as PDF" is in the dialog that follows
- **Huge files** — beyond a threshold, files open through a Rust `mmap` backend that serves
  only the visible lines; editing uses a `ropey`-backed sliding window, so a 100 MB log
  neither freezes the UI nor gets pulled into JS memory
- **Encoding** — auto-detection (`chardetng`) plus manual override (UTF-8, Shift-JIS, EUC-JP, …),
  and explicit CRLF/LF control that never changes on its own
- **Office files and PDFs** — `.xlsx` / `.docx` / `.pptx` and `.pdf` open in a preview
  rather than being hidden as binaries; they appear in the explorer and in file search

## Office preview

Opening a spreadsheet to check one column should not cost an Excel cold start. These
open read-only, in milliseconds, from the file itself — `calamine` for workbooks and the
OOXML parts for `.docx` / `.pptx`. Nothing here can write, so a preview can never be
mistaken for an editor; the header has a button that hands the file to the real
application when it turns out you wanted that after all.

- **Spreadsheets** — sheet tabs, and the sheet's own **column widths, row heights, merged
  cells and borders**, so a Japanese 設計書 drawn on a grid of 2.5-character columns still
  looks like the page its author laid out. Dates are shown in the format the sheet asks
  for, formulas as their computed value. Gridlines follow the sheet's own setting and can
  be toggled; columns and rows can be dragged to a new size
- **Selecting and copying** — drag across cells, `Shift`+click to extend, `Ctrl+C` to copy
  the rectangle as TSV; it pastes straight back into Excel
- **Presentations** — title, indented bullets and speaker notes, slide by slide
- **Documents** — headings, paragraphs, both kinds of list, and tables
- **Moving about** — the arrow keys walk the selected cell and the sheet scrolls to
  follow, `Shift`+arrow stretches the range, and a merged box is one step across.
  `Ctrl+F` searches the preview — a workbook as a whole by default, or only the sheet on
  screen (`Alt+B`, remembered); `Ctrl+PageUp` / `Ctrl+PageDown` move between sheets

Not carried over: fonts, fills, charts, images and shapes. What you get is the text and
the numbers, which is what a "let me just check something" open is after.

## Window & session

- **Split editor** — `Ctrl+\` splits right and `Ctrl+Alt+\` splits down, moving the current
  tab to the new side (with only one tab, both sides show it). Split again for up to four panes. Drag a tab to the right or
  bottom edge to split that way; a box shows where it will land and says what will happen.
  `Ctrl`+drag shows the same document on both sides, for two distant places in one file
- **Tabs** — `Alt+←` / `Alt+→` go back and forward through the tabs you looked at, as a
  browser does. Pin a tab from its menu to keep it at the front and out of bulk closes
  (past three pins, the rest fold into a *+N* list). `Ctrl` / `Shift`+click selects several
  tabs to move or close together — or two, to compare them. The tab menu also has
  **Close to the Right** and **Close Saved Tabs**, asking once about any unsaved work
- **Session restore** — open tabs, active tab, split layout and scroll position come back
- **Draft recovery** — unsaved buffer text is persisted separately and restored after a crash
- **HTML preview** — for `.html` files, a side-by-side preview. Scripts are **off** by default;
  relative CSS/images resolve because their URLs are rewritten to absolute asset URLs

## Git

- **Status panel** — branch selector (filterable), stage/unstage, commit, push/pull/fetch
- **Several files at once** — Ctrl/Shift+click (or Shift+arrows, Ctrl+A) to pick files, then stage, unstage, revert or delete them together; drag them between *Changes* and *Staged Changes*. Deleting goes to the Recycle Bin
- **Compare in an editor tab** — modified, added, deleted and untracked files against
  HEAD, from a click or the context menu; the working-tree side stays editable, and
  `Ctrl+↑` / `Ctrl+↓` step through the changed files
- **History graph** — commit list with search, a branch filter, per-commit file lists,
  two-revision comparison, and working-tree ↔ commit comparison
- **Merge, rebase, reset** — plus *Undo last commit*. Uncommitted changes are carried
  across; when a merge or rebase stops on a conflict, the first conflicted file opens
  in the 3-way merge view
- **Conflicts** — listed in their own section, with the merge/rebase state shown at the
  top; take one side from the context menu, or resolve line by line in the 3-way view.
  *Stage All* leaves conflicted files alone
- **Authentication in the editor** — username / password and SSH key passphrase prompts
  appear as an editor dialog, optionally remembered until J.H Editor closes. Git
  Credential Manager keeps working as before
- Status badges: `M` modified · `U` untracked · `D` deleted · `S` staged

## AI (J.H AI Agent integration)

**Off by default.** Turn it on under Settings → Agent (*Use AI features*); no restart is
needed. While it is off the editor never looks for the agent — no config read, no local
connection attempt, no install check — and the AI commands, buttons and keys are not shown.

J.H Editor does **not** ship an LLM, embeddings, or a vector index. It connects to the
sibling **[J.H AI Agent](https://github.com/pei-jz/jh-ai-agent)** server and acts as an **MCP server toward it** —
the agent's model calls back into the editor for context.

- **Tools exposed to the agent** — `get_buffer`, `get_selection`, `list_open_files`,
  `read_workspace_file`, `list_workspace_files`, `get_diagnostics`
- **Inline AI** (`Ctrl+Space`) — Explain / Refactor / Add Types / Error Handling / To Code.
  Rewrites come back as a **diff you review and apply**, never as a silent buffer edit
- **Activity dock** — live task status with a Stop button
- **Pairing, not a token file** — the editor finds the agent on its own (the port it
  publishes, `14300` by default) and asks to connect; you approve in the agent's window
  after comparing a six-digit code. The grant lives in memory only, so closing either app
  ends it. A different address can be set in Settings
- **Turned on, but the agent is not running** — nothing is probed at startup. When you
  open the inline AI popup or the chat panel and the agent does not answer, the panel
  says so, with a *Connect…* button that starts the agent (or opens its download page)

## Language support

- **LSP** — `rust-analyzer` and `typescript-language-server` (completion, hover, diagnostics,
  Go to Definition `F12`, Find References `Shift+F12`). A status-bar warning appears when a
  server is configured but not installed; nothing is auto-installed
- **Vim mode** (`Ctrl+Alt+V`) via `@replit/codemirror-vim`

## Customization

- **8 themes, each light and dark**, following the OS if you like (see [Themes](#themes)),
  and a **theme per workspace** so windows on
  different projects are easy to tell apart
- **Fonts** — separate family/size for editor, UI, Markdown documents and terminal
- **Shortcuts** — scope-aware system with a searchable in-app guide (`F1`) and a command
  palette (`Ctrl+Shift+P`)
- **SSH connections** — the SSH button of the terminal opens saved connections. Made with AWS and other cloud
  servers in mind: a `.pem` key, a bastion host in between, or AWS Session Manager (needs the AWS CLI and its plugin).
  Paste the `ssh` command the EC2 console shows into the host field to fill the form. When ssh would refuse a key
  because others can read it, the dialog says so and fixes it. It runs the system's OpenSSH. Passwords are typed in
  the dialog or in the terminal and never stored. A lost connection keeps its screen; `Enter` connects again
- **Integrated terminal** — xterm.js over a native PTY (toggled from the title bar or `` Ctrl+` ``).
  It can sit below the editor, to the right, or in an editor tab, where it gets the full
  height and can be split beside a file; closing the tab leaves the shell running.
  Split it to see several shells at once, side by side or stacked, and drag the line between them;
  **Show all open terminals together** on the split button tiles the running ones, and the button on a
  row of the list adds just that one (right-click to put it underneath, or take it out again).
  Each terminal can have its own background color (the round button in the list, or right-click),
  kept for new terminals of the same shell if you like.
  The list can be hidden, or resized by dragging its edge.
  Dropping a file anywhere on it types the full path; the scrollback length is a setting

---

## Themes

<p align="center">
  <img src="images/themes.png" alt="The same Java file in the light and dark halves of the themes" width="820">
</p>

Pick a **theme** and a **mode** — Light, Dark, or *Match the system*, which follows the
OS as it switches. Every theme has both halves.

| Theme | Light | Dark |
|-------|-------|------|
| Standard | Plain white editor and explorer | Neutral charcoal |
| Paper | Aged paper on a desk, ruled lines behind Markdown | Kraft paper at night; Book mode lays the sheet on a desk |
| Ink Brush (水墨) | Washi, with ink-wash mountains along the mount | Near-black ink |
| **Hanging Scroll (掛軸)** — default | Indigo brocade mount around moon-white silk | Deep indigo silk, gold-damask mount, vermillion seal |
| Bamboo Slip (竹簡) | Fresh green slips, brown ink | Charred slips bound with cord; Mincho on the chrome of both |
| Coffee | Catppuccin Latte | Catppuccin Mocha |
| Nord | Snow Storm greys, inks darkened to read | Nord's own palette, form controls included |
| Solarized | Body text darkened for contrast | Contrast raised |

Which half is showing decides the syntax, Mermaid and terminal palettes. Hanging Scroll's
light half counts as light: its mount is indigo, but the sheet you read is pale silk. A
workspace can pick its own theme and its own mode; either one left unset follows the global
setting. To add a theme, see
[docs/THEMING.md](THEMING.md).

---

## Key shortcuts

Press **`F1`** (or `Ctrl+/`) for the searchable in-app guide — it is generated from the same
definitions the app dispatches, so it cannot drift out of date.

| Shortcut | Action |
|----------|--------|
| `F1` / `Ctrl+/` | Shortcut guide |
| `Ctrl+S` | Save |
| `Ctrl+N` / `Ctrl+W` | New file / Close tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Alt+←` / `Alt+→` | Back / forward through the tabs you looked at |
| `Ctrl+Shift+P` | Command palette |
| `Ctrl+P` | Print (preview, keeping the theme colours or on white) |
| `Ctrl+Shift+R` | File search |
| `Ctrl+T` | Tab search |
| `Ctrl+G` | Grep in a folder or the open file (supports globs) |
| `Ctrl+F` | Search in file |
| `F3` / `Shift+F3` | Find next / previous |
| `Ctrl+L` / `Ctrl+O` | Go to line / Outline |
| `Ctrl+Shift+E` | Toggle view mode (Text ⇄ Structure / Table / Markdown) |
| `Ctrl+Alt+P` | Toggle preview (Markdown / HTML) |
| `Ctrl+Alt+B` | Book mode (`Ctrl+←` / `Ctrl+→` turn the page) |
| `F11` | The editor alone, full screen (`F11` again or `Esc` to go back) |
| `F11` / `Ctrl+Alt+F` | Full screen — Markdown block editor and Mermaid helper (`Esc` steps back out) |
| `Ctrl+Alt+O` | Recent workspaces |
| `Ctrl+Alt+J` | Folder Jump |
| `Ctrl+Alt+E` | Folder list of the open file's folder |
| `` Ctrl+` `` / `Ctrl+@` | Toggle terminal (`Ctrl+@` on a JIS keyboard) |
| `Alt+Shift++` / `Alt+Shift+-` | Terminal: split to the right / downward |
| `Ctrl+Alt+Arrow` | Terminal: move to the pane in that direction |
| `Ctrl+PageUp` / `Ctrl+PageDown` | Previous / next sheet in the Office preview |
| `Arrow keys` / `Shift`+arrow | Office preview: move the selected cell / stretch the range |
| `Ctrl+\` / `Ctrl+Alt+\` | Split editor right / down |
| `Ctrl+Shift+\` | Focus other pane |
| `Ctrl+Shift+W` | Close split |
| `Ctrl+Arrow` | Markdown table: the next cell in that direction |
| `Ctrl+Shift+D` / `Ctrl+Alt+D` | Compare with file / Compare scratch text |
| `Alt+M` / `Alt+S` / `Alt+R` / `Alt+D` / `Alt+I` | Compare: keep both / sync point / recompare / line details / ignore whitespace |
| `Ctrl+Space` | Inline AI (when AI features are on) |
| `Ctrl+Alt+C` | AI chat (when AI features are on) |
| `F12` / `Shift+F12` | Go to definition / Find references |
| `Ctrl+Alt+V` | Vim mode |
| `Ctrl+Alt+W` | Whitespace markers |
| `Shift+Alt+F` | Format |
| `Ctrl+1` / `Ctrl+2` | Focus explorer / editor |
| `F2` | Edit Markdown block · rename in explorer · edit CSV cell |
