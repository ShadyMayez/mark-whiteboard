const fs = require('fs');
const path = require('path');
const { createKeywordSpotter } = require('../frontend/node_modules/@sherpaw/kws/dist/node.js');

const dataBuffer = fs.readFileSync(path.resolve(__dirname, '../frontend/public/wakeword/sherpa/preload.data'));
const metadata = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../frontend/public/wakeword/sherpa/preload.js.metadata'), 'utf8'));
const markConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../frontend/public/wakeword/mark.json'), 'utf8'));

// Helper to read 16kHz mono 16-bit PCM WAV into Float32Array with natural lead-in / lead-out streaming context
function readWavSamplesWithPadding(filePath, leadInMs = 200, leadOutMs = 400) {
  const buf = fs.readFileSync(filePath);
  let pos = 12;
  while (pos < buf.length - 8) {
    const chunkId = buf.toString('ascii', pos, pos + 4);
    const chunkSize = buf.readUInt32LE(pos + 4);
    if (chunkId === 'data') {
      const dataStart = pos + 8;
      const numSamples = Math.floor(chunkSize / 2);
      const leadInSamples = Math.floor((leadInMs * 16000) / 1000);
      const leadOutSamples = Math.floor((leadOutMs * 16000) / 1000);
      const totalSamples = leadInSamples + numSamples + leadOutSamples;
      const floatSamples = new Float32Array(totalSamples);
      for (let i = 0; i < numSamples; i++) {
        floatSamples[leadInSamples + i] = buf.readInt16LE(dataStart + i * 2) / 32768.0;
      }
      return { samples: floatSamples, utteranceStartMs: leadInMs, utteranceDurationMs: (numSamples / 16000) * 1000 };
    }
    pos += 8 + chunkSize;
  }
  throw new Error(`Data chunk not found in ${filePath}`);
}

function readWavSamplesRaw(filePath) {
  const buf = fs.readFileSync(filePath);
  let pos = 12;
  while (pos < buf.length - 8) {
    const chunkId = buf.toString('ascii', pos, pos + 4);
    const chunkSize = buf.readUInt32LE(pos + 4);
    if (chunkId === 'data') {
      const dataStart = pos + 8;
      const numSamples = Math.floor(chunkSize / 2);
      const floatSamples = new Float32Array(numSamples);
      for (let i = 0; i < numSamples; i++) {
        floatSamples[i] = buf.readInt16LE(dataStart + i * 2) / 32768.0;
      }
      return floatSamples;
    }
    pos += 8 + chunkSize;
  }
  throw new Error(`Data chunk not found in ${filePath}`);
}

async function runDetection(spotter, samples, chunkSize = 1600) {
  await spotter.reset();
  const detections = [];
  let firstDetectionSample = null;

  for (let offset = 0; offset < samples.length; offset += chunkSize) {
    const chunk = samples.subarray(offset, Math.min(offset + chunkSize, samples.length));
    const hits = await spotter.processAudio(chunk, 16000);
    if (hits && hits.length > 0) {
      if (firstDetectionSample === null) {
        firstDetectionSample = offset + chunk.length;
      }
      detections.push(...hits);
    }
  }
  return { detections, detectionTimeMs: firstDetectionSample !== null ? (firstDetectionSample / 16000) * 1000 : null };
}

