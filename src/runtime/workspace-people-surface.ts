import type { Diagnostic } from "../memory/types.js";
import {
  readWorkspacePeopleState,
  type WorkspaceIdentityRecord,
  type WorkspacePendingPerson,
} from "./workspace-people.js";

export interface WorkspacePeopleSurfaceData {
  workspacePath: string;
  sourceDir: string;
  pendingPath: string;
  counts: {
    people: number;
    pending: number;
  };
  people: WorkspaceIdentityRecord[];
  pending: WorkspacePendingPerson[];
}

//////// Workspace people read model

export async function readWorkspacePeopleSurface(
  workspacePath: string,
): Promise<{ data: WorkspacePeopleSurfaceData; warnings: Diagnostic[] }> {
  const { data, warnings } = await readWorkspacePeopleState(workspacePath);
  return {
    data: {
      workspacePath: data.workspacePath,
      sourceDir: data.sourceDir,
      pendingPath: data.pendingPath,
      counts: {
        people: data.people.length,
        pending: data.pending.length,
      },
      people: data.people,
      pending: data.pending,
    },
    warnings,
  };
}
