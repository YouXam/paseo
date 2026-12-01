import { memo, useCallback, useMemo, type ComponentType, type ReactNode } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ChevronDown, ChevronRight } from "lucide-react-native";
import { createMaterialFileIcon } from "@/components/material-file-icon";
import { extraMutedIconColorMapping } from "@/components/ui/icon-color";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useIdePlugin } from "@/ide/plugin";
import { usePaneContext } from "@/panels/pane-context";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";

const ThemedChevronRight = withUnistyles(ChevronRight);
const ThemedChevronDown = withUnistyles(ChevronDown);

/** A path the plugin reports against the repository root, as the workspace's tabs name it. */
export function toWorkspacePath(root: string, cwd: string, path: string): string {
  const absolute = `${root.replace(/\/$/, "")}/${path}`;
  const prefix = `${cwd.replace(/\/$/, "")}/`;
  return absolute.startsWith(prefix) ? absolute.slice(prefix.length) : absolute;
}

/** What every IDE view needs from its pane: the host's plugin and ways to open things. */
export function useIdeView() {
  const pane = usePaneContext();
  const { serverId, workspaceId, openFileInWorkspace, openPreferredTarget, openTab } = pane;
  const cwd = useWorkspaceDirectory(serverId, workspaceId);
  const plugin = useIdePlugin(serverId);
  const openFile = useCallback(
    (path: string, line?: number) =>
      openFileInWorkspace({
        location: line ? { path, lineStart: line } : { path },
        disposition: "preferred",
      }),
    [openFileInWorkspace],
  );
  const openFileDiff = useCallback(
    (path: string, sha?: string) =>
      openPreferredTarget({ kind: "file_diff", path, ...(sha ? { sha } : {}) }, "diffs"),
    [openPreferredTarget],
  );
  const openCommit = useCallback((sha: string) => openTab({ kind: "commit_diff", sha }), [openTab]);
  return { serverId, workspaceId, cwd, plugin, openFile, openFileDiff, openCommit, openTab };
}

/** Material file icons carry their own colours; this only shows for unknown types. */
const FILE_ICON_FALLBACK_COLOR = "#8b8b8b";

export function fileName(path: string): string {
  return path.split("/").findLast(Boolean) ?? path;
}

export function directoryOf(path: string): string {
  const index = path.lastIndexOf("/");
  return index > 0 ? path.slice(0, index) : "";
}

/** A file's icon, name and folder, like VS Code's tree rows. */
export const FileLabel = memo(function FileLabel({
  path,
  muted = false,
}: {
  path: string;
  muted?: boolean;
}) {
  const name = fileName(path);
  const Icon = useMemo(() => createMaterialFileIcon(name), [name]);
  return (
    <View style={styles.fileLabel}>
      <Icon size={14} color={FILE_ICON_FALLBACK_COLOR} />
      <Text style={muted ? styles.fileNameMuted : styles.fileName} numberOfLines={1}>
        {name}
      </Text>
      <Text style={styles.directory} numberOfLines={1}>
        {directoryOf(path)}
      </Text>
    </View>
  );
});

/**
 * A collapsible group heading with a count, like VS Code's "Changes" section: a title, or a
 * file's icon and name. The children are its actions.
 */
export function SectionHeader({
  title,
  path,
  count,
  collapsed,
  onToggle,
  children,
  testID,
}: {
  title?: string;
  path?: string;
  count?: number;
  collapsed: boolean;
  onToggle(): void;
  children?: ReactNode;
  testID?: string;
}) {
  const Chevron = collapsed ? ThemedChevronRight : ThemedChevronDown;
  return (
    <View style={styles.sectionRow} testID={testID}>
      <PressHighlight accessibilityRole="button" style={styles.sectionToggle} onPress={onToggle}>
        <Chevron size={14} uniProps={extraMutedIconColorMapping} />
        {path ? (
          <FileLabel path={path} />
        ) : (
          <Text style={styles.sectionTitle} numberOfLines={1}>
            {title}
          </Text>
        )}
      </PressHighlight>
      {children ? <View style={styles.sectionActions}>{children}</View> : null}
      {count !== undefined ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{count}</Text>
        </View>
      ) : null}
    </View>
  );
}

interface ActionIconProps {
  size: number;
  uniProps: typeof extraMutedIconColorMapping;
}

/** A toolbar button that calls `onPress` with `value`, so lists need no closure per row. */
export function ValueButton<T>({
  label,
  icon: Icon,
  value,
  onPress,
  disabled,
  selected,
  testID,
}: {
  label: string;
  icon: ComponentType<ActionIconProps>;
  value: T;
  onPress(value: T): void;
  disabled?: boolean;
  selected?: boolean;
  testID?: string;
}) {
  const press = useCallback(() => onPress(value), [onPress, value]);
  return (
    <ToolbarButton
      label={label}
      disabled={disabled}
      selected={selected}
      testID={testID}
      onPress={press}
    >
      <Icon size={13} uniProps={extraMutedIconColorMapping} />
    </ToolbarButton>
  );
}

/** A centered message for an empty, loading or unavailable view. */
export function ViewMessage({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <View style={styles.message} testID={testID}>
      <Text style={styles.messageText}>{children}</Text>
    </View>
  );
}

export const ideViewStyles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    paddingHorizontal: theme.spacing[2],
    minHeight: 32,
  },
  toolbarTitle: {
    flex: 1,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm - 1,
    fontWeight: "600",
    textTransform: "uppercase",
  },
  summary: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 22,
    paddingRight: theme.spacing[2],
  },
  rowHovered: { backgroundColor: theme.colors.surface1 },
  rowText: { flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: theme.fontSize.sm },
  rowMuted: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  rowActions: { flexDirection: "row", alignItems: "center", gap: 2 },
  list: { flex: 1 },
}));

const styles = StyleSheet.create((theme) => ({
  fileLabel: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 },
  fileName: { color: theme.colors.foreground, fontSize: theme.fontSize.sm, flexShrink: 0 },
  fileNameMuted: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    flexShrink: 0,
    textDecorationLine: "line-through",
  },
  directory: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm - 1,
  },
  sectionRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 24,
    paddingRight: theme.spacing[2],
    gap: 4,
  },
  sectionToggle: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingLeft: 4,
  },
  sectionTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm - 1,
    fontWeight: "600",
    textTransform: "uppercase",
  },
  sectionActions: { flexDirection: "row", alignItems: "center", gap: 2 },
  badge: {
    minWidth: 18,
    height: 16,
    paddingHorizontal: 5,
    borderRadius: 8,
    backgroundColor: theme.colors.surface2,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: theme.colors.foreground, fontSize: theme.fontSize.sm - 2 },
  message: { padding: theme.spacing[4], alignItems: "center" },
  messageText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    textAlign: "center",
  },
}));
