import type { ComponentType } from "react";
import type { TextFilePanelProps } from "./retained";

/** The IDE editor runs in a browser; elsewhere the panel's own editor shows. */
export function IdeTextFile({
  fallback: Fallback,
  ...props
}: TextFilePanelProps & { fallback: ComponentType<TextFilePanelProps> }) {
  return <Fallback {...props} />;
}
