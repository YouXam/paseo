import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import { useFileText } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { isWeb } from "@/constants/platform";
import { useAppSettings } from "@/hooks/use-settings";
import { formatFileSize } from "@/utils/format-file-size";
import type { Theme } from "@/styles/theme";
import { FilePanelLoading } from "../loading";
import { FileEditorModel } from "./editor/model";
import { FileEditorView } from "./editor/view";
import { selectSourcePresentation } from "./readonly/presentation";
import { FileSourceView } from "./readonly/view";
import { IdeTextFile } from "./ide-text-file";
import {
  RetainedPreview,
  RetainedView,
  useTextFileView,
  type TextFilePanelProps,
} from "./retained";
import { TextFileToolbar } from "./toolbar";
import { useFileConflict } from "./use-file-conflict";

export type { TextFilePreviewProps } from "./retained";

// CodeMirror and native source rendering consume appearance as props. Subscribe at the
// rendering leaf so theme updates reconfigure it without replacing the editor/model.
const sourceAppearance = (theme: Theme) => ({
  theme: {
    colorScheme: theme.colorScheme,
    background: theme.colors.surface0,
    foreground: theme.colors.foreground,
    cursor: theme.colors.terminal.cursor,
    foregroundMuted: theme.colors.foregroundMuted,
    border: theme.colors.border,
    selection: theme.colors.terminal.selectionBackground,
    monoFont: theme.fontFamily.mono,
    codeFontSize: theme.fontSize.code,
    syntax: theme.colors.syntax,
  },
});
const ThemedFileEditorView = withUnistyles(FileEditorView, sourceAppearance);
const ThemedFileSourceView = withUnistyles(FileSourceView, sourceAppearance);

/** The daemon refuses to write larger files. */
const MAX_EDITABLE_BYTES = 1024 * 1024;

/**
 * What the Markdown, HTML and Source panels share: a toolbar over the file's Source view and, when
 * the panel passes one, its Preview. Both views show the one read of the file and, while editing, the one editor buffer, so switching
 * between them neither re-reads nor loses edits. Each view stays mounted once shown, so switching
 * back also returns to where it was scrolled. The exception is the HTML Preview on iOS: iOS
 * replaces the WebView of a hidden view, so the page loads again from the top. Edits files up to 1 MiB on web; shows larger files
 * and every file on native read-only, and refuses files above the display budget before reading.
 */
export function TextFilePanel(props: TextFilePanelProps) {
  const size = props.file.size;
  const presentation = selectSourcePresentation({ size, platform: isWeb ? "web" : "native" });
  if (presentation === "unsupported") return <TooLargeTextFile size={size} />;
  if (isWeb && size <= MAX_EDITABLE_BYTES) return <WebEditableTextFile {...props} />;
  return <ReadonlyTextFile {...props} presentation={presentation} />;
}

/**
 * On web, files open in the IDE editor (Monaco, with the project's language server). Vim
 * keybindings keep the CodeMirror editor: Paseo's Monaco has no vim mode.
 */
function WebEditableTextFile(props: TextFilePanelProps) {
  const { settings } = useAppSettings();
  if (settings.vimKeybindings) return <EditableTextFile {...props} />;
  return <IdeTextFile {...props} fallback={EditableTextFile} />;
}

function TooLargeTextFile({ size }: { size: number }) {
  const { t } = useTranslation();
  return (
    <View style={styles.centerState} testID="file-source-too-large">
      <Text style={styles.mutedText}>{t("panels.file.tooLargeToDisplay")}</Text>
      <Text style={styles.mutedText}>{formatFileSize(size)}</Text>
    </View>
  );
}

