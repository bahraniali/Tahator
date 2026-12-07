/**
 * First run on a new server: the owner opens /setup on the phone, types the one-time code the installer sent to Bale, the company name
 * and the admin's name and password; this creates the company and the admin and signs the owner in.
 *
 * Rules: works only while no company exists and a code file `<dataDir>/setup-code` is present (written by deploy/bin/tahator-setup-code);
 * the code is compared in constant time; after 10 wrong codes the code is destroyed and a new one must be made on the server;
 * a used code is deleted; the result is audited.
 * Never: accepts a code once the company exists; shows or logs the code; creates a second company.
 */
import { timingSafeEqual, createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bootstrapCompany, isBootstrapped, login, type LoginResult } from '../auth/auth.ts';
import { ensureDefaultTemplates } from '../board/templates.ts';
import { ensureContractTemplates } from '../contracts/contracts.ts';
import { DomainError, ensure } from '../../lib/errors.ts';
import { log } from '../../lib/log.ts';
import type { Deps } from '../context.ts';

export const MAX_SETUP_TRIES = 10;
const codeFile = (deps: Deps) => join(deps.dataDir, 'setup-code');
const triesFile = (deps: Deps) => join(deps.dataDir, 'setup-code.tries');

export interface FirstRunStatus { needed: boolean; codeReady: boolean }

/** Whether the first-run page should show its form (no company yet) and whether a code is waiting on the server. */
export async function firstRunStatus(deps: Deps): Promise<FirstRunStatus> {
  const needed = !(await isBootstrapped(deps));
  return { needed, codeReady: needed && existsSync(codeFile(deps)) };
}

function sameCode(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export interface FirstRunInput { code: string; companyName: string; username: string; displayName: string; password: string }

/** Checks the one-time code, creates the company with its admin and the default templates, and opens the admin's session. */
export async function completeFirstRun(deps: Deps, input: FirstRunInput): Promise<LoginResult> {
  ensure(!(await isBootstrapped(deps)), 'این سامانه قبلاً راه‌اندازی شده است؛ از صفحهٔ ورود وارد شوید.', 'form');
  const f = codeFile(deps);
  ensure(existsSync(f), 'کد راه‌اندازی روی سرور نیست. پیام آخر بله را ببینید یا کد تازه بسازید.', 'code');
  const expected = readFileSync(f, 'utf8').trim();
  const given = String(input.code ?? '').replace(/[\s-]/g, '').replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  if (!expected || !sameCode(given, expected)) {
    const tries = (Number(existsSync(triesFile(deps)) ? readFileSync(triesFile(deps), 'utf8') : 0) || 0) + 1;
    log('info', 'setup_code_wrong', { tries });
    if (tries >= MAX_SETUP_TRIES) {
      rmSync(f, { force: true });
      rmSync(triesFile(deps), { force: true });
      throw new DomainError('کد ده بار اشتباه وارد شد و از کار افتاد. یک کد تازه از سرور بخواهید.', 'code');
    }
    writeFileSync(triesFile(deps), String(tries), { mode: 0o600 });
    throw new DomainError('کد درست نیست. همان عددی را که بله فرستاده بنویسید.', 'code');
  }
  ensure(String(input.displayName ?? '').trim(), 'نام خودتان را بنویسید.', 'displayName');
  const username = String(input.username ?? '').trim().toLowerCase();
  await bootstrapCompany(deps, String(input.companyName ?? ''), { username, displayName: input.displayName.trim(), password: String(input.password ?? '') });
  rmSync(f, { force: true });
  rmSync(triesFile(deps), { force: true });
  await ensureDefaultTemplates(deps);
  await ensureContractTemplates(deps);
  log('info', 'first_run_done');
  return await login(deps, username, String(input.password));
}
