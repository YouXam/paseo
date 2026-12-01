// Copies Monaco's prebuilt AMD editor into public/ for the web editors, with monaco-vim's UMD
// build beside it. Metro does not bundle Monaco (CSS imports and web workers), and monaco-vim
// would pull Monaco's ESM build into the app bundle; the app loads both from these static files.
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
// The package exports no package.json, so find it the way Node finds node_modules.
function packageDirectory(name) {
  for (let directory = app; ; directory = dirname(directory)) {
    const candidate = join(directory, "node_modules", name, "package.json");
    if (existsSync(candidate)) return dirname(candidate);
    if (dirname(directory) === directory) throw new Error(`${name} is not installed`);
  }
}
const monacoPackage = packageDirectory("monaco-editor");
const { version } = JSON.parse(readFileSync(join(monacoPackage, "package.json"), "utf8"));
const root = join(app, "public", "monaco", version);
const vim = join(root, "monaco-vim.js");

if (existsSync(join(root, "vs", "loader.js")) && existsSync(vim)) process.exit(0);
rmSync(join(app, "public", "monaco"), { recursive: true, force: true });
cpSync(join(monacoPackage, "min", "vs"), join(root, "vs"), { recursive: true });
cpSync(join(packageDirectory("monaco-vim"), "dist", "monaco-vim.umd.js"), vim);
console.log(`Copied Monaco ${version} and monaco-vim to public/monaco/${version}`);
