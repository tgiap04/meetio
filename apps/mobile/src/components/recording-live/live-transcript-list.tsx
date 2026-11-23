import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { FlashList, type FlashListRef, type ListRenderItemInfo } from '@shopify/flash-list';
import type { LiveLine, LiveTranslation } from '../../recording/recording.store';
import { LiveTranscriptLine } from './live-transcript-line';
import { colors } from '../../theme/colors';
import { typography } from '../../theme/typography';

/** Within this many points of the end counts as "reading the newest line". */
export const FOLLOW_THRESHOLD = 48;

/** Space under the last line so long text never hugs the screen edge (the screen surface adds the device's bottom inset). */
export const LIVE_LIST_BOTTOM_PADDING = 48;

export function isNearBottom({ contentOffset, contentSize, layoutMeasurement }: NativeScrollEvent): boolean {
  return contentSize.height - (contentOffset.y + layoutMeasurement.height) <= FOLLOW_THRESHOLD;
}

export interface LiveTranscriptListProps {
  lines: readonly LiveLine[];
  /** The utterance still being recognised — drawn in a different colour (US-08). */
  partial: string | null;
  /** Phase 21: on-device translations by seq, drawn under their line. Absent = translation is not in play. */
  translations?: Readonly<Record<number, LiveTranslation>>;
  onRetryTranslation?: (seq: number) => void;
  /** Seqs whose manual retry is running, and why the last one failed. */
  retryingTranslations?: ReadonlySet<number>;
  translationErrors?: Readonly<Record<number, string>>;
}

/**
 * The live transcript (US-08). Follows the newest line — until the user scrolls up to read, then
 * it stays put and offers "Xuống dòng mới nhất" with the count of lines that arrived meanwhile.
 * Following scrolls on `onContentSizeChange`, i.e. after the new line (or a growing partial, or a
 * translation landing under a line) has been laid out — scrolling from an effect would run before
 * layout and stop one line short. Only the user's own drag can stop following: momentum from a
 * programmatic scroll must not read as "the user scrolled up".
 * Every interruption shows as a gap marker, never silently joined (US-10). FlashList recycles the
 * cells that scroll out instead of mounting new ones, so a two-hour meeting stays smooth.
 */
export const LiveTranscriptList = memo(function LiveTranscriptList({
  lines,
  partial,
  translations,
  onRetryTranslation,
  retryingTranslations,
  translationErrors,
}: LiveTranscriptListProps) {
  const list = useRef<FlashListRef<LiveLine>>(null);
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  const dragging = useRef(false);
  const [unread, setUnread] = useState(0);
  const seen = useRef(lines.length);
  // Lines count at the last follow-scroll: a new line glides into view, a growing partial snaps
  // (restarting an animation several times a second makes the list judder on Android).
  const scrolledAtLength = useRef(lines.length);

  const follow = (value: boolean) => {
    followingRef.current = value;
    setFollowing(value);
  };

  useEffect(() => {
    const added = lines.length - seen.current;
    seen.current = lines.length;
    if (!followingRef.current && added > 0) setUnread((n) => n + added);
  }, [lines.length]);

  function handleContentSizeChange() {
    if (!followingRef.current) return;
    const animated = lines.length !== scrolledAtLength.current;
    scrolledAtLength.current = lines.length;
    list.current?.scrollToEnd({ animated });
  }

  function handleDragStart() {
    dragging.current = true;
  }

  function handleScrollSettled(event: NativeSyntheticEvent<NativeScrollEvent>) {
    if (!dragging.current) return;
    const atBottom = isNearBottom(event.nativeEvent);
    follow(atBottom);
    if (atBottom) setUnread(0);
  }

  function handleDragEnd(event: NativeSyntheticEvent<NativeScrollEvent>) {
    handleScrollSettled(event);
    // Released without a fling: no momentum end will follow, so the drag is over now — otherwise a
    // later programmatic scroll's momentum end would still be judged as the user's.
    if (Math.abs(event.nativeEvent.velocity?.y ?? 0) < 0.01) dragging.current = false;
  }

  function handleMomentumEnd(event: NativeSyntheticEvent<NativeScrollEvent>) {
    handleScrollSettled(event);
    dragging.current = false;
  }

  // Stable unless what a line shows changed: a new object here makes the list re-render every cell.
  const extraData = useMemo(
    () => ({ translations, retryingTranslations, translationErrors }),
    [translations, retryingTranslations, translationErrors],
  );
  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<LiveLine>) => (
      <LiveTranscriptLine
        line={item}
        onRetryTranslation={onRetryTranslation}
        retrying={Boolean(retryingTranslations?.has(item.seq))}
        translation={translations?.[item.seq]}
        translationError={translationErrors?.[item.seq]}
      />
    ),
    [onRetryTranslation, retryingTranslations, translations, translationErrors],
  );

  function jumpToNewest() {
    setUnread(0);
    follow(true);
    list.current?.scrollToEnd({ animated: true });
  }

  return (
    <View style={styles.wrap}>
      <FlashList
        ref={list}
        contentContainerStyle={[styles.content, { paddingBottom: styles.content.padding + LIVE_LIST_BOTTOM_PADDING }]}
        data={lines}
        extraData={extraData}
        getItemType={getItemType}
        ItemSeparatorComponent={LineSeparator}
        keyExtractor={(line) => String(line.seq)}
        ListEmptyComponent={partial ? null : <Text style={styles.empty}>Hãy bắt đầu nói — chữ sẽ hiện ở đây.</Text>}
        ListFooterComponent={partial ? <Text style={styles.partial} testID="live-partial">{partial}</Text> : null}
        onContentSizeChange={handleContentSizeChange}
        onMomentumScrollEnd={handleMomentumEnd}
        onScrollBeginDrag={handleDragStart}
        onScrollEndDrag={handleDragEnd}
        renderItem={renderItem}
        testID="live-transcript-list"
      />
      {!following && unread > 0 ? (
        <Pressable accessibilityRole="button" onPress={jumpToNewest} style={styles.jump} testID="jump-to-newest">
          <Text style={styles.jumpText}>Xuống dòng mới nhất ({unread})</Text>
        </Pressable>
      ) : null}
    </View>
  );
});

/** Translated lines are taller: give them their own recycling pool so a reused cell rarely resizes. */
function getItemType(line: LiveLine, _index: number, extra?: { translations?: Readonly<Record<number, LiveTranslation>> }) {
  return extra?.translations?.[line.seq] ? 'translated' : 'plain';
}

/** FlashList ignores `gap` on the content container — the space between lines lives here. */
function LineSeparator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  content: { padding: 16 },
  separator: { height: 12 },
  empty: { ...typography.body, color: colors.textMuted, textAlign: 'center', marginTop: 24 },
  partial: { ...typography.body, color: colors.textMuted, fontStyle: 'italic', marginTop: 12 },
  jump: {
    position: 'absolute',
    bottom: 16,
    alignSelf: 'center',
    backgroundColor: colors.primary,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  jumpText: { ...typography.label, color: colors.primaryText },
});
