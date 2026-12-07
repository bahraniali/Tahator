/**
 * The Inertia protocol on the server: the first visit gets the HTML shell with the page object, later visits get the page object as JSON.
 *
 * Rules: the page object goes into <script data-page="app" type="application/json"> (not executed, so the CSP stays script-src 'self');
 * «<», «>», «&» and line separators are escaped inside it; the asset version is the hash of the built index.html,
 * and a visit from an older build gets 409 with X-Inertia-Location so the browser loads the new build; the first visit also carries
 * the company colour stylesheet (/theme.css), the company logo as the tab icon, and the person's day/night choice from their cookie,
 * so the page never flashes.
 * Never: puts a secret or a sealed value in page props; renders HTML from props on the server.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Request, Response } from 'express';
import { APP_VERSION } from '../version.ts';
import { DEFAULT_MODE, THEME_COOKIE } from '../../../shared/theme.ts';

export interface PageObject { component: string; props: Record<string, unknown>; url: string; version: string }

/** Used when no client build exists (tests, the first dev start): enough for the protocol, no app code. */
const FALLBACK_SHELL = '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>تهاتر ساختمانی</title></head><body><div id="app"></div></body></html>';

export class InertiaShell {
  private html: string | null = null;
  private ver = '';

  constructor(private readonly staticDir: string | undefined, private readonly cache: boolean) {}

  private load(): void {
    if (this.html !== null && this.cache) return;
    const file = this.staticDir ? join(this.staticDir, 'index.html') : '';
    this.html = file && existsSync(file) ? readFileSync(file, 'utf8') : FALLBACK_SHELL;
    this.ver = `${APP_VERSION}-${createHash('sha256').update(this.html).digest('hex').slice(0, 12)}`;
  }

  version(): string {
    this.load();
    return this.ver;
  }

  /** Sends a page: JSON for an Inertia visit, the HTML shell for a first visit. */
  send(req: Request, res: Response, component: string, props: Record<string, unknown>, status = 200): void {
    this.load();
    const page: PageObject = { component, props: { errors: {}, ...props }, url: req.originalUrl, version: this.ver };
    res.setHeader('Vary', 'X-Inertia');
    res.setHeader('Cache-Control', 'no-store');
    if (req.get('X-Inertia')) {
      if (req.method === 'GET' && req.get('X-Inertia-Version') && req.get('X-Inertia-Version') !== this.ver) {
        res.status(409).setHeader('X-Inertia-Location', req.originalUrl);
        res.end();
        return;
      }
      res.setHeader('X-Inertia', 'true');
      // An Inertia visit that gets an error status opens a dialog; the not-found page is a normal page instead.
      res.status(200).json(page);
      return;
    }
    const json = JSON.stringify(page).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    const brand = props.brand as { logo?: string | null } | null | undefined;
    // Only our own route with a hex content hash reaches the HTML.
    const logo = brand?.logo && /^\/api\/brand\/logo\?v=[a-f0-9]+$/.test(brand.logo) ? brand.logo : null;
    // no choice yet → DEFAULT_MODE (like the phone, decision 0019); «مثل گوشی» (system) leaves the attribute off so the phone decides
    const chosen = new RegExp(`(?:^|;\\s*)${THEME_COOKIE}=(light|dark|system)(?:;|$)`).exec(String(req.headers.cookie ?? ''))?.[1] ?? DEFAULT_MODE;
    const mode = chosen === 'system' ? null : chosen;
    const body = this.html!
      .replace('<html lang="fa" dir="rtl"', `<html lang="fa" dir="rtl"${mode ? ` data-theme="${mode}"` : ''}`)
      .replace('</head>', '<link rel="stylesheet" href="/theme.css"></head>')
      .replace('<link rel="icon" href="/favicon.svg" type="image/svg+xml">', logo ? `<link rel="icon" href="${logo}">` : '<link rel="icon" href="/favicon.svg" type="image/svg+xml">')
      .replace('<div id="app"></div>', `<script data-page="app" type="application/json">${json}</script><div id="app"></div>`);
    res.status(status).type('html').send(body);
  }

  /** Sends the browser elsewhere: a plain redirect, or 409 + X-Inertia-Location for an Inertia visit (a full load). */
  location(req: Request, res: Response, to: string): void {
    if (req.get('X-Inertia')) {
      res.status(409).setHeader('X-Inertia-Location', to);
      res.end();
      return;
    }
    res.redirect(303, to);
  }
}
