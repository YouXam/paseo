import { lazy, Suspense } from "react";
import { FilePanelLoading } from "@/file-panels/loading";
import type { IdeViewKind } from "./index";

export type { IdeViewKind } from "./index";

const views = {
  search: lazy(() =>
    import("@/ide/lazy-editors.web").then((module) => ({ default: module.SearchView })),
  ),
  problems: lazy(() =>
    import("@/ide/lazy-editors.web").then((module) => ({ default: module.ProblemsView })),
  ),
  source_control: lazy(() =>
    import("@/ide/lazy-editors.web").then((module) => ({ default: module.SourceControlView })),
  ),
  git_history: lazy(() =>
    import("@/ide/lazy-editors.web").then((module) => ({ default: module.HistoryView })),
  ),
};

const LOADING = <FilePanelLoading />;

/** An IDE view, loaded with the IDE editors' chunk (`ide/lazy-editors.web.ts`). */
export function IdeView({ kind }: { kind: IdeViewKind }) {
  const View = views[kind];
  return (
    <Suspense fallback={LOADING}>
      <View />
    </Suspense>
  );
}
