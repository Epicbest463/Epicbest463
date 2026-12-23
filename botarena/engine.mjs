// Lets Node (tests, study) use the same engine.js the website runs.
import { readFileSync } from "node:fs";
export default new Function(readFileSync(new URL("./engine.js", import.meta.url), "utf8") + "\nreturn { COINS, BOTS, FEES, FAMILIES, STAKE, START, RECENT, account, align, signals, windows, pool, luck, extend, judge, stress, podium, TRIAL_DAYS };")();
