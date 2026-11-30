// Copies Monaco's prebuilt AMD editor into public/ for the web diff view. Metro does not bundle
// Monaco (CSS imports and web workers); the app loads it from these static files on first use.
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
// The package exports no package.json, so find it the way Node finds node_modules.
let packageJson = null;
for (let directory = app; !packageJson; directory = dirname(directory)) {
  const candidate = join(directory, "node_modules", "monaco-editor", "package.json");
  if (existsSync(candidate)) packageJson = candidate;
  else if (dirname(directory) === directory) throw new Error("monaco-editor is not installed");
}
const { version } = JSON.parse(readFileSync(packageJson, "utf8"));
const target = join(app, "public", "monaco", version, "vs");

if (existsSync(join(target, "loader.js"))) process.exit(0);
rmSync(join(app, "public", "monaco"), { recursive: true, force: true });
cpSync(join(dirname(packageJson), "min", "vs"), target, { recursive: true });
console.log(`Copied Monaco ${version} to public/monaco/${version}/vs`);
