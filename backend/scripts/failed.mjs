// Writes a FAILED report when the collector could not even start: node failed.mjs <report> <what happened>
import { job } from "../../botarena/job.mjs";
import { pathToFileURL } from "node:url";
const [, , file, what] = process.argv, url = pathToFileURL(file);
await job(url.pathname.split("/").at(-1).replace(".json", ""), { title: "Market history", chains: ["Solana", "Ethereum", "BNB Chain", "Base"], sources: ["GeckoTerminal", "DexScreener"], every: 1 }, r => r.fail("job", what), new URL(".", url));
