import { useCallback, useEffect, useMemo, useRef } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { z } from "zod";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ParsedDiffFile } from "@getpaseo/protocol/messages";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";
import {
  deriveViewedState,
  diffFingerprint,
  pruneViewedMarks,
  type ViewedMarks,
  type ViewedState,
} from "./viewed-files";

const ViewedMarksStateSchema = z.object({
  marksByScope: z.record(z.string(), z.record(z.string(), z.string())),
});

interface ViewedMarksStore {
  /** Review draft key (workspace, comparison, whitespace) → the scope's marks. */
  marksByScope: Record<string, ViewedMarks>;
  setMarks(scope: string, marks: ViewedMarks): void;
}

const useViewedMarksStore = create<ViewedMarksStore>()(
  persist(
    (set) => ({
      marksByScope: {},
      setMarks: (scope, marks) =>
        set((state) => {
          const next = { ...state.marksByScope };
          if (Object.keys(marks).length === 0) delete next[scope];
          else next[scope] = marks;
          return { marksByScope: next };
        }),
    }),
    {
      name: "@paseo:viewed-files",
      version: 1,
      storage: createValidatedPersistStorage(AsyncStorage, ViewedMarksStateSchema),
      partialize: (state) => ({ marksByScope: state.marksByScope }),
    },
  ),
);

export interface ViewedFiles extends ViewedState {
  /** The fingerprint `path` was marked viewed with, while it is marked. */
  markOf(path: string): string | undefined;
  /** Files in the diff; the progress is `viewed.size` of it. */
  total: number;
  /** Whether the diff has loaded, so marks can be read and set. */
  ready: boolean;
  setViewed(path: string, viewed: boolean): void;
}

const EMPTY_STATE: ViewedState = { viewed: new Set(), changed: new Set() };

/** The key a file's viewed snapshot is kept under. */
export function viewedSnapshotKey(scope: string, path: string, fingerprint: string): string {
  return `${scope}\0${path}\0${fingerprint}`;
}

/**
 * The files of the working diff marked viewed, in the scope of the review draft: the same
 * workspace, comparison and whitespace setting. Marks of files that left the diff are dropped.
 */
export function useViewedFiles(input: {
  scope: string;
  files: readonly ParsedDiffFile[];
  /** The diff is loaded and complete; marks are not pruned against a partial list. */
  ready: boolean;
  /** A file was just marked viewed with this fingerprint. */
  onMarked?(path: string, fingerprint: string): void;
}): ViewedFiles {
  const { scope, files, ready } = input;
  const onMarked = useRef(input.onMarked);
  onMarked.current = input.onMarked;
  const marks = useViewedMarksStore((state) => state.marksByScope[scope]);
  const setMarks = useViewedMarksStore((state) => state.setMarks);
  const fingerprints = useMemo(
    () => new Map(files.map((file) => [file.path, diffFingerprint(file)])),
    [files],
  );
  const state = useMemo(
    () => (ready ? deriveViewedState(files, marks, fingerprints) : EMPTY_STATE),
    [files, fingerprints, marks, ready],
  );

  useEffect(() => {
    if (!ready) return;
    const pruned = pruneViewedMarks(marks, files);
    if (pruned) setMarks(scope, pruned);
  }, [files, marks, ready, scope, setMarks]);

  const setViewed = useCallback(
    (path: string, viewed: boolean) => {
      const fingerprint = fingerprints.get(path);
      if (!ready || !fingerprint) return;
      const current = useViewedMarksStore.getState().marksByScope[scope] ?? {};
      const next = { ...current };
      if (viewed) next[path] = fingerprint;
      else delete next[path];
      setMarks(scope, next);
      if (viewed) onMarked.current?.(path, fingerprint);
    },
    [fingerprints, ready, scope, setMarks],
  );

  const markOf = useCallback((path: string) => marks?.[path], [marks]);
  return useMemo(
    () => ({ ...state, total: files.length, ready, setViewed, markOf }),
    [files.length, markOf, ready, setViewed, state],
  );
}
