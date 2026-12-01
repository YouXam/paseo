import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { withUnistyles } from "react-native-unistyles";
import { ListTree } from "lucide-react-native";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { extraMutedIconColorMapping } from "@/components/ui/icon-color";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { useToast } from "@/contexts/toast-context";
import type { Monaco, MonacoApi } from "@/ide/monaco/types";
import type { IdePlugin } from "@/ide/plugin";
import { useLineBlame, useLineBlameEnabled } from "./blame.web";
import { useCodeTools } from "./code-tools.web";
import { useOutlineVisible } from "./outline-panel.web";

const ThemedListTree = withUnistyles(ListTree);

const PYTHON = "python";

export interface EditorExtras {
  /** Runs one of Monaco's editor actions, such as Format Document. */
  run(actionId: string): void;
  /** Formatting and Organize Imports have a tool for this language. */
  canFormat: boolean;
  openHistory: (() => void) | null;
}

/**
 * What both IDE editors add to Monaco on a project file: the formatter, ruff's quick fixes,
 * Organize Imports, current-line blame, and the actions their menus offer.
 */
export function useEditorExtras(input: {
  monaco: MonacoApi | null;
  editor: Monaco.editor.IStandaloneCodeEditor | null;
  model: Monaco.editor.ITextModel | null;
  plugin: IdePlugin | null;
  cwd: string | null;
  /** Absolute; blame and history resolve it in its repository. */
  filePath: string;
  language: string;
  /** The model is the project's file on disk, not a git revision. */
  enabled: boolean;
  onOpenCommit(sha: string): void;
  onOpenHistory: ((path: string) => void) | null;
}): EditorExtras {
  const { monaco, editor, model, plugin, cwd, filePath, language, enabled } = input;
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const notify = useCallback((message: string) => toast.show(message), [toast]);
  const active = enabled && cwd !== null;
  useCodeTools({
    monaco,
    editor,
    model,
    plugin,
    cwd: cwd ?? "",
    language,
    enabled: active,
    labels: { organizeImports: t("panels.fileDiff.organizeImports") },
    notify,
  });
  useLineBlame({
    monaco,
    editor,
    model,
    plugin,
    cwd: cwd ?? "",
    path: filePath,
    enabled: active,
    language: i18n.language,
    labels: {
      you: t("panels.fileDiff.blameYou"),
      uncommitted: t("panels.fileDiff.blameUncommitted"),
      openCommit: t("panels.fileDiff.openCommit"),
    },
    onOpenCommit: input.onOpenCommit,
  });
  const run = useCallback(
    (actionId: string) => {
      editor?.focus();
      void editor?.getAction(actionId)?.run();
    },
    [editor],
  );
  const { onOpenHistory } = input;
  const openHistory = useCallback(() => onOpenHistory?.(filePath), [filePath, onOpenHistory]);
  return {
    run,
    canFormat: active && Boolean(plugin) && language === PYTHON,
    openHistory: plugin && onOpenHistory && cwd ? openHistory : null,
  };
}

/** The editor items of an editor's ··· menu. */
export function EditorExtrasMenuItems({
  extras,
  testIDPrefix,
}: {
  extras: EditorExtras;
  testIDPrefix: string;
}) {
  const { t } = useTranslation();
  const blame = useLineBlameEnabled();
  const outline = useOutlineVisible();
  const { run } = extras;
  const format = useCallback(() => run("editor.action.formatDocument"), [run]);
  const organize = useCallback(() => run("paseo.organizeImports"), [run]);
  const symbols = useCallback(() => run("editor.action.quickOutline"), [run]);
  return (
    <>
      <DropdownMenuSeparator />
      {extras.canFormat ? (
        <DropdownMenuItem onSelect={format} testID={`${testIDPrefix}-format`}>
          {t("panels.fileDiff.formatDocument")}
        </DropdownMenuItem>
      ) : null}
      {extras.canFormat ? (
        <DropdownMenuItem onSelect={organize} testID={`${testIDPrefix}-organize-imports`}>
          {t("panels.fileDiff.organizeImports")}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onSelect={symbols} testID={`${testIDPrefix}-go-to-symbol`}>
        {t("panels.fileDiff.goToSymbol")}
      </DropdownMenuItem>
      <DropdownMenuItem
        showSelectedCheck
        selected={outline.visible}
        onSelect={outline.toggle}
        testID={`${testIDPrefix}-outline-toggle`}
      >
        {t("panels.fileDiff.outline")}
      </DropdownMenuItem>
      <DropdownMenuItem
        showSelectedCheck
        selected={blame.enabled}
        onSelect={blame.toggle}
        testID={`${testIDPrefix}-blame-toggle`}
      >
        {t("panels.fileDiff.lineBlame")}
      </DropdownMenuItem>
      {extras.openHistory ? (
        <DropdownMenuItem onSelect={extras.openHistory} testID={`${testIDPrefix}-file-history`}>
          {t("panels.fileDiff.fileHistory")}
        </DropdownMenuItem>
      ) : null}
    </>
  );
}

/** Shows or hides the Outline beside the editors. */
export function OutlineToggleButton({ iconSize, testID }: { iconSize: number; testID: string }) {
  const { t } = useTranslation();
  const outline = useOutlineVisible();
  return (
    <ToolbarButton
      label={t("panels.fileDiff.outline")}
      selected={outline.visible}
      testID={testID}
      onPress={outline.toggle}
    >
      <ThemedListTree size={iconSize} uniProps={extraMutedIconColorMapping} />
    </ToolbarButton>
  );
}
