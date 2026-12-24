/**
 * The suite's time budgets, one place. Every test is sized for the host it runs on, and the suite also runs on a
 * host shared with other work (load 20+, a test several times slower than alone), where a budget set for an idle host
 * fails a test that passes alone. A budget here is a ceiling a green test never reaches (a poll returns at once when its
 * condition holds), not a wait: raising it costs a red run time, nothing else. The test timeout is a hang guard, far
 * past what load does to a test, and no test outside `tests/browser/` sets its own.
 *
 * Loaded as a preload by the root and the package bunfig (bun reads only the cwd's), so every file of `bun test`
 * gets the test timeout whether it runs from the root, a package directory, in a parallel worker or alone (bun 1.5 ignores a
 * `timeout` key in bunfig). A test that needs more says so on itself.
 */
import { setDefaultTimeout } from 'bun:test'

/** The time one test may take (bun's default is 5 s): tests that spawn processes passed 30 s at a load average of 43. */
export const TEST_MS = 120_000

/** The time a Testing Library `waitFor` or `findBy` polls before it gives up (its default is 1 s). */
export const WAIT_MS = 10_000

/** The time a poll for an outside event (a file watcher's, a stream's frame) polls before it gives up. */
export const EVENT_MS = 10_000

setDefaultTimeout(TEST_MS)
