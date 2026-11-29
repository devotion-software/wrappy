/**
 * Create and migrate the test database before the browser tests' dev server starts. Playwright
 * starts its webServer before globalSetup, so on a fresh machine (or CI) the server's health
 * check would otherwise wait forever for a database that doesn't exist yet.
 */
import setup from './db.global';

await setup();
