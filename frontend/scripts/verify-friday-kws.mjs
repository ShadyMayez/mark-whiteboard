import fs from "node:fs/promises";
import { createKeywordSpotter } from "@sherpaw/kws/node";

const data = await fs.readFile("public/wakeword/sherpa/preload.data");
const metadata = JSON.parse(await fs.readFile("public/wakeword/sherpa/preload.js.metadata", "utf8"));
const keyword = JSON.parse(await fs.readFile("public/wakeword/friday.json", "utf8"));
const started = performance.now();
const spotter = await createKeywordSpotter({
  model: { data, metadata },
  keywords: [{
    label: keyword.label,
    score: 1,
    threshold: 0.25,
    matches: [{ tokens: keyword.tokens }],
  }],
});
const silenceDetections = await spotter.processAudio(new Float32Array(16_000), 16_000);
await spotter.reset();

console.log(JSON.stringify({
  ready: true,
  label: keyword.label,
  tokens: keyword.tokens,
  silenceDetections: silenceDetections.length,
  initializeMs: Math.round(performance.now() - started),
}));
spotter.dispose();
