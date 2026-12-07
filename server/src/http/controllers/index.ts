/**
 * Loads every controller so its routes register; also loads the domain registrations.
 *
 * Rules: one import per controller file.
 * Never: holds route handlers itself.
 */
import '../../domain/register.ts';
import './core.ts';
import './deals.ts';
import './execution.ts';
import './portal.ts';
import './pages.ts';
import './system.ts';
