/**
 * The running version, read once from package.json and sent in the X-App-Version header of /up.
 *
 * Rules: the release script bumps package.json; nothing else holds a version number.
 * Never: is computed from git at runtime (the server has no git).
 */
import { readFileSync } from 'node:fs';

export const APP_VERSION: string = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
