import { createPcmRingBuffer } from './pcm-ring-buffer';
import type { Uplink } from './server-stream-stt-uplink';
import type { VoiceActivityDetector } from './voice-activity-detector';

/** 16 kHz PCM16 mono. */
const SAMPLES_PER_MS = 16;

export interface AudioSink {
  push(samples: Int16Array): void;
}

/**
 * Sits between the microphone and the uplink in server mode and sends only speech. Pauses never leave
 * the phone: the radio can sleep, and Gemini bills (and hears) only what is said.
 *
 * - The last `preRollMs` of audio always waits in a small ring buffer; when speech starts it goes out
 *   first, so the syllable that tripped the detector is not cut.
 * - When speech ends (after the detector's hangover) the uplink's partial frame is flushed and
 *   `onPause` tells the server to settle the words so far, instead of waiting for audio that will not come.
 */
export function createVoiceGate(params: { vad: VoiceActivityDetector; uplink: Uplink; preRollMs: number; onPause: () => void }): AudioSink {
  const { vad, uplink, onPause } = params;
  const preRollSamples = params.preRollMs * SAMPLES_PER_MS;
  const preRoll = createPcmRingBuffer(Math.max(1, preRollSamples));

  return {
    push(samples) {
      const wasSpeaking = vad.speaking;
      const speaking = vad.process(samples);
      if (speaking && !wasSpeaking && preRollSamples > 0) uplink.push(preRoll.peekLast(preRollSamples));
      if (speaking || wasSpeaking) uplink.push(samples); // a pause's last buffer still belongs to the hangover
      if (wasSpeaking && !speaking) {
        uplink.flush();
        onPause();
      }
      preRoll.write(samples);
    },
  };
}
