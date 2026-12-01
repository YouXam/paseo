# Editor diff view and file editor

On web, files and changed files open in Monaco, the editor VS Code uses (`packages/app/src/ide/`).

- A changed file opens in Monaco's diff editor (`file_diff` tab): inline by default, side by side
  from the layout toggle, unchanged regions folded with VS Code's expanders, sticky scroll, find,
  and native selection and copy. When the new side is the working tree, the editor edits and
  autosaves that file. The Changes tree and commit diffs open `file_diff` only on web; native keeps
  the canvas Changes view (`git/diff-document`).
- A text file up to 1 MiB opens in the file editor (`file-panels/source/ide-text-file.web.tsx`),
  with breadcrumbs, VS Code's status bar and the same autosaving `FileEditorModel` buffer as the
  CodeMirror editor. Markdown and HTML keep Preview|Source. The CodeMirror editor still shows when
  Monaco fails to load. Native and larger files keep the read-only source view.
- Vim keybindings (Settings, Chat & panes, Editor) apply to both through `monaco-vim`
  (`ide/editor/vim.web.ts`); the mode and the `:` command line show at the left of the status
  bar, and `:w` saves.

Both talk to the project's language server for Python. `ide/editor/` holds what they share: editor
options, the theme, breadcrumbs, the status bar and the language server hook.

Both load on first use from their own chunk (`ide/lazy-editors.web.ts`). Cloudflare Workers, which
serves the web app, refuses assets over 25 MiB, and the main bundle sits just under that; keep
large web-only features out of it the same way.

## Editor tools and IDE views

The `paseo-ide` plugin runs the project's tools; the app only talks to it (`ide/plugin.ts`).

- Formatting, Organize Imports and quick fixes come from ruff in the project's environment
  (`.venv`, `venv`, `env`, then PATH), black when ruff is missing (`ide/editor/code-tools.web.ts`).
  Ruff's diagnostics are markers of their own (`source: ruff`); their fixes are code actions built
  from ruff's edits. Pyright's code actions pass through only when they carry a single-file edit.
- Definitions outside the project, such as standard library stubs, are dropped: Monaco throws when
  it previews or opens a target it has no model of.
- Linux input methods take Ctrl+. for their emoji picker, so the quick fix may never reach the
  page there; the marker hover offers the same fixes.
- The Outline, Go to Symbol and sticky scroll use the language server's symbols when one is
  attached, else Paseo's Lezer outline (`ide/monaco/outline.ts`).
- Current-line blame and file history call `git blame --contents -` and `git log --follow` through
  the plugin, so unsaved edits line up and renames are followed.
- Search, Problems, Source Control and History are panel kinds (`panels/ide-panels.tsx`). Search
  runs ripgrep with VS Code's include and exclude syntax; ripgrep's include globs override
  `.gitignore`, so the plugin drops ignored files itself. Problems runs pyright's and ruff's
  command lines as a job: the first call starts it and later calls collect it, because a check can
  outlast the daemon's 30 s plugin RPC deadline. Source Control commits through Paseo's own commit
  action; with nothing staged it commits every change, like VS Code's smart commit.

## Tabs, review and chat

- Single clicks in the Changes tree and commit diffs open a preview tab (italic title,
  `workspace-tabs/preview.ts`); the next single click replaces it in place. Double-clicking the row
  or the tab, or editing the file, keeps it. The row's double-click is read from the DOM
  `dblclick` event: React Native Web does not report the second press reliably.
- Review comments share the Changes view's draft (`useWorkingDiff`, same draft key), so comments
  made in either view show in both and Send feedback sends them together. Only lines of Paseo's
  hunks take a comment; they are what the review attachment quotes.
- Threads are Monaco view zones that reserve the lines, with the shared `InlineReviewThread` in an
  overlay widget kept on the zone's top (VS Code's zone widgets do the same). Content rendered in
  a view zone's own node sits under the text layer: after the first autofocus, clicks land on the
  editor and the thread's inputs and buttons stop working. Overlay widgets sit outside the
  editor's scrollable element, so the thread forwards wheel events to the editor. Zones set
  `showInHiddenAreas`: Monaco hides a zone whose next line is folded away. A zone reserves the
  estimated height and then follows a `ResizeObserver`.
- The editor host stays `visibility: hidden` until the first diff has rendered. Until the diff is
  computed, Monaco shows the whole new file unfolded.
