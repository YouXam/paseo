/**
 * What a file looked like when it was marked viewed, for "Changes since viewed". Kept on web only,
 * where the editor diff shows it (`viewed-snapshots.web.ts`).
 */
export function saveViewedSnapshot(_key: string, _text: string): void {}

export async function loadViewedSnapshot(_key: string): Promise<string | null> {
  return null;
}