async function main() {
  console.log('=== KWS TUNING AND VERIFICATION HARNESS FOR MARK ===\n');

  // Load test samples
  const markSamples = [];
  for (let i = 0; i < 20; i++) {
    const p = `/tmp/mark_tests/mark_${i}.wav`;
    if (fs.existsSync(p)) {
      const data = readWavSamplesWithPadding(p, 200, 400);
      markSamples.push({ id: i, ...data });
    }
  }
  console.log(`Loaded ${markSamples.length} test utterances for 'Mark'.`);

  // Load speech files for false positive testing
  const speechDir = path.resolve(__dirname, '../backend/eval/audio');
  const fpFiles = fs.readdirSync(speechDir).filter(f => f.endsWith('.wav')).slice(0, 10);
  const falsePositiveSamples = fpFiles.map(f => ({
    name: f,
    samples: readWavSamplesRaw(path.join(speechDir, f))
  }));
  console.log(`Loaded ${falsePositiveSamples.length} Arabic/English speech files for false positive testing.\n`);

  // 1. TUNING MATRIX TEST
  console.log('--- 1. TUNING MATRIX EVALUATION ---');
  const scores = [1.5, 2.0, 2.5, 3.0];
  const thresholds = [0.20, 0.15, 0.12, 0.10];

  for (const score of scores) {
    for (const threshold of thresholds) {
      const spotter = await createKeywordSpotter({
        model: { data: dataBuffer.buffer.slice(dataBuffer.byteOffset, dataBuffer.byteOffset + dataBuffer.byteLength), metadata },
        keywords: [
          {
            label: 'Mark',
            score,
            threshold,
            matches: markConfig.wakeKeywords[0].matches
          }
        ],
        maxActivePaths: 6
      });

      let detectedCount = 0;
      for (const item of markSamples) {
        const { detections } = await runDetection(spotter, item.samples);
        if (detections.some(d => d.label === 'Mark')) {
          detectedCount++;
        }
      }

      let fpCount = 0;
      for (const item of falsePositiveSamples) {
        const { detections } = await runDetection(spotter, item.samples);
        if (detections.some(d => d.label === 'Mark')) {
          fpCount++;
        }
      }

      await spotter.dispose();
      console.log(`score: ${score.toFixed(1)}, threshold: ${threshold.toFixed(2)} -> Detections: ${detectedCount}/${markSamples.length}, False Positives: ${fpCount}`);
    }
  }

  // 2. MAX ACTIVE PATHS COMPARISON
  console.log('\n--- 2. MAX ACTIVE PATHS COMPARISON (score=3.0, threshold=0.10) ---');
  for (const paths of [4, 6, 8]) {
    const spotter = await createKeywordSpotter({
      model: { data: dataBuffer.buffer.slice(dataBuffer.byteOffset, dataBuffer.byteOffset + dataBuffer.byteLength), metadata },
      keywords: [
        {
          label: 'Mark',
          score: 3.0,
          threshold: 0.10,
          matches: markConfig.wakeKeywords[0].matches
        }
      ],
      maxActivePaths: paths
    });

    const t0 = Date.now();
    let detected = 0;
    for (const item of markSamples) {
      const { detections } = await runDetection(spotter, item.samples);
      if (detections.some(d => d.label === 'Mark')) detected++;
    }
    const elapsed = Date.now() - t0;
    await spotter.dispose();
    console.log(`maxActivePaths=${paths}: ${detected}/20 detected, total process time: ${elapsed}ms (${(elapsed/20).toFixed(1)}ms/utterance)`);
  }

  // 3. FINAL WAKE TEST (20 UTTERANCES)
  console.log('\n--- 3. FINAL WAKE TEST (20 UTTERANCES) ---');
  const finalSpotter = await createKeywordSpotter({
    model: { data: dataBuffer.buffer.slice(dataBuffer.byteOffset, dataBuffer.byteOffset + dataBuffer.byteLength), metadata },
    keywords: [
      {
        label: 'Mark',
        score: 3.0,
        threshold: 0.10,
        matches: markConfig.wakeKeywords[0].matches
      }
    ],
    maxActivePaths: 6
  });

  const relativeLatencies = [];
  let finalDetections = 0;
  for (let i = 0; i < markSamples.length; i++) {
    const item = markSamples[i];
    const { detections, detectionTimeMs } = await runDetection(finalSpotter, item.samples);
    const hit = detections.some(d => d.label === 'Mark');
    if (hit) {
      finalDetections++;
      // latency from end of utterance to detection
      const endOfUtteranceMs = item.utteranceStartMs + item.utteranceDurationMs;
      const relLatency = Math.max(0, Math.round(detectionTimeMs - endOfUtteranceMs));
      relativeLatencies.push(relLatency);
      console.log(`Utterance #${(i+1).toString().padStart(2, '0')}: DETECTED (post-utterance latency: ${relLatency}ms)`);
    } else {
      console.log(`Utterance #${(i+1).toString().padStart(2, '0')}: MISSED`);
    }
  }

  // False positive check on speech audio
  console.log('\n--- 4. FALSE POSITIVE VALIDATION ON EXTENDED SPEECH ---');
  let totalFpHits = 0;
  let totalSpeechDurationSec = 0;
  for (const item of falsePositiveSamples) {
    const durSec = item.samples.length / 16000;
    totalSpeechDurationSec += durSec;
    const { detections } = await runDetection(finalSpotter, item.samples);
    const hits = detections.filter(d => d.label === 'Mark');
    totalFpHits += hits.length;
    console.log(`File ${item.name} (${durSec.toFixed(1)}s): ${hits.length} false hits`);
  }

  await finalSpotter.dispose();

  relativeLatencies.sort((a, b) => a - b);
  const medianLatency = relativeLatencies.length ? relativeLatencies[Math.floor(relativeLatencies.length / 2)] : 0;

  console.log('\n=== FINAL SUMMARY RESULTS ===');
  console.log(`Mark Detection: ${finalDetections}/20 (${(finalDetections/20*100).toFixed(0)}%)`);
  console.log(`False Activations: ${totalFpHits} over ${totalSpeechDurationSec.toFixed(1)}s of background speech`);
  console.log(`Median Wake Latency (from end of utterance): ${medianLatency} ms`);
  console.log(`Configuration: score=3.0, threshold=0.10, maxActivePaths=6, trailingBlanks=internal`);
}

main().catch(console.error);
