import { revealWorkspaceTab } from "./navigation";
import type { OpenInSidePanePreferences } from "@/hooks/use-settings";
import {
  collectAllTabs,
  collectAllPanes,
  DEFAULT_PANE_ID,
  findPaneById,
  findPaneContainingTab,
  selectSheetTab,
  useWorkspaceLayoutStore,
  type WorkspaceTabPlacement,
} from "@/stores/workspace-layout-store";
import { getPanelInstanceAttributes } from "@/panels/panel-instance-attributes";
import { workspaceTabTargetsEqual } from "@/workspace-tabs/identity";
import {
  isPreviewTab,
  isPreviewableTarget,
  pinWorkspaceTab,
  recordPreviewOpen,
  setPreviewTab,
} from "@/workspace-tabs/preview";
import type { WorkspaceTab, WorkspaceTabTarget } from "@/workspace-tabs/model";

export type OpenInSidePaneSource = keyof OpenInSidePanePreferences;
export type WorkspaceTargetOpenLocation = "main" | "side";

interface OpenWorkspaceTargetInput {
  workspaceKey: string | null;
  target: WorkspaceTabTarget;
  parentTabId?: string | null;
}

export interface OpenPreferredWorkspaceTargetInput extends OpenWorkspaceTargetInput {
  source: OpenInSidePaneSource;
  preferences: OpenInSidePanePreferences;
}

interface OpenWorkspaceTargetAtLocationInput extends OpenWorkspaceTargetInput {
  location: WorkspaceTargetOpenLocation;
}

interface OpenPreferredWorkspacePreviewInput extends OpenPreferredWorkspaceTargetInput {
  serverId: string;
  workspaceId: string;
  explorerSidebarPaneId: string | null;
  lastMainPaneId: string | null;
}

/** A side pane exists only where the workspace renders split panes. */
function canOpenBeside(): boolean {
  return useWorkspaceLayoutStore.getState().layoutMode === "split-panes";
}

function resolveMainPane(input: {
  workspaceKey: string;
  explorerSidebarPaneId: string | null;
  lastMainPaneId: string | null;
}) {
  const layout = useWorkspaceLayoutStore.getState().layoutByWorkspace[input.workspaceKey];
  if (!layout) return null;
  const panes = collectAllPanes(layout.root);
  return (
    panes.find(
      (pane) =>
        pane.id === input.lastMainPaneId &&
        pane.id !== input.explorerSidebarPaneId &&
        pane.hidden !== true,
    ) ??
    panes.find((pane) => pane.id === DEFAULT_PANE_ID && pane.hidden !== true) ??
    panes.find((pane) => pane.id !== input.explorerSidebarPaneId && pane.hidden !== true) ??
    null
  );
}

function canReplacePreview(input: {
  workspaceKey: string;
  serverId: string;
  workspaceId: string;
  tabId: string;
  currentTarget: WorkspaceTabTarget;
  nextTarget: WorkspaceTabTarget;
}): boolean {
  if (input.nextTarget.kind === "working_diff") {
    return input.currentTarget.kind === "working_diff";
  }
  return (
    isPreviewableTarget(input.nextTarget) &&
    isPreviewableTarget(input.currentTarget) &&
    isPreviewTab(input.workspaceKey, input.tabId) &&
    !getPanelInstanceAttributes({
      serverId: input.serverId,
      workspaceId: input.workspaceId,
      tabId: input.tabId,
    }).modified
  );
}

/**
 * Like VS Code, the pane's preview tab is replaced wherever it is, keeping its position; the
 * Changes view (working_diff) is reused only when it is the active tab.
 */
function findReplaceablePreview(input: {
  workspaceKey: string;
  serverId: string;
  workspaceId: string;
  activeTab: WorkspaceTab | null;
  paneTabs: readonly WorkspaceTab[];
  target: WorkspaceTabTarget;
}): WorkspaceTab | null {
  const candidates = input.activeTab ? [input.activeTab, ...input.paneTabs] : input.paneTabs;
  return (
    candidates.find(
      (tab) =>
        (tab === input.activeTab || isPreviewTab(input.workspaceKey, tab.tabId)) &&
        canReplacePreview({
          workspaceKey: input.workspaceKey,
          serverId: input.serverId,
          workspaceId: input.workspaceId,
          tabId: tab.tabId,
          currentTarget: tab.target,
          nextTarget: input.target,
        }),
    ) ?? null
  );
}

/** Opens an implicit target according to its source-specific desktop preference. */
export function openPreferredWorkspaceTarget(
  input: OpenPreferredWorkspaceTargetInput,
): string | null {
  return openWorkspaceTargetAtLocation({
    workspaceKey: input.workspaceKey,
    target: input.target,
    location: input.preferences[input.source] ? "side" : "main",
    parentTabId: input.parentTabId,
  });
}

