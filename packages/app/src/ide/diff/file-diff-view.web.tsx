import { lazy, Suspense } from "react";
import { FilePanelLoading } from "@/file-panels/loading";
import type { FileDiffViewProps } from "./types";

const LazyFileDiffView = lazy(() =>
  import("@/ide/lazy-editors.web").then((module) => ({ default: module.FileDiffView })),
);

/** The editor diff, loaded with the IDE editors' chunk (`ide/lazy-editors.web.ts`). */
export function FileDiffView(props: FileDiffViewProps) {
  return (
    <Suspense fallback={LOADING}>
      <LazyFileDiffView {...props} />
    </Suspense>
  );
}

const LOADING = <FilePanelLoading />;
