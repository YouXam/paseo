import { lazy, Suspense, type ComponentType } from "react";
import { FilePanelLoading } from "../loading";
import type { TextFilePanelProps } from "./retained";

const LazyIdeTextFile = lazy(() =>
  import("@/ide/lazy-editors.web").then((module) => ({ default: module.IdeTextFile })),
);

/** The file editor, loaded with the IDE editors' chunk (`ide/lazy-editors.web.ts`). */
export function IdeTextFile(
  props: TextFilePanelProps & { fallback: ComponentType<TextFilePanelProps> },
) {
  return (
    <Suspense fallback={LOADING}>
      <LazyIdeTextFile {...props} />
    </Suspense>
  );
}

const LOADING = <FilePanelLoading />;
