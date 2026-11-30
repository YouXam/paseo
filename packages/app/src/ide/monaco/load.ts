import type { MonacoApi } from "./types";

/** Monaco runs only in a browser; native builds keep Paseo's own diff and source views. */
export function loadMonaco(_language: string): Promise<MonacoApi> {
  return Promise.reject(new Error("The code editor is available on web only"));
}
