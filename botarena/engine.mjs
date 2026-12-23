// Lets Node (tests, study) use the same engine.js the website runs.
import { readFileSync } from "node:fs";
export default new Function(readFileSync(new URL("./engine.js", import.meta.url), "utf8") + readFileSync(new URL("./hundred.js", import.meta.url), "utf8") + readFileSync(new URL("./lessons.js", import.meta.url), "utf8") + "\nreturn { LESSONS, EXTRA, HUNDRED, TESTS, signals100, hundred, exam, COINS, BOTS, FEES, FAMILIES, STAKE, START, RECENT, account, align, signals, windows, pool, luck, extend, judge, stress, podium, TRIAL_DAYS };")();
