import type { WorkspaceFileDiffTabTarget } from "@/workspace-tabs/model";

export interface FileDiffViewProps {
  serverId: string;
  workspaceId: string;
  /** The workspace directory; Changes paths are relative to it. */
  cwd: string;
  target: WorkspaceFileDiffTabTarget;
  /** Opens a workspace file in the editor, at a 1-based line. */
  onOpenFile(path: string, line?: number): void;
  /** Opens Paseo's Changes view at this file. */
  onOpenChanges(): void;
  /** Shows another changed file's diff in this tab. */
  onOpenFileDiff(path: string): void;
}