- Viewed checkboxes, like GitHub's, sit on the Changes tree rows, the Changes document headers
  and the editor diff toolbar (`git/use-viewed-files.ts`). A mark stores a hash of the file's
  hunk text, not a flag: when the diff differs the file is no longer viewed and shows as changed
  since viewed, and a diff that changes back is viewed again. Line numbers are left out of the
  hash, so an edit elsewhere that only moves a hunk keeps the mark. Marks live in the review
  draft's scope (workspace, comparison, whitespace) on this device. Marking also keeps the file's
  text in IndexedDB (`git/viewed-snapshots.web.ts`), so a file changed since viewed can show only
  the changes since; localStorage's few megabytes would not hold file texts. The Changes document collapses
  viewed files and expands files that changed since; the canvas headers leave room at their
  trailing edge for the checkbox (`viewedHeaderInset`). Next unviewed in the editor diff follows
  the Changes tree's order.
- Add Comment and Add to Chat (Cmd/Ctrl+L) lead the context menu. There are no comment buttons in
  the gutter and no popup over a selection: they covered the code. The glyph margin stays on,
  empty: in the inline view it is the gap between the old and the new line numbers.
  Selections go to the chat as composer attachments.

## Shared models

One Monaco model per file URI, so a file open in its diff and in its own tab is one model, while
each tab has its own buffer. Only the editor last focused on the model writes edits to its buffer
(`followEdits`); otherwise both buffers save the same edit and the second write conflicts. The
language server bridge counts attachments per model for the same reason.

Smooth scrolling is off, as in VS Code. With it on, Find and Go to Definition stop scrolling short
of the target line.

## Colours

Syntax follows VS Code's Dark Modern and Light Modern, not Paseo's syntax palette. Monaco's Monarch
grammars only tell keywords from identifiers, so `ide/monaco/semantic-tokens.ts` adds semantic
tokens from Paseo's Lezer parsers (functions, classes, properties, modules, control flow). Monaco
reads `semanticHighlighting.enabled` from its configuration service, which only the standalone
constructor options reach; setting it on an inner editor has no effect.

## Where the data comes from

The `paseo-ide` plugin (its own repository; install it on a host with `paseo plugin add <dir>`)
serves both sides and runs language servers, so hosts get it without a daemon upgrade. The app
reaches it through `useIdePlugin`; without the plugin the tab says to install it.

- `ide.diff.sides` reads the old side from git and the new side from git or disk. It resolves the
  comparison the same way as the daemon's Changes (`uncommitted`, `base`, `all`, or a commit
  against its parent), including the `origin/` preference for the base branch.
- An editable new side is not read from the plugin. It goes through the same `FileHandle` and
  `FileEditorModel` as the source editor, so disk changes, conflicts and autosave behave the same.
- Paseo's Changes query is the refresh signal: when a file's hunks move, the sides are read again.

## Monaco

Monaco is not bundled by Metro. `scripts/copy-monaco.mjs` copies its prebuilt AMD build to
`public/monaco/<version>/` (`build:web`, `web:expo` and `build:desktop` run it), and
`ide/monaco/load.web.ts` loads it on first use. Bump `MONACO_VERSION` with the package.

- Load the translation file as a plain script before the loader. Through the AMD `vs/nls` config
  it never signals completion and the editor never loads.
- Resolve the files from the app root: a relative URL resolves against the current route.
- After loading, delete `define.amd`, or UMD modules in later app chunks pick AMD and break.
- The editor host carries `data-pmono`. The app-wide UI font rule otherwise overrides Monaco's
  code font and its codicon icon font.
- One model per URI (`acquireModel`): two tabs may show the same file.
- `copy-monaco.mjs` also copies `monaco-vim`'s UMD build to `public/monaco/<version>/`. Imported
  through Metro, it would bundle Monaco's ESM build; as a plain script loaded after Monaco it
  reads the global `monaco`.

## Language servers

The plugin spawns `basedpyright-langserver` or `pyright-langserver` per project and relays
JSON-RPC: the app sends batches with `ide.lsp.send` and long-polls `ide.lsp.poll` (20 s, under the
daemon's 30 s plugin RPC deadline). It works on daemons without plugin subscriptions. Sessions
nobody polled for 90 s are killed.

`ide/lsp/connection.ts` is the client: one connection per host, project and language, kept for a
minute after the last editor closes. It answers `workspace/configuration` with the project's
interpreter (`.venv`, `venv`, `env`, then `python3`), restarts a crashed server three times, and
reopens its documents. `ide/lsp/monaco-bridge.ts` registers Monaco's providers once and serves
only attached models. Renames that would touch other files are refused, since only the open file
can be edited there. Navigations into other project files open a file tab.
