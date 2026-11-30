# Editor diff view

On web, a changed file opens in Monaco's diff editor (`file_diff` tab, `packages/app/src/ide/`):
inline by default, side by side from the layout toggle, unchanged regions folded with VS Code's
expanders, sticky scroll, find, and native selection and copy. When the new side is the working
tree, the editor edits and autosaves that file and, for Python, talks to a language server.
Native keeps the canvas Changes view (`git/diff-document`); the Changes tree and commit diffs open
`file_diff` only on web.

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
