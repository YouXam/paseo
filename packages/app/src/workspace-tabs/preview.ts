import { create } from "zustand";
import { collectAllTabs, useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";

/**
 * VS Code's preview editors: a file or diff opened with a single click shows in a preview tab
 * (italic title), and the next single click replaces it. Double-clicking the item or the tab, or
 * editing the file, keeps it. Preview state lives for the session only.
 */
const PREVIEWABLE_KINDS = new Set<WorkspaceTabTarget["kind"]>(["file", "file_diff"]);
/** A second open of the same item within this window is a double-click. */
const DOUBLE_OPEN_MS = 500;

interface PreviewTabsState {
  /** `${workspaceKey}\0${tabId}` of every preview tab. */
  tabs: Record<string, true>;
}

const usePreviewTabsStore = create<PreviewTabsState>(() => ({ tabs: {} }));

function previewKey(workspaceKey: string, tabId: string): string {
  return `${workspaceKey}\0${tabId}`;
}

export function isPreviewableTarget(target: WorkspaceTabTarget): boolean {
  return PREVIEWABLE_KINDS.has(target.kind);
}

export function isPreviewTab(workspaceKey: string, tabId: string): boolean {
  return usePreviewTabsStore.getState().tabs[previewKey(workspaceKey, tabId)] === true;
}

export function setPreviewTab(workspaceKey: string, tabId: string, preview: boolean): void {
  const key = previewKey(workspaceKey, tabId);
  const tabs = usePreviewTabsStore.getState().tabs;
  if ((tabs[key] === true) === preview) return;
  if (preview) ensurePruning();
  const next = { ...tabs };
  if (preview) next[key] = true;
  else delete next[key];
  usePreviewTabsStore.setState({ tabs: next });
}

/** Keeps a preview tab: it is no longer replaced by the next single-click open. */
export function pinWorkspaceTab(workspaceKey: string, tabId: string): void {
  setPreviewTab(workspaceKey, tabId, false);
}

export function useIsPreviewTab(workspaceKey: string | null, tabId: string): boolean {
  return usePreviewTabsStore((state) =>
    workspaceKey ? state.tabs[previewKey(workspaceKey, tabId)] === true : false,
  );
}

let lastOpen: { workspaceKey: string; tabId: string; at: number } | null = null;
/** The preview most recently opened from a tree, which a double-click there keeps. */
let lastPreviewOpen: { workspaceKey: string; tabId: string; at: number } | null = null;

/**
 * Records a single-click open of `tabId`; returns true when it repeats the previous one quickly
 * enough to be a double-click.
 */
export function recordPreviewOpen(workspaceKey: string, tabId: string, now = Date.now()): boolean {
  const repeated =
    lastOpen !== null &&
    lastOpen.workspaceKey === workspaceKey &&
    lastOpen.tabId === tabId &&
    now - lastOpen.at <= DOUBLE_OPEN_MS;
  lastOpen = repeated ? null : { workspaceKey, tabId, at: now };
  lastPreviewOpen = { workspaceKey, tabId, at: now };
  ensureDoubleClickPin();
  return repeated;
}

/**
 * A double-click on the tree row keeps its preview. React Native Web's press handling does not
 * report the second click of a double-click reliably, so listen for the browser's own event.
 */
let doubleClickPin = false;
function ensureDoubleClickPin(): void {
  if (doubleClickPin || typeof document === "undefined") return;
  doubleClickPin = true;
  document.addEventListener(
    "dblclick",
    (event) => {
      const opened = lastPreviewOpen;
      if (!opened || Date.now() - opened.at > DOUBLE_OPEN_MS + 300) return;
      // Double-clicking a word in the editor selects it; it does not keep the tab.
      if (event.target instanceof Element && event.target.closest(".monaco-editor")) return;
      pinWorkspaceTab(opened.workspaceKey, opened.tabId);
    },
    true,
  );
}

// Tab ids of files repeat when a file reopens, so forget the preview mark of a closed tab. The
// layout store imports this module indirectly, so subscribe on first use, not at import.
let pruning: (() => void) | null = null;
function ensurePruning(): void {
  pruning ??= useWorkspaceLayoutStore.subscribe((state, previous) => {
    if (state.layoutByWorkspace === previous.layoutByWorkspace) return;
    const tabs = usePreviewTabsStore.getState().tabs;
    const keys = Object.keys(tabs);
    if (keys.length === 0) return;
    const live = new Set<string>();
    for (const [workspaceKey, layout] of Object.entries(state.layoutByWorkspace)) {
      if (!layout) continue;
      for (const tab of collectAllTabs(layout.root)) live.add(previewKey(workspaceKey, tab.tabId));
    }
    const stale = keys.filter((key) => !live.has(key));
    if (stale.length === 0) return;
    const next = { ...tabs };
    for (const key of stale) delete next[key];
    usePreviewTabsStore.setState({ tabs: next });
  });
}

export function resetPreviewTabs(): void {
  usePreviewTabsStore.setState({ tabs: {} });
  lastOpen = null;
  lastPreviewOpen = null;
}
