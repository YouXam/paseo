import { useMemo, useState, type ComponentType, type ReactNode } from "react";
import type { PluginFilePanelParams, PluginFilePanelProps } from "@getpaseo/plugin/client";
import { StyleSheet } from "react-native-unistyles";
import { RetainedPanel } from "@/components/retained-panel";
import type { TextFileView } from "./toolbar";

/** A rendered view of the file's text: the panel's Preview, shown instead of its source. */
export interface TextFilePreviewProps {
  text: string;
  params: PluginFilePanelProps["params"];
  workspaceId: string;
  host: PluginFilePanelProps["host"];
}

export type TextFilePanelProps = PluginFilePanelProps & {
  /** The panel's Preview; with one, the toolbar switches between Preview and Source. */
  preview?: ComponentType<TextFilePreviewProps>;
};

/**
 * The view a panel with a preview shows. It opens on Preview, and on Source for a line target;
 * each later line target switches to Source again.
 */
export function useTextFileView(
  params: PluginFilePanelParams,
  revision: number,
): [TextFileView, (view: TextFileView) => void] {
  const lineTarget = params.lineStart ? revision : null;
  const [view, setView] = useState<TextFileView>(lineTarget === null ? "preview" : "source");
  const [shownLineTarget, setShownLineTarget] = useState(lineTarget);
  if (lineTarget !== null && lineTarget !== shownLineTarget) {
    setShownLineTarget(lineTarget);
    setView("source");
  }
  return [view, setView];
}

/**
 * A view of the panel that stays mounted, hidden, while the other view shows, so switching back
 * returns to the same scroll offset. It mounts the first time it shows.
 */
export function RetainedView({ active, children }: { active: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(active);
  if (active && !shown) setShown(true);
  if (!shown) return null;
  return (
    <RetainedPanel active={active} style={styles.view}>
      {children}
    </RetainedPanel>
  );
}

/**
 * The Preview, retained like the Source. While hidden it keeps the text it last showed, so
 * editing in Source does not render the hidden Preview on every change.
 */
export function RetainedPreview({
  active,
  preview: Preview,
  text,
  params,
  workspaceId,
  host,
}: TextFilePreviewProps & { active: boolean; preview: ComponentType<TextFilePreviewProps> }) {
  const [shownText, setShownText] = useState(text);
  if (active && shownText !== text) setShownText(text);
  const previewText = active ? text : shownText;
  const preview = useMemo(
    () => <Preview text={previewText} params={params} workspaceId={workspaceId} host={host} />,
    [Preview, previewText, params, workspaceId, host],
  );
  return <RetainedView active={active}>{preview}</RetainedView>;
}

const styles = StyleSheet.create({
  view: { minHeight: 0 },
});
