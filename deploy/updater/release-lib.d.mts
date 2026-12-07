// Types for release-lib.mjs, used by the server tests.
export declare const VERSION_RE: RegExp;
export declare function RELEASE_FILES(version: string): string[];
export declare function publicKeys(pemText: string): string[];
export declare function compareVersions(a: string, b: string): number;
export type VerifyResult = { ok: true; version: string; requires: { version: string; commit: string; migrations?: string[] }; notes: string } | { ok: false; reason: string };
export declare function verifyRelease(dir: string, pemText: string, expectVersion?: string): VerifyResult;
