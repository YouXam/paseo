import { memo, useCallback, useMemo } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Check } from "lucide-react-native";
import { PressHighlight } from "@/components/ui/press-highlight";
import type { Theme } from "@/styles/theme";

const ThemedCheck = withUnistyles(Check);
const checkMapping = (theme: Theme) => ({ color: theme.colors.accentForeground });

export type ViewedToggleState = "viewed" | "changed" | "unviewed";

export const VIEWED_TOGGLE_SIZE = 14;
/** The room a header leaves at its trailing edge for the toggle. */
export const VIEWED_TOGGLE_INSET = VIEWED_TOGGLE_SIZE + 8;
const HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 6 };

/**
 * The Viewed checkbox of a changed file. A file changed since it was marked viewed shows an amber
 * box with a dot: it is not viewed any more, and its new changes are worth a look.
 */
export const ViewedToggle = memo(function ViewedToggle({
  path,
  state,
  onToggle,
  labelled = false,
  testID,
}: {
  path: string;
  state: ViewedToggleState;
  onToggle: (path: string) => void;
  /** Shows "Viewed" (or that the file changed since) beside the box, for a toolbar. */
  labelled?: boolean;
  testID?: string;
}) {
  const { t } = useTranslation();
  const checked = state === "viewed";
  const toggle = useCallback(() => onToggle(path), [onToggle, path]);
  const accessibilityState = useMemo(() => ({ checked }), [checked]);
  const label =
    state === "changed"
      ? t("workspace.git.diff.changedSinceViewed")
      : t("workspace.git.diff.viewed");
  return (
    <PressHighlight
      onPress={toggle}
      hitSlop={HIT_SLOP}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={accessibilityState}
      aria-checked={checked}
      style={labelled ? styles.labelledHit : styles.hit}
      highlightStyle={labelled ? styles.labelledPressed : undefined}
      testID={testID}
    >
      <View style={boxStyle(state)}>
        {checked ? <ThemedCheck size={11} strokeWidth={3} uniProps={checkMapping} /> : null}
        {state === "changed" ? <View style={styles.dot} /> : null}
      </View>
      {labelled ? (
        <Text style={state === "changed" ? styles.labelChanged : styles.label} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
    </PressHighlight>
  );
});

const styles = StyleSheet.create((theme) => ({
  hit: {
    width: VIEWED_TOGGLE_SIZE,
    height: VIEWED_TOGGLE_SIZE,
    flexShrink: 0,
    borderRadius: theme.borderRadius.sm,
  },
  labelledHit: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    paddingHorizontal: theme.spacing[2],
    height: 24,
    borderRadius: theme.borderRadius.md,
    flexShrink: 0,
  },
  labelledPressed: { backgroundColor: theme.colors.surface2 },
  label: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  labelChanged: { color: theme.colors.palette.amber[500], fontSize: theme.fontSize.sm },
  box: {
    width: VIEWED_TOGGLE_SIZE,
    height: VIEWED_TOGGLE_SIZE,
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1,
    borderColor: theme.colors.foregroundExtraMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  boxViewed: {
    width: VIEWED_TOGGLE_SIZE,
    height: VIEWED_TOGGLE_SIZE,
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1,
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  boxChanged: {
    width: VIEWED_TOGGLE_SIZE,
    height: VIEWED_TOGGLE_SIZE,
    borderRadius: theme.borderRadius.sm,
    borderWidth: 1,
    borderColor: theme.colors.palette.amber[500],
    alignItems: "center",
    justifyContent: "center",
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.palette.amber[500],
  },
}));

function boxStyle(state: ViewedToggleState) {
  if (state === "viewed") return styles.boxViewed;
  if (state === "changed") return styles.boxChanged;
  return styles.box;
}

/** The toggle's state for `path` from the viewed files. */
export function viewedToggleState(
  viewed: { viewed: ReadonlySet<string>; changed: ReadonlySet<string> },
  path: string,
): ViewedToggleState {
  if (viewed.viewed.has(path)) return "viewed";
  if (viewed.changed.has(path)) return "changed";
  return "unviewed";
}

/** The room the document's headers leave for the toggle: none without Viewed checkboxes. */
export function viewedHeaderInset(mode: { kind: string; viewed?: unknown }): number {
  return mode.kind === "working" && mode.viewed ? VIEWED_TOGGLE_INSET : 0;
}
