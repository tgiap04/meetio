import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createServerStreamSttEngine } from './server-stream-stt-engine';
import { createStreamSttHarness } from './test-support/fake-stream-stt';
import { createVoiceActivityDetector } from './voice-activity-detector';
import type { SttStartOptions } from './stt-engine';

/**
 * VAD on/off by PCM payload (report §3.3.3, Table 3.2): the same 60 s of synthetic 16 kHz mono PCM16, fed in
 * 20 ms buffers, through the same streaming engine — only the detector differs. Each sample is six 10 s cycles,
 * the low-level part first. Bytes are counted at the fake channel's send(), after stop() flushed the tail.
 * Synthetic signal, not speech: this measures which frames leave the phone, not transcription quality.
 *
 * With DEMO_METRICS_DIR set (`make demo`), the measured table is also written to vad-payload.json.
 */
const OPTIONS: SttStartOptions = { lang: 'vi-VN', interim: false, bluetooth: false, volume: false, upload: { ownerId: 'u1', meetingId: 'm1' } };
const LOW = 100; // ≈ -50 dBFS: room noise
const HIGH = 8000; // ≈ -12 dBFS: someone speaking
const CYCLES = 6;
const BYTES_PER_MS = 32;

const SCENARIOS = [
  { label: '10 giây mức thấp', lowMs: 10_000, highMs: 0 },
  { label: '8 giây mức thấp + 2 giây mức cao', lowMs: 8_000, highMs: 2_000 },
  { label: '2 giây mức thấp + 8 giây mức cao', lowMs: 2_000, highMs: 8_000 },
];

async function payloadBytes(withVad: boolean, lowMs: number, highMs: number): Promise<number> {
  const h = createStreamSttHarness();
  const engine = createServerStreamSttEngine({ ...h.deps, ...(withVad ? { vad: () => createVoiceActivityDetector(), preRollMs: 300 } : {}) });
  engine.subscribe(h.handlers);
  engine.start(OPTIONS);
  await h.flush();
  const play = (ms: number, level: number) => {
    for (let at = 0; at < ms; at += 20) h.mic(h.pcm(20, level));
  };
  for (let c = 0; c < CYCLES; c++) {
    play(lowMs, LOW);
    play(highMs, HIGH);
  }
  engine.stop();
  await h.advance(0);
  return h.log.sent.reduce((n, frame) => n + frame.byteLength, 0);
}

describe('VAD on/off: PCM payload sent for the same 60 s input', () => {
  const rows: { label: string; vadOff: number; vadOn: number; reductionPct: number }[] = [];

  afterAll(() => {
    const dir = process.env.DEMO_METRICS_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'vad-payload.json'), JSON.stringify({ inputSeconds: 60, sampleRate: 16_000, preRollMs: 300, rows }, null, 2));
  });

  it.each(SCENARIOS)('$label', async ({ label, lowMs, highMs }) => {
    const vadOff = await payloadBytes(false, lowMs, highMs);
    const vadOn = await payloadBytes(true, lowMs, highMs);
    rows.push({ label, vadOff, vadOn, reductionPct: Math.round(((vadOff - vadOn) / vadOff) * 10_000) / 100 });

    expect(vadOff).toBe(60_000 * BYTES_PER_MS); // VAD off: every sample goes out
    if (highMs === 0) expect(vadOn).toBe(0); // nobody speaks: no audio payload at all
    else {
      expect(vadOn).toBeGreaterThan(0);
      expect(vadOn).toBeLessThan(vadOff);
      // At least the speech itself (minus the detector's start windows) still goes out — nothing spoken is dropped.
      expect(vadOn).toBeGreaterThanOrEqual(CYCLES * (highMs - 100) * BYTES_PER_MS);
    }
  });

  it('the more of the input is quiet, the larger the saving', () => {
    expect(rows.map((r) => r.reductionPct)).toEqual([...rows.map((r) => r.reductionPct)].sort((a, b) => b - a));
  });
});
