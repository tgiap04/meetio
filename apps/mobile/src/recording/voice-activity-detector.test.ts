import { createVoiceActivityDetector } from './voice-activity-detector';

/** 16 kHz PCM16: `ms` of a square wave whose RMS sits at `dbfs`. */
function tone(ms: number, dbfs: number): Int16Array {
  const amplitude = Math.round(32_768 * 10 ** (dbfs / 20));
  return Int16Array.from({ length: ms * 16 }, (_, i) => (i % 2 === 0 ? amplitude : -amplitude));
}
const silence = (ms: number) => new Int16Array(ms * 16);

/** Feeds `samples` in microphone-sized buffers and returns the state after each one. */
function feed(vad: ReturnType<typeof createVoiceActivityDetector>, samples: Int16Array, bufferMs = 20): boolean[] {
  const out: boolean[] = [];
  for (let at = 0; at < samples.length; at += bufferMs * 16) out.push(vad.process(samples.subarray(at, at + bufferMs * 16)));
  return out;
}

describe('createVoiceActivityDetector', () => {
  it('stays silent on digital silence', () => {
    const vad = createVoiceActivityDetector();
    expect(feed(vad, silence(5_000)).some(Boolean)).toBe(false);
  });

  it('starts on speech well above the room noise', () => {
    const vad = createVoiceActivityDetector();
    feed(vad, tone(2_000, -60)); // room noise
    expect(feed(vad, tone(500, -25)).at(-1)).toBe(true);
    expect(vad.speaking).toBe(true);
  });

  it('ignores a click shorter than two analysis windows', () => {
    const vad = createVoiceActivityDetector();
    feed(vad, tone(2_000, -60));
    vad.process(tone(30, -20)); // one window
    expect(feed(vad, tone(300, -60)).some(Boolean)).toBe(false);
  });

  it('holds speech through a pause shorter than the hangover (no word cut between sentences)', () => {
    const vad = createVoiceActivityDetector({ hangoverMs: 800 });
    feed(vad, tone(2_000, -60));
    feed(vad, tone(1_000, -25));
    expect(feed(vad, tone(600, -60)).every(Boolean)).toBe(true);
    expect(feed(vad, tone(500, -25)).at(-1)).toBe(true);
  });

  it('ends once the pause outlasts the hangover', () => {
    const vad = createVoiceActivityDetector({ hangoverMs: 800 });
    feed(vad, tone(2_000, -60));
    feed(vad, tone(1_000, -25));
    const states = feed(vad, tone(1_200, -60));
    expect(states.at(-1)).toBe(false);
    expect(states.indexOf(false) * 20).toBeGreaterThanOrEqual(780);
  });

  it('follows a room that gets slowly louder without calling it speech (a fan, a laptop speaker hiss)', () => {
    const vad = createVoiceActivityDetector();
    let speech = false;
    for (let db = -70; db <= -45; db += 0.5) speech = feed(vad, tone(1_000, db)).some(Boolean) || speech;
    expect(speech).toBe(false);
  });

  it('does not stay stuck in speech when it starts in a constant loud noise (recovers within ~10 s)', () => {
    const vad = createVoiceActivityDetector();
    feed(vad, tone(500, -70)); // a quiet first moment sets the floor low…
    const states = feed(vad, tone(15_000, -35)); // …then the noise never changes
    expect(states.at(-1)).toBe(false);
  });

  it('still hears loud speech after a long silence', () => {
    const vad = createVoiceActivityDetector();
    feed(vad, silence(600_000));
    expect(feed(vad, tone(300, -20)).at(-1)).toBe(true);
  });

  it('never calls something below the absolute floor speech, however quiet the room', () => {
    const vad = createVoiceActivityDetector();
    feed(vad, silence(2_000));
    expect(feed(vad, tone(1_000, -62)).some(Boolean)).toBe(false);
  });

  it('carries partial windows across buffers of any size, and an empty buffer changes nothing', () => {
    const vad = createVoiceActivityDetector();
    feed(vad, tone(2_000, -60), 7);
    expect(vad.process(new Int16Array(0))).toBe(false);
    expect(feed(vad, tone(500, -25), 13).at(-1)).toBe(true);
  });

  it('reset returns to silence and forgets the noise floor', () => {
    const vad = createVoiceActivityDetector();
    feed(vad, tone(2_000, -60));
    feed(vad, tone(500, -25));
    vad.reset();
    expect(vad.speaking).toBe(false);
  });
});
