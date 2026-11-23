import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { LiveLine, LiveTranslation } from '../../recording/recording.store';
import { TranslatedSegment } from '../translated-segment';
import { formatGapLabel, formatSegmentTimestamp } from '../../utils/segment-formatting';
import { colors } from '../../theme/colors';
import { typography } from '../../theme/typography';

export interface LiveTranscriptLineProps {
  line: LiveLine;
  translation?: LiveTranslation;
  translationError?: string;
  retrying: boolean;
  /** Must be stable across renders — a new function would re-render every line. */
  onRetryTranslation?: (seq: number) => void;
}

/**
 * One finished line of the live transcript. Memoised on its own props, so a new line, a growing
 * partial or a translation landing on another line leaves it alone — a 60-minute meeting does not
 * re-draw hundreds of lines several times a second.
 */
export const LiveTranscriptLine = memo(function LiveTranscriptLine({
  line,
  translation,
  translationError,
  retrying,
  onRetryTranslation,
}: LiveTranscriptLineProps) {
  return (
    <View style={styles.line}>
      {line.gapBeforeMs !== null ? <Text style={styles.gap}>{formatGapLabel(line.gapBeforeMs)}</Text> : null}
      <Text style={styles.timestamp}>{formatSegmentTimestamp(line.startedAtMs)}</Text>
      <Text style={styles.text}>{line.text}</Text>
      {translation ? (
        <TranslatedSegment
          error={translationError}
          failed={translation.status === 'failed' || retrying}
          onRetry={onRetryTranslation ? () => onRetryTranslation(line.seq) : undefined}
          retrying={retrying}
          text={translation.status === 'done' ? translation.text : null}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  line: { gap: 2 },
  gap: { ...typography.caption, color: colors.warning, textAlign: 'center', marginBottom: 6 },
  timestamp: { ...typography.caption, color: colors.textMuted },
  text: { ...typography.body, color: colors.text },
});
