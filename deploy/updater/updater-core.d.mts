// Types for updater-core.mjs, used by the server tests.
export interface Sys {
  now(): string; clock(): number; sleep(ms: number): Promise<void>;
  run(cmd: string, args: string[]): Promise<string>;
  up(port: number): Promise<{ ok: boolean; version: string | null }>;
  notify(text: string): Promise<void>;
}
export interface Cfg { updateDir: string; storeDir: string; appRoot: string; keysFile: string; gitUrl: string; nginxUpstream: string; backupScript: string; ports: { blue: number; green: number }; upTimeoutMs: number; upIntervalMs: number; updaterDir?: string; binDir?: string }
export interface UpdaterState {
  checkedAt: string | null;
  running: { version: string; slot: 'blue' | 'green'; since: string } | null;
  previous: { version: string; slot: 'blue' | 'green'; since: string } | null;
  available: { version: string; notes: string; source: 'github' | 'upload'; verifiedAt: string; migrations: string[] }[];
  rejected: { name: string; reason: string; at: string; keys?: string }[];
  current: { id: string; action: string; version: string | null; by: string | null; step: string; startedAt: string } | null;
  history: { id: string; action: string; version: string | null; domain?: string; by: string | null; result: 'installed' | 'rolled_back' | 'done' | 'failed'; message: string; at: string }[];
  github: { ok: boolean; at: string; error?: string } | null;
}
export declare const SLOTS: string[];
export declare const DOMAIN_RE: RegExp;
export declare function emptyState(): UpdaterState;
export declare function loadState(cfg: Cfg): UpdaterState;
export declare function saveState(cfg: Cfg, state: UpdaterState): void;
export declare function refreshRootTools(cfg: Cfg, slotDir: string): string | null;
export declare function runOnce(sys: Sys, cfg: Cfg): Promise<UpdaterState>;
