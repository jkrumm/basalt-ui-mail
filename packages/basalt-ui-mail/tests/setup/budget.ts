/**
 * The suite's time budget, one place. A test is sized for a host shared with other work (load 20+, a test several
 * times slower than alone), where a budget set for an idle host fails a test that passes alone. The timeout is a
 * hang guard a green test never reaches: raising it costs a red run time, nothing else.
 *
 * Loaded as a preload by the root and the package bunfig (bun reads only the cwd's), so every file of `bun test`
 * gets it whether it runs from the root or the package directory (bun 1.5 ignores a `timeout` key in bunfig). A
 * test that needs more says so on itself.
 */
import { setDefaultTimeout } from 'bun:test'

/** The time one test may take (bun's default is 5 s): tests that spawn processes passed 30 s at a load average of 43. */
setDefaultTimeout(120_000)
