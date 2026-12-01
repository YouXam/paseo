import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { View } from "react-native";
import { getInlineReviewThreadState, InlineReviewThread, type InlineReviewActions } from "@/review";
import type { ReviewableDiffTarget } from "@/utils/diff-layout";
import { inlineAnchorForOldLine, type DiffSide, type ReviewTargets } from "./review-targets";

export { buildReviewTargets, type DiffSide, type ReviewTargets } from "./review-targets";
import type { Monaco } from "@/ide/monaco/types";

interface Zone {
  key: string;
  target: ReviewableDiffTarget;
  editor: Monaco.editor.ICodeEditor;
  /** The thread's node, in an overlay widget that follows the zone. */
  domNode: HTMLDivElement;
  overlay: Monaco.editor.IOverlayWidget;
  layout: Monaco.IDisposable;
  id: string;
  height: number;
  afterLine: number;
}

const ZONE_PADDING = 8;
const ZONE_STYLE_ID = "paseo-review-zones";

function injectZoneStyles(): void {
  if (document.getElementById(ZONE_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = ZONE_STYLE_ID;
  style.textContent = `
.paseo-review-zone { box-sizing: border-box; padding: 4px 16px 4px 0; cursor: default; }
`;
  document.head.appendChild(style);
}

/**
 * Review comments in the editor diff, like the Changes view: Add Comment in the context menu
 * starts one, threads sit under their line, and the comments share the Changes view's draft.
 */
export function useMonacoReview(input: {
  diffEditor: Monaco.editor.IStandaloneDiffEditor | null;
  /** Changes when the shown models do, so decorations and zones rebuild. */
  modelsKey: string | null;
  targets: ReviewTargets;
  actions: InlineReviewActions | null;
  split: boolean;
}): ReactNode {
  const { diffEditor, modelsKey, targets, actions, split } = input;
  const [zones, setZones] = useState<Zone[]>([]);
  const zonesRef = useRef(new Map<string, Zone>());
  const [diffRevision, setDiffRevision] = useState(0);

  useEffect(() => {
    if (!diffEditor) return;
    const listener = diffEditor.onDidUpdateDiff(() => setDiffRevision((value) => value + 1));
    return () => listener.dispose();
  }, [diffEditor]);

  // Threads: a view zone under each line with comments or an open editor.
  useEffect(() => {
    const current = zonesRef.current;
    if (diffEditor) injectZoneStyles();
    const wanted =
      diffEditor && modelsKey && actions
        ? wantedZones({ diffEditor, targets, actions, split })
        : new Map<string, WantedZone>();
    for (const [key, zone] of current) {
      const next = wanted.get(key);
      if (next && next.editor === zone.editor && next.afterLine === zone.afterLine) continue;
      removeZone(zone);
      current.delete(key);
    }
    for (const [key, next] of wanted) {
      const existing = current.get(key);
      // The estimate only sizes a new zone; after that the thread's measured height owns it.
      if (existing) existing.target = next.target;
      else current.set(key, addZone(key, next));
    }
    setZones([...current.values()]);
  }, [actions, diffEditor, diffRevision, modelsKey, split, targets]);

  const resizeZone = useCallback((key: string, height: number) => {
    const zone = zonesRef.current.get(key);
    if (zone && height > 0) resizeViewZone(zone, height + ZONE_PADDING);
  }, []);

  // Remove every zone when the editor or the models go away.
  useEffect(() => {
    const current = zonesRef.current;
    return () => {
      for (const zone of current.values()) removeZone(zone);
      current.clear();
    };
  }, [diffEditor, modelsKey]);

  if (!actions) return null;
  return zones.map((zone) =>
    createPortal(
      <ZoneThread key={zone.key} zone={zone} actions={actions} onHeight={resizeZone} />,
      zone.domNode,
      zone.key,
    ),
  );
}

const zoneSpecs = new Map<string, Monaco.editor.IViewZone>();

interface WantedZone {
  target: ReviewableDiffTarget;
  editor: Monaco.editor.ICodeEditor;
  afterLine: number;
  height: number;
}

/** Where each thread goes: old-side threads join the new side in the inline view. */
function wantedZones(input: {
  diffEditor: Monaco.editor.IStandaloneDiffEditor;
  targets: ReviewTargets;
  actions: InlineReviewActions;
  split: boolean;
}): Map<string, WantedZone> {
  const { diffEditor, targets, actions, split } = input;
  const modified = diffEditor.getModifiedEditor();
  const original = diffEditor.getOriginalEditor();
  const changes = diffEditor.getLineChanges() ?? [];
  const wanted = new Map<string, WantedZone>();
  for (const side of ["old", "new"] as const) {
    const onOriginal = side === "old" && split;
    for (const [line, target] of targets[side]) {
      const state = getInlineReviewThreadState({ reviewTarget: target, reviewActions: actions });
      if (!state) continue;
      wanted.set(target.key, {
        target,
        editor: onOriginal ? original : modified,
        afterLine: side === "new" || split ? line : inlineAnchorForOldLine(line, changes),
        height: state.height + ZONE_PADDING,
      });
    }
  }
  return wanted;
}

/**
 * A view zone reserves the thread's lines; the thread itself sits in an overlay widget kept on
 * the zone, like VS Code's zone widgets. View zones are painted under the text layer, which takes
 * their clicks, and Monaco handles events inside them as the editor's; overlay widgets get their
 * own clicks and keys.
 */
function addZone(key: string, next: WantedZone): Zone {
  const { editor } = next;
  const domNode = document.createElement("div");
  domNode.className = "paseo-review-zone";
  domNode.style.top = "-1000px";
  // The editor's context menu is for its text, not the thread's inputs.
  domNode.addEventListener("contextmenu", (event) => event.stopPropagation());
  // Overlay widgets sit outside the editor's scrollable element: scroll it from the thread too.
  domNode.addEventListener("wheel", (event) => forwardWheel(editor, event), { passive: false });
  const overlay: Monaco.editor.IOverlayWidget = {
    getId: () => `paseo.review.${key}`,
    getDomNode: () => domNode,
    getPosition: () => null,
  };
  editor.addOverlayWidget(overlay);
  const place = () => {
    const info = editor.getLayoutInfo();
    domNode.style.left = `${info.contentLeft}px`;
    domNode.style.width = `${Math.max(0, info.contentWidth - info.verticalScrollbarWidth)}px`;
  };
  place();
  let id = "";
  const spec: Monaco.editor.IViewZone = {
    afterLineNumber: next.afterLine,
    heightInPx: next.height,
    domNode: document.createElement("div"),
    suppressMouseDown: true,
    // Monaco hides a zone whose next line is hidden: a thread on the last line before a folded
    // region would never show.
    showInHiddenAreas: true,
    // Called on every render with the zone's top in the viewport, far above it when off screen.
    onDomNodeTop: (top) => {
      domNode.style.top = `${top}px`;
    },
  };
  editor.changeViewZones((accessor) => {
    id = accessor.addZone(spec);
  });
  zoneSpecs.set(id, spec);
  return {
    key,
    target: next.target,
    editor,
    domNode,
    overlay,
    layout: editor.onDidLayoutChange(place),
    id,
    height: next.height,
    afterLine: next.afterLine,
  };
}

function forwardWheel(editor: Monaco.editor.ICodeEditor, event: WheelEvent): void {
  const target = event.target;
  // A comment box that scrolls keeps its own wheel.
  if (target instanceof HTMLTextAreaElement && target.scrollHeight > target.clientHeight) return;
  (
    editor as Monaco.editor.ICodeEditor & {
      delegateScrollFromMouseWheelEvent(event: WheelEvent): void;
    }
  ).delegateScrollFromMouseWheelEvent(event);
}

function resizeViewZone(zone: Zone, height: number): void {
  if (zone.height === height) return;
  zone.height = height;
  zone.editor.changeViewZones((accessor) => {
    const spec = zoneSpecs.get(zone.id);
    if (!spec) return;
    spec.heightInPx = height;
    accessor.layoutZone(zone.id);
  });
}

function removeZone(zone: Zone): void {
  zone.editor.changeViewZones((accessor) => accessor.removeZone(zone.id));
  zone.editor.removeOverlayWidget(zone.overlay);
  zone.layout.dispose();
  zoneSpecs.delete(zone.id);
}

function ZoneThread({
  zone,
  actions,
  onHeight,
}: {
  zone: Zone;
  actions: InlineReviewActions;
  onHeight(key: string, height: number): void;
}) {
  const width = useEditorContentWidth(zone.editor);
  const ref = useRef<View | null>(null);
  // The zone reserves the thread's estimated height first, then follows what it renders.
  useEffect(() => {
    const node = ref.current as unknown as HTMLElement | null;
    if (!node) return;
    const observer = new ResizeObserver(() => onHeight(zone.key, node.offsetHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, [onHeight, zone.key]);
  const state = getInlineReviewThreadState({ reviewTarget: zone.target, reviewActions: actions });
  if (!state) return null;
  return (
    <View
      ref={ref}
      testID={`file-diff-review-thread-${zone.target.side}-${zone.target.lineNumber}`}
    >
      <InlineReviewThread
        reviewTarget={zone.target}
        reviewActions={actions}
        height={0}
        viewportWidth={Math.max(240, Math.min(width - 24, 760))}
      />
    </View>
  );
}

function useEditorContentWidth(editor: Monaco.editor.ICodeEditor): number {
  const read = useCallback(() => {
    const layout = editor.getLayoutInfo();
    return layout.contentWidth - layout.verticalScrollbarWidth;
  }, [editor]);
  const [width, setWidth] = useState(read);
  useEffect(() => {
    const listener = editor.onDidLayoutChange(() => setWidth(read()));
    return () => listener.dispose();
  }, [editor, read]);
  return width;
}

/** The review target of `line` on `side`, if the line is part of the diff. */
export function useReviewTargetAt(targets: ReviewTargets) {
  return useMemo(
    () => (side: DiffSide, line: number) => targets[side].get(line) ?? null,
    [targets],
  );
}
