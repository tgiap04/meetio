import { Profiler } from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Waveform, BAR_COUNT, FLAT_HISTORY, followInputLevel, levelToRatio, nextWaveHistory } from './waveform';
import { resetRecordingStore, useRecordingStore } from '../../recording/recording.store';

const QUIET = 0.08;

describe('levelToRatio', () => {
  it('maps -2 (silence) to the floor and 10 (loud) to full height', () => {
    expect(levelToRatio(-2)).toBe(QUIET);
    expect(levelToRatio(10)).toBe(1);
    expect(levelToRatio(4)).toBeCloseTo(0.5, 1);
  });

  it('clamps out-of-range levels', () => {
    expect(levelToRatio(-100)).toBe(QUIET);
    expect(levelToRatio(100)).toBe(1);
  });
});

describe('nextWaveHistory', () => {
  it('drops the oldest bar and appends the new level on the right, keeping BAR_COUNT bars', () => {
    const prev = Array.from({ length: BAR_COUNT }, (_, i) => i / 100);
    const next = nextWaveHistory(prev, 10);
    expect(next).toHaveLength(BAR_COUNT);
    expect(next[0]).toBe(prev[1]);
    expect(next[BAR_COUNT - 1]).toBe(1);
  });

  it('never mutates the previous history (the UI thread may still be reading it)', () => {
    const prev = [...FLAT_HISTORY];
    nextWaveHistory(prev, 10);
    expect(prev).toEqual(FLAT_HISTORY);
  });
});

describe('followInputLevel', () => {
  beforeEach(() => resetRecordingStore());

  it('pushes every new input level into the box, without React', () => {
    const box = { value: FLAT_HISTORY };
    const stop = followInputLevel(box);
    act(() => useRecordingStore.setState({ volume: 10 }));
    act(() => useRecordingStore.setState({ volume: -2 }));
    expect(box.value[BAR_COUNT - 2]).toBe(1);
    expect(box.value[BAR_COUNT - 1]).toBe(QUIET);
    stop();
  });

  it('ignores store changes that are not a new level (same level, other fields)', () => {
    const box = { value: FLAT_HISTORY };
    const stop = followInputLevel(box);
    act(() => useRecordingStore.setState({ volume: 10 }));
    const after = box.value;
    act(() => useRecordingStore.setState({ volume: 10 }));
    act(() => useRecordingStore.setState({ partial: 'đang nói' }));
    expect(box.value).toBe(after);
    stop();
  });

  it('stops following once unsubscribed', () => {
    const box = { value: FLAT_HISTORY };
    followInputLevel(box)();
    act(() => useRecordingStore.setState({ volume: 10 }));
    expect(box.value).toBe(FLAT_HISTORY);
  });
});

describe('Waveform', () => {
  beforeEach(() => resetRecordingStore());

  function render(active: boolean, onRender: () => void = () => undefined) {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(
        <Profiler id="waveform" onRender={onRender}>
          <Waveform active={active} testID="waveform" />
        </Profiler>,
      );
    });
    return r;
  }

  it('draws exactly BAR_COUNT bars, flat at first', () => {
    const r = render(true);
    for (let i = 0; i < BAR_COUNT; i += 1) {
      // The view itself, not the WaveBar wrapper that also carries the testID.
      const [bar] = r.root.findAll((n) => n.props.testID === `waveform-bar-${i}` && Array.isArray(n.props.style));
      expect(bar.props.style).toContainEqual({ height: Math.max(4, 56 * QUIET) });
    }
    expect(r.root.findAllByProps({ testID: `waveform-bar-${BAR_COUNT}` })).toHaveLength(0);
  });

  it('input level changes do not re-render the component (bars move on the UI thread)', () => {
    const onRender = jest.fn();
    render(true, onRender);
    onRender.mockClear();
    for (let i = 0; i < 10; i += 1) act(() => useRecordingStore.setState({ volume: i }));
    expect(onRender).not.toHaveBeenCalled();
  });
});
