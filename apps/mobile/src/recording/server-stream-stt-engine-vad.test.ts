import { createServerStreamSttEngine } from './server-stream-stt-engine';
import { createStreamSttHarness } from './test-support/fake-stream-stt';
import { createVoiceActivityDetector } from './voice-activity-detector';
import type { SttStartOptions } from './stt-engine';

const OPTIONS: SttStartOptions = { lang: 'vi-VN', interim: true, bluetooth: false, volume: false, upload: { ownerId: 'u1', meetingId: 'm1' } };
// Levels of the harness's constant-sample buffers: ≈ -50 dBFS room noise, ≈ -12 dBFS speech.
const NOISE = 100;
const SPEECH = 8000;

async function setup() {
  const h = createStreamSttHarness();
  const engine = createServerStreamSttEngine({ ...h.deps, vad: () => createVoiceActivityDetector({ hangoverMs: 600 }), preRollMs: 300 });
  engine.subscribe(h.handlers);
  engine.start(OPTIONS);
  await h.flush();
  const say = (ms: number, level: number) => {
    for (let at = 0; at < ms; at += 20) h.mic(h.pcm(20, level));
  };
  const sentSamples = () => h.log.sent.reduce((n, f) => n + f.length, 0);
  const sentLevels = () => h.log.sent.flatMap((f) => Array.from(new Set(f)));
  return { h, engine, say, sentSamples, sentLevels };
}

describe('server stream STT engine with voice activity detection', () => {
  it('sends nothing while nobody speaks', async () => {
    const { h, say } = await setup();
    say(3_000, NOISE);
    expect(h.log.sent).toHaveLength(0);
    expect(h.log.idles).toBe(0);
  });

  it('on speech, sends the 300 ms before it first, so the first syllable reaches the server', async () => {
    const { say, sentLevels, sentSamples } = await setup();
    say(2_000, NOISE);
    say(600, SPEECH);
    expect(sentLevels()[0]).toBe(NOISE); // the pre-roll leads
    expect(sentLevels()).toContain(SPEECH);
    // pre-roll + the speech after the detector's start windows, in whole 150 ms frames
    expect(sentSamples()).toBeGreaterThanOrEqual((300 + 600 - 90 - 150) * 16);
  });

  it('after the hangover: sends what is buffered, tells the server the speaker paused, then holds the audio back', async () => {
    const { h, say, sentSamples } = await setup();
    say(2_000, NOISE);
    say(600, SPEECH);
    say(700, NOISE);
    expect(h.log.idles).toBe(1);
    expect(sentSamples() % (150 * 16)).not.toBe(0); // the partial last frame went out with the pause
    const sentAtPause = sentSamples();
    say(3_000, NOISE);
    expect(sentSamples()).toBe(sentAtPause);
    expect(h.log.idles).toBe(1);
  });

  it('speech after a pause flows again with a fresh pre-roll, and a held-back pause is never shown as a gap', async () => {
    const { h, say, sentSamples } = await setup();
    say(2_000, NOISE);
    say(600, SPEECH);
    say(2_000, NOISE);
    const atPause = sentSamples();
    say(600, SPEECH);
    expect(sentSamples()).toBeGreaterThan(atPause + 300 * 16);
    expect(h.collected.filter((c) => c.startsWith('gap:'))).toEqual([]);
  });

  it('stop still sends the tail of a sentence cut off by the stop button', async () => {
    const { h, engine, say, sentSamples } = await setup();
    say(2_000, NOISE);
    say(400, SPEECH);
    const beforeStop = sentSamples();
    engine.stop();
    await h.advance(0);
    expect(sentSamples()).toBeGreaterThan(beforeStop);
    expect(h.log.ends).toBe(1);
  });
});