/** Opens an implicit target at the user's preferred main or side location. */
export function openWorkspaceTargetAtLocation(
  input: OpenWorkspaceTargetAtLocationInput,
): string | null {
  if (!input.workspaceKey) return null;
  const store = useWorkspaceLayoutStore.getState();
  const layout = store.layoutByWorkspace[input.workspaceKey];
  const targetAlreadyExists = Boolean(
    layout &&
    collectAllTabs(layout.root).some((tab) => workspaceTabTargetsEqual(tab.target, input.target)),
  );
  const shouldOpenBeside = canOpenBeside() && input.location === "side";
  let placement: WorkspaceTabPlacement | undefined;
  if (shouldOpenBeside && !targetAlreadyExists) {
    const paneId = store.ensureSidePane(input.workspaceKey);
    placement = paneId ? { mode: "prefer", paneId } : undefined;
  } else if (!shouldOpenBeside && layout && input.parentTabId) {
    // A target opened from a tab belongs in that tab's pane, whichever pane has focus.
    const parentPane = findPaneContainingTab(layout.root, input.parentTabId);
    placement = parentPane ? { mode: "prefer", paneId: parentPane.id } : undefined;
  }
  return revealWorkspaceTab(
    input.workspaceKey,
    store.openTab({
      workspaceKey: input.workspaceKey,
      target: input.target,
      intent: "reveal",
      placement,
      parentTabId: input.parentTabId ?? undefined,
    }),
  );
}

function paneTabsOf(workspaceKey: string, paneId: string) {
  const layout = useWorkspaceLayoutStore.getState().layoutByWorkspace[workspaceKey];
  const pane = layout ? findPaneById(layout.root, paneId) : null;
  const allTabs = layout ? collectAllTabs(layout.root) : [];
  const paneTabs = (pane?.tabIds ?? []).flatMap((tabId) => {
    const tab = allTabs.find((entry) => entry.tabId === tabId);
    return tab ? [tab] : [];
  });
  const activeTab = paneTabs.find((tab) => tab.tabId === pane?.focusedTabId) ?? null;
  return { paneTabs, activeTab };
}

/** Opens a tree selection while reusing an unmodified preview in its destination pane. */
export function openPreferredWorkspacePreview(
  input: OpenPreferredWorkspacePreviewInput,
): string | null {
  if (!input.workspaceKey) return null;
  const store = useWorkspaceLayoutStore.getState();
  const layout = store.layoutByWorkspace[input.workspaceKey];
  if (!layout) return null;
  const existing = collectAllTabs(layout.root).find((tab) =>
    workspaceTabTargetsEqual(tab.target, input.target),
  );
  if (existing) {
    // Opening the shown item again right away is a double-click, which keeps its preview tab.
    if (recordPreviewOpen(input.workspaceKey, existing.tabId)) {
      pinWorkspaceTab(input.workspaceKey, existing.tabId);
    }
    return openPreferredWorkspaceTarget(input);
  }
  // The sheet is already a single replaceable slot, so it needs no preview tab.
  if (selectSheetTab(store, { workspaceKey: input.workspaceKey, target: input.target }) !== null) {
    return openPreferredWorkspaceTarget(input);
  }

  const mainPane = resolveMainPane({
    workspaceKey: input.workspaceKey,
    explorerSidebarPaneId: input.explorerSidebarPaneId,
    lastMainPaneId: input.lastMainPaneId,
  });
  const destinationPaneId =
    canOpenBeside() && input.preferences[input.source]
      ? store.ensureSidePane(input.workspaceKey)
      : mainPane?.id;
  if (!destinationPaneId) return null;
  const { paneTabs, activeTab } = paneTabsOf(input.workspaceKey, destinationPaneId);
  const replaceable = findReplaceablePreview({
    workspaceKey: input.workspaceKey,
    serverId: input.serverId,
    workspaceId: input.workspaceId,
    activeTab,
    paneTabs,
    target: input.target,
  });
  let tabId: string | null;
  if (replaceable) {
    tabId = store.replaceTab(input.workspaceKey, replaceable.tabId, input.target);
    if (tabId !== replaceable.tabId) setPreviewTab(input.workspaceKey, replaceable.tabId, false);
  } else {
    tabId = store.openTab({
      workspaceKey: input.workspaceKey,
      target: input.target,
      // A replaced preview keeps its tab id, which is the deterministic id of the file it first
      // showed; a new preview gets its own id so the two can never collide.
      intent: isPreviewableTarget(input.target) ? "new" : "reveal",
      placement: { mode: "pane", paneId: destinationPaneId },
      parentTabId: input.parentTabId ?? activeTab?.tabId ?? undefined,
    });
  }
  if (tabId && isPreviewableTarget(input.target)) {
    setPreviewTab(input.workspaceKey, tabId, true);
    recordPreviewOpen(input.workspaceKey, tabId);
  }
  return revealWorkspaceTab(input.workspaceKey, tabId);
}

/**
 * Explicit Open to Side: creates the side pane and places the target there. Without split panes
 * the target opens like any other.
 */
export function openWorkspaceTargetBeside(input: OpenWorkspaceTargetInput): string | null {
  if (!input.workspaceKey) return null;
  if (!canOpenBeside()) {
    return openWorkspaceTargetAtLocation({ ...input, location: "main" });
  }
  const store = useWorkspaceLayoutStore.getState();
  const paneId = store.ensureSidePane(input.workspaceKey);
  return revealWorkspaceTab(
    input.workspaceKey,
    store.openTab({
      workspaceKey: input.workspaceKey,
      target: input.target,
      intent: "reveal",
      placement: paneId ? { mode: "pane", paneId } : undefined,
      parentTabId: input.parentTabId ?? undefined,
    }),
  );
}
