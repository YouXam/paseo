import { MONACO_VERSION } from "./version";
import type { MonacoApi } from "./types";

interface AmdRequire {
  (modules: string[], onLoad: () => void, onError: (error: unknown) => void): void;
  config(config: Record<string, unknown>): void;
}

interface MonacoWindow {
  monaco?: MonacoApi;
  require?: AmdRequire;
  define?: { amd?: unknown };
}

let loading: Promise<MonacoApi> | null = null;

/** Monaco's interface languages; others fall back to English. */
const MONACO_LANGUAGES: Record<string, string> = {
  zh: "zh-cn",
  "zh-cn": "zh-cn",
  "zh-hans": "zh-cn",
  "zh-tw": "zh-tw",
  "zh-hant": "zh-tw",
  ja: "ja",
  ko: "ko",
  de: "de",
  fr: "fr",
  es: "es",
  it: "it",
  ru: "ru",
  "pt-br": "pt-br",
};

function monacoLanguage(language: string): string {
  const lower = language.toLowerCase();
  return MONACO_LANGUAGES[lower] ?? MONACO_LANGUAGES[lower.split("-")[0] ?? ""] ?? "en";
}

/**
 * Loads Monaco's prebuilt AMD editor from `public/monaco/` once. Metro does not bundle it: its CSS
 * imports and web workers need a real module loader, and most sessions never open the editor.
 * The interface language is fixed by the first load.
 */
export function loadMonaco(language: string): Promise<MonacoApi> {
  loading ??= load(language).catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.addEventListener("load", () => resolve());
    script.addEventListener("error", () => reject(new Error("Could not load the code editor")));
    document.head.appendChild(script);
  });
}

async function load(language: string): Promise<MonacoApi> {
  const target = window as unknown as MonacoWindow;
  // Static files sit at the app root (the web host, or `paseo://app/` in the desktop app); a
  // relative URL would resolve against the current route.
  const base = new URL(`/monaco/${MONACO_VERSION}/vs`, window.location.href).href;
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = `${base}/editor/editor.main.css`;
  document.head.appendChild(style);
  // Translations are a plain script that sets globals before the editor loads; through the AMD
  // loader (`vs/nls` config) it never signals completion.
  const translation = monacoLanguage(language);
  if (translation !== "en")
    await loadScript(`${base}/nls/lang/${translation}.js`).catch(() => undefined);
  await loadScript(`${base}/loader.js`);
  const amdRequire = target.require;
  if (!amdRequire) throw new Error("Could not load the code editor");
  amdRequire.config({ paths: { vs: base } });
  await new Promise<void>((resolve, reject) =>
    amdRequire(["vs/editor/editor.main"], resolve, reject),
  );
  // UMD modules in later app chunks check `define.amd`; hide it so they keep using CommonJS.
  // Monaco's own lazy modules only call `define`.
  if (target.define) delete target.define.amd;
  if (!target.monaco) throw new Error("Could not load the code editor");
  return target.monaco;
}
