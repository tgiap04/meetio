import { Redirect, router } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { ScreenSurface } from '../../src/components/ui/screen-surface';
import { RecordingControls } from '../../src/components/recording-live/recording-controls';
import { RecordingStatusBar } from '../../src/components/recording-live/recording-status-bar';
import { LiveTranscriptList } from '../../src/components/recording-live/live-transcript-list';
import { SyncIndicator } from '../../src/components/recording-live/sync-indicator';
import { EndingPanel } from '../../src/components/recording-live/ending-panel';
import { Waveform } from '../../src/components/recording-live/waveform';
import { useRecordingStore } from '../../src/recording/recording.store';
import { useRetrySegmentTranslation } from '../../src/hooks/use-retry-segment-translation';
import { useElapsedClock } from '../../src/hooks/use-elapsed-clock';
import { useRecordingActions } from '../../src/hooks/use-recording-actions';
import { getRecordingRuntime } from '../../src/recording/recording-runtime';
import { RECORDING_DONE_ROUTE } from '../../src/navigation/app-routes';
import { APP_HOME_ROUTE } from '../../src/navigation/route-guards';
import { colors } from '../../src/theme/colors';
import { typography } from '../../src/theme/typography';

/**
 * Screen 06 — the live recording. Everything here reflects the real session: the indicator,
 * the clock (pauses excluded), the input level, the transcript as it is recognised, and whether
 * it has reached the server. The X only minimises — recording continues and Home links back.
 * "Kết thúc" waits for every segment to sync (US-16), then moves on to screen 07.
 */
export default function RecordingLiveScreen() {
  const phase = useRecordingStore((s) => s.phase);
  const lines = useRecordingStore((s) => s.lines);
  const translations = useRecordingStore((s) => s.translations);
  const partial = useRecordingStore((s) => s.partial);
  const pausedBy = useRecordingStore((s) => s.pausedBy);
  const quality = useRecordingStore((s) => s.quality);
  const sync = useRecordingStore((s) => s.sync);
  const problem = useRecordingStore((s) => s.problem);
  const endedMeetingId = useRecordingStore((s) => s.endedMeetingId);
  const { run, busy, error } = useRecordingActions();
  // "Thử lại" translates the line again on the device (Phase 21).
  const translationRetry = useRetrySegmentTranslation(async (seq) => (await getRecordingRuntime()).session.retryTranslation(seq));
  // `retry` is stable; an inline arrow here would re-render the whole transcript list on every render.
  const retryTranslation = translationRetry.retry;
  const onRetryTranslation = useCallback((seq: number) => void retryTranslation(seq), [retryTranslation]);
  const translating = Object.values(translations).some((t) => t.status === 'pending');
  // Once we have moved on to screen 07, the store is idle — that must not ALSO redirect Home.
  const movedOn = useRef(false);

  useEffect(() => {
    if (!endedMeetingId) return;
    movedOn.current = true;
    useRecordingStore.setState({ endedMeetingId: null });
    router.replace({ pathname: RECORDING_DONE_ROUTE, params: { id: endedMeetingId } });
  }, [endedMeetingId]);

  if (phase === 'idle') return movedOn.current || endedMeetingId ? null : <Redirect href={APP_HOME_ROUTE} />;

  const leave = () => (router.canGoBack() ? router.back() : router.replace(APP_HOME_ROUTE));

  function confirmEnd() {
    Alert.alert('Kết thúc cuộc họp?', 'Meetio sẽ đồng bộ nốt transcript rồi bắt đầu tóm tắt.', [
      { text: 'Ghi tiếp', style: 'cancel' },
      { text: 'Kết thúc', style: 'destructive', onPress: () => void run((s) => s.end()) },
    ]);
  }

  const paused = phase === 'paused';
  return (
    <ScreenSurface style={styles.screen}>
      <ClockedStatusBar onClose={leave} paused={paused || phase === 'ending'} />
      <SyncIndicator online={sync.online} pending={sync.pending} />
      {problem || error ? (
        <View style={styles.problem} testID="recording-problem">
          <Text style={styles.problemText}>{problem ?? error}</Text>
        </View>
      ) : null}
      {paused && pausedBy === 'call' ? (
        <View style={styles.problem} testID="recording-paused-by-call">
          <Text style={styles.problemText}>Đã tạm dừng vì có cuộc gọi. Meetio tự ghi tiếp khi cuộc gọi kết thúc.</Text>
        </View>
      ) : null}

      {phase === 'ending' ? (
        <EndingPanel onLeave={leave} online={sync.online} pending={sync.pending} translating={translating} />
      ) : (
        <>
          <View style={styles.waveformWrap}>
            <Waveform active={quality === 'high' && !paused} testID="recording-waveform" />
          </View>
          <RecordingControls
            busy={busy}
            onEnd={confirmEnd}
            onPauseToggle={() => void run<unknown>((s) => (paused ? s.resume() : s.pause()))}
            paused={paused}
          />
        </>
      )}

      <View style={styles.divider} />
      <LiveTranscriptList
        lines={lines}
        onRetryTranslation={onRetryTranslation}
        partial={partial}
        retryingTranslations={translationRetry.retrying}
        translationErrors={translationRetry.errors}
        translations={translations}
      />
    </ScreenSurface>
  );
}

/** The status bar with its own once-a-second clock, so the tick re-renders only this row, not the screen. */
function ClockedStatusBar(props: { paused: boolean; onClose: () => void }) {
  const elapsed = useElapsedClock();
  return <RecordingStatusBar elapsed={elapsed} {...props} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface, paddingTop: 8, gap: 16 },
  waveformWrap: { paddingHorizontal: 16, alignItems: 'center' },
  divider: { height: 1, backgroundColor: colors.border },
  problem: { marginHorizontal: 16, padding: 12, borderRadius: 12, backgroundColor: colors.warningTint },
  problemText: { ...typography.caption, color: colors.warning },
});
