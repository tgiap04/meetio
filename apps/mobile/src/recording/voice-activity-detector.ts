/** 16 kHz PCM16, the streaming engine's format. */
const SAMPLES_PER_MS = 16;
/** What `log10(0)` would be — digital silence. */
const SILENT_DB = -100;

export interface VoiceActivityOptions {
  /** Analysis window. */
  windowMs?: number;
  /** How far above the noise floor a window must be to count as voice. */
  marginDb?: number;
  /** Nothing quieter than this is voice, however quiet the room. */
  absoluteMinDb?: number;
  /** Consecutive loud windows that start speech — a click shorter than a window never does. */
  startWindows?: number;
  /** Quiet time after speech before it ends — the pause between two sentences is not the end. */
  hangoverMs?: number;
  /** How fast the noise floor may rise, dB per second (it falls at once). */
  floorRiseDbPerSec?: number;
}

export interface VoiceActivityDetector {
  readonly speaking: boolean;
  /** Analyses `samples` (any length; partial windows carry over) and returns whether someone is speaking. */
  process(samples: Int16Array): boolean;
  reset(): void;
}

/**
 * Energy-based voice activity detection for the phone-beside-the-laptop case: the room noise (fan,
 * speaker hiss) is unknown and drifts, so the threshold rides on a noise floor that follows every dip
 * at once but rises only slowly — a room getting louder raises it, speech (which keeps dipping between
 * words) does not, and a constant loud noise that started out as "speech" ends after a few seconds.
 * Deliberately simple: a false "speech" only costs a little bandwidth, never a word.
 */
export function createVoiceActivityDetector(options: VoiceActivityOptions = {}): VoiceActivityDetector {
  const windowMs = options.windowMs ?? 30;
  const windowSamples = windowMs * SAMPLES_PER_MS;
  const marginDb = options.marginDb ?? 12;
  const absoluteMinDb = options.absoluteMinDb ?? -55;
  const startWindows = options.startWindows ?? 3;
  const hangoverWindows = Math.ceil((options.hangoverMs ?? 800) / windowMs);
  const floorRisePerWindow = ((options.floorRiseDbPerSec ?? 3) * windowMs) / 1000;

  let floor: number | null = null;
  let speaking = false;
  let loudRun = 0;
  let quietRun = 0;
  let sumSquares = 0; // of the window being filled
  let filled = 0;

  function closeWindow() {
    const db = sumSquares === 0 ? SILENT_DB : 10 * Math.log10(sumSquares / windowSamples / 32_768 ** 2);
    sumSquares = 0;
    filled = 0;
    floor = floor === null ? db : Math.min(db, floor + floorRisePerWindow);
    const loud = db > Math.max(floor + marginDb, absoluteMinDb);
    loudRun = loud ? loudRun + 1 : 0;
    quietRun = loud ? 0 : quietRun + 1;
    if (!speaking && loudRun >= startWindows) speaking = true;
    else if (speaking && quietRun >= hangoverWindows) speaking = false;
  }

  return {
    get speaking() {
      return speaking;
    },

    process(samples) {
      for (let i = 0; i < samples.length; i++) {
        sumSquares += samples[i] * samples[i];
        if (++filled === windowSamples) closeWindow();
      }
      return speaking;
    },

    reset() {
      floor = null;
      speaking = false;
      loudRun = 0;
      quietRun = 0;
      sumSquares = 0;
      filled = 0;
    },
  };
}
