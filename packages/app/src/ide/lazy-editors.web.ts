// The IDE editors load in their own chunk, on first use: with them, the main web bundle passes the
// 25 MiB asset limit of Cloudflare Workers, which serves the web app.
export { FileDiffView } from "./diff/file-diff-editor.web";
export { IdeTextFile } from "@/file-panels/source/ide-text-file-editor.web";
export { HistoryView } from "./views/history-view.web";
export { ProblemsView } from "./views/problems-view.web";
export { SearchView } from "./views/search-view.web";
export { SourceControlView } from "./views/source-control-view.web";
