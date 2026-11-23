import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { useRecordingStore } from '../../recording/recording.store';
import { colors } from '../../theme/colors';

export const BAR_COUNT = 50;
const QUIET = 0.08;
const BAR_INDEXES = Array.from({ length: BAR_COUNT }, (_, i) => i);

export const FLAT_HISTORY: readonly number[] = Object.freeze(Array<number>(BAR_COUNT).fill(QUIET));

/** Engine level (-2 silence … 10 loud) → bar height ratio 0.08 … 1. */
export function levelToRatio(level: number): number {
  return Math.min(1, Math.max(QUIET, (level + 2) / 12));
}

/** The bars after one more level: the oldest drops off the left, the new one enters on the right. Never mutates. */
export function nextWaveHistory(prev: readonly number[], level: number): number[] {
  return [...prev.slice(1), levelToRatio(level)];
}

/**
 * Feeds every new input level from the recording store into `box` — a Reanimated shared value in
 * the app — without going through React. Returns the unsubscribe function.
 */
export function followInputLevel(box: { value: readonly number[] }): () => void {
  let last = useRecordingStore.getState().volume;
  return useRecordingStore.subscribe((state) => {
    if (state.volume === last) return;
    last = state.volume;
    box.value = nextWaveHistory(box.value, state.volume);
  });
}

export interface WaveformProps {
  /** Follow the live input level; `false` (paused, or quality `standard`) lays the bars flat. */
  active: boolean;
  height?: number;
  testID?: string;
}

/**
 * The live input level as 50 bars scrolling right to left (quality `high` only — US-43 trades the
 * waveform for battery). The level arrives every 150 ms; it goes straight into a shared value and each
 * bar's height is recomputed on the UI thread, so React never re-renders this screen for it — only the
 * bars whose height changed are touched (the React Native equivalent of redrawing dirty rectangles).
 */
export function Waveform({ active, height = 56, testID }: WaveformProps) {
  const history = useSharedValue<readonly number[]>(FLAT_HISTORY);

  useEffect(() => {
    history.value = FLAT_HISTORY;
    if (!active) return;
    return followInputLevel(history);
  }, [active, history]);

  return (
    <View style={styles.row} testID={testID}>
      {BAR_INDEXES.map((index) => (
        <WaveBar height={height} history={history} index={index} key={index} testID={testID ? `${testID}-bar-${index}` : undefined} />
      ))}
    </View>
  );
}

interface WaveBarProps {
  history: SharedValue<readonly number[]>;
  index: number;
  height: number;
  testID?: string;
}

function WaveBar({ history, index, height, testID }: WaveBarProps) {
  const animated = useAnimatedStyle(() => ({ height: Math.max(4, height * history.value[index]) }));
  return <Animated.View style={[styles.bar, animated]} testID={testID} />;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 56 },
  bar: { width: 3, borderRadius: 2, backgroundColor: colors.primary },
});
