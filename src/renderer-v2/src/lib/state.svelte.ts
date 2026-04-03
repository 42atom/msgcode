// Reactive state for main window read view (Svelte 5 $state)
// 单一真相源：section / workspace / thread 状态在此集中管理

import type {
  ThreadSurfaceSection,
  WorkspaceTreeEnvelope,
  ThreadEnvelope,
  SharedEnvelope,
  WorkspacePeopleEnvelope,
} from "./types.js";

// 三栏面板加载状态
export type LoadState = "idle" | "loading" | "loaded" | "error";

export interface MainWindowState {
  section: ThreadSurfaceSection;
  workspaceTree: WorkspaceTreeEnvelope;
  thread: ThreadEnvelope | null;
  shared: SharedEnvelope | null;
  people: WorkspacePeopleEnvelope | null;
  selectedWorkspace: string;
  selectedWorkspacePath: string;
  selectedThreadId: string;
  loadState: LoadState;
  loadingError: string | null;
  collapsedSections: Set<string>;
}

export const mainWindow = $state<MainWindowState>({
  section: "workspace",
  workspaceTree: {},
  thread: null,
  shared: null,
  people: null,
  selectedWorkspace: "",
  selectedWorkspacePath: "",
  selectedThreadId: "",
  loadState: "idle",
  loadingError: null,
  collapsedSections: new Set(),
});

//// Composer 等待态：writable thread 发送后等待 assistant 回复
export const pendingComposerThreads = $state(new Set<string>());
export const pendingComposerErrors = $state(new Map<string, string>());

export function toggleSection(key: string): void {
  const next = new Set(mainWindow.collapsedSections);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  mainWindow.collapsedSections = next;
}

export function observerSectionKey(scope: string): string {
  return `workspace:${scope}:${mainWindow.selectedWorkspacePath}::${mainWindow.selectedThreadId}`;
}

//// 辅助：构建 thread 唯一键（workspacePath + threadId）
export function buildThreadKey(workspacePath: string, threadId: string): string {
  return `${workspacePath}::${threadId}`;
}
