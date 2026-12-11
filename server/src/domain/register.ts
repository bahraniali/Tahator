/**
 * Loads every domain module that registers gates, stage hooks, skip rules, inbox providers, schedulers or acceptance hooks.
 *
 * Rules: the server, the worker, the CLI and the tests import this one file, so the same rules apply everywhere.
 * Never: holds rules itself.
 */
import './qualification/qualification.ts';
import './deals/deals.ts';
import './deals/approval.ts';
import './deals/mandates.ts';
import './contracts/contracts.ts';
import './work/needs.ts';
import './work/agreements.ts';
import './execution/obligations.ts';
import './disputes/disputes.ts';
import './liquidity/capital.ts';
import './liquidity/liquidity.ts';
