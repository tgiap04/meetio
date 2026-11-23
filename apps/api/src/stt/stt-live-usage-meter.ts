import { Logger } from '@nestjs/common';
import { QuotaExceededError } from '../ai/ai-errors.js';
import type { UsageTracker } from '../ai/usage-tracker.js';

/** Gemini bills audio input at 32 tokens per second; usage rows carry that so the monthly budget stays meaningful. */
const AUDIO_TOKENS_PER_SECOND = 32;
/** Real-time PCM16 16 kHz mono. */
const BYTES_PER_MS = 32;

export interface UsageContext {
  userId: string;
  meetingId: string | null;
  model: string;
}

/**
 * Records the audio a stream actually forwarded to Live as `stt-live` usage — what Gemini bills —
 * one row per interval (a minute in production) and a last one for the remainder at the end. Pauses
 * the client held back (voice activity detection) cost nothing. Less than a second waits for the next
 * row; the last row at the end takes the remainder. The monthly budget is re-checked on every tick so a stream cannot run past a spent budget.
 * Failures are logged by type only.
 */
export class LiveUsageMeter {
  private readonly logger = new Logger(LiveUsageMeter.name);
  private timer: NodeJS.Timeout | null = null;
  /** Audio received since the last row, in ms. */
  private unbilledMs = 0;

  constructor(
    private readonly usage: Pick<UsageTracker, 'record' | 'assertWithinBudget'>,
    private readonly context: UsageContext,
    private readonly intervalMs: number,
    private readonly onBudgetExceeded: () => void,
    /** Extra per-tick check (e.g. consent still valid); it handles its own outcome. */
    private readonly onTick?: () => Promise<void>,
  ) {}

  start(): void {
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  /** Counts `bytes` of PCM forwarded to Live. */
  addAudio(bytes: number): void {
    this.unbilledMs += bytes / BYTES_PER_MS;
  }

  /** Stops the timer and bills the audio since the last row. */
  async stop(): Promise<void> {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    await this.bill(true);
  }

  private async tick(): Promise<void> {
    await this.bill();
    try {
      await this.usage.assertWithinBudget(this.context.userId);
    } catch (error) {
      if (error instanceof QuotaExceededError) this.onBudgetExceeded();
      else this.logger.warn(`Live budget check failed (${errorName(error)})`);
    }
    await this.onTick?.();
  }

  /** Interval rows wait for a whole second; the last row (`final`) takes whatever is left. */
  private async bill(final = false): Promise<void> {
    const seconds = this.unbilledMs / 1000;
    if (seconds <= 0 || (seconds < 1 && !final)) return;
    this.unbilledMs = 0;
    try {
      await this.usage.record({ ...this.context, operation: 'stt-live', inputTokens: Math.round(seconds * AUDIO_TOKENS_PER_SECOND), outputTokens: 0 });
    } catch (error) {
      this.logger.warn(`Live usage could not be recorded (${errorName(error)})`);
    }
  }
}

const errorName = (error: unknown) => (error instanceof Error ? error.name : 'Error');