function ReadonlyTextFile({
  file,
  params,
  revision,
  workspaceId,
  host,
  preview: Preview,
  presentation,
}: TextFilePanelProps & { presentation: "highlighted" | "plain" }) {
  const text = useFileText(file);
  const { t } = useTranslation();
  const [view, setView] = useTextFileView(params, revision);
  const sourceLocation = useMemo(
    () => ({ path: params.path, lineStart: params.lineStart, lineEnd: params.lineEnd }),
    [params.lineEnd, params.lineStart, params.path],
  );
  if (text.status === "loading") return <FilePanelLoading />;
  if (text.status === "error") {
    return (
      <View style={styles.centerState}>
        <Text style={styles.errorText}>{text.error.message || t("panels.file.failedToLoad")}</Text>
      </View>
    );
  }
  const showPreview = Preview !== undefined && view === "preview";
  return (
    <View style={styles.container}>
      <TextFileToolbar
        size={file.size}
        lineCount={text.text.split("\n").length}
        view={Preview ? view : undefined}
        onViewChange={Preview ? setView : undefined}
      />
      {Preview ? (
        <RetainedPreview
          active={showPreview}
          preview={Preview}
          text={text.text}
          params={params}
          workspaceId={workspaceId}
          host={host}
        />
      ) : null}
      <RetainedView active={!showPreview}>
        <ThemedFileSourceView
          content={text.text}
          filename={params.path}
          location={sourceLocation}
          navigationRevision={revision}
          presentation={presentation}
        />
      </RetainedView>
    </View>
  );
}

function EditableTextFile({
  file,
  tab,
  params,
  revision,
  workspaceId,
  host,
  preview: Preview,
}: TextFilePanelProps) {
  const { settings } = useAppSettings();
  const { t } = useTranslation();
  const [model] = useState(() => new FileEditorModel({ file }));
  const [view, setView] = useTextFileView(params, revision);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [vimMode, setVimMode] = useState<string | null>(settings.vimKeybindings ? "NORMAL" : null);
  const snapshot = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);

  useEffect(() => {
    model.open();
    return () => model.dispose({ flush: true });
  }, [model]);
  useEffect(() => {
    tab.setModified(snapshot.modified);
  }, [snapshot.modified, tab]);

  const conflict = useFileConflict(model, snapshot);
  const handleRetry = useCallback(() => void model.reload(), [model]);
  const editorLocation = useMemo(
    () => ({ path: params.path, lineStart: params.lineStart, lineEnd: params.lineEnd }),
    [params.lineEnd, params.lineStart, params.path],
  );

  if (snapshot.status === "loading") return <FilePanelLoading />;
  if (snapshot.status === "failed") {
    return (
      <View style={styles.centerState}>
        <Text style={styles.errorText}>{snapshot.error ?? t("panels.file.failedToLoad")}</Text>
        <Button variant="outline" onPress={handleRetry}>
          {t("common.actions.retry")}
        </Button>
      </View>
    );
  }

  const showPreview = Preview !== undefined && view === "preview";
  return (
    <View style={styles.container}>
      <TextFileToolbar
        size={file.size}
        lineCount={snapshot.content.split("\n").length}
        view={Preview ? view : undefined}
        onViewChange={Preview ? setView : undefined}
        editorStatus={snapshot.status}
        cursor={showPreview ? undefined : cursor}
        vimMode={showPreview ? null : vimMode}
        conflict={conflict}
      />
      {Preview ? (
        <RetainedPreview
          active={showPreview}
          preview={Preview}
          text={snapshot.content}
          params={params}
          workspaceId={workspaceId}
          host={host}
        />
      ) : null}
      <RetainedView active={!showPreview}>
        <SourceEditor
          model={model}
          filename={params.path}
          location={editorLocation}
          navigationRevision={revision}
          vimEnabled={settings.vimKeybindings}
          onCursorChange={setCursor}
          onVimModeChange={setVimMode}
        />
      </RetainedView>
    </View>
  );
}

/** The editor over the panel's buffer. Each mount shows Loading until the editor shows the text. */
function SourceEditor(props: Omit<ComponentProps<typeof ThemedFileEditorView>, "onReady">) {
  const [ready, setReady] = useState(false);
  const handleReady = useCallback(() => setReady(true), []);
  return (
    <View style={styles.editor}>
      <ThemedFileEditorView {...props} onReady={handleReady} />
      {ready ? null : <FilePanelLoading />}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0 },
  editor: { flex: 1, minHeight: 0 },
  centerState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[3],
    padding: theme.spacing[4],
  },
  mutedText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
  errorText: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
}));
