import fs from "node:fs/promises";
import { createKeywordSpotter } from "@sherpaw/kws/node";

const data = await fs.readFile("public/wakeword/sherpa/preload.data");
const metadata = JSON.parse(await fs.readFile("public/wakeword/sherpa/preload.js.metadata", "utf8"));
const config = JSON.parse(await fs.readFile("public/wakeword/mark.json", "utf8"));
const started = performance.now();
const spotter = await createKeywordSpotter({
  model: { data, metadata },
  keywords: [{
    label: config.label,
    score: 1.5,
    threshold: 0.25,
    matches: config.wakeKeywords[0].matches,
  }],
  maxActivePaths: 6,
});
const silenceDetections = await spotter.processAudio(new Float32Array(16_000), 16_000);
await spotter.reset();

console.log(JSON.stringify({
  ready: true,
  label: config.label,
  matches: config.wakeKeywords[0].matches.length,
  silenceDetections: silenceDetections.length,
  initializeMs: Math.round(performance.now() - started),
}));
spotter.dispose();
