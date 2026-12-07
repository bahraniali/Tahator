/**
 * Structured one-line JSON logging to stdout (systemd journal collects it).
 *
 * Rules: one event per line with a level, an event name and small fields.
 * Never: logs passwords, tokens, keys, sealed values or full URLs with personal data.
 */
export type Level = 'info' | 'warn' | 'error';

let quiet = process.env.TAHATOR_QUIET === '1';

/** Silences logs (tests). */
export function setQuietLogs(v: boolean): void {
  quiet = v;
}

/** Writes one log line. */
export function log(level: Level, event: string, fields: Record<string, unknown> = {}): void {
  if (quiet) return;
  process.stdout.write(JSON.stringify({ t: new Date().toISOString(), level, event, ...fields }) + '\n');
}
