import TestRenderer, { act } from 'react-test-renderer';
import { Alert, Text } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/** `app/(app)/recording-live.tsx` (screen 06) against the real recording store and a fake session. */
const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockRedirect = jest.fn((_props: { href: string }) => null);
jest.mock('expo-router', () => ({
  router: { replace: (...a: unknown[]) => mockReplace(...a), back: (...a: unknown[]) => mockBack(...a), canGoBack: () => true },
  Redirect: (props: { href: string }) => mockRedirect(props),
}));

const mockSession = {
  pause: jest.fn(async () => undefined),
  resume: jest.fn(async () => undefined),
  end: jest.fn(async () => undefined),
  retryTranslation: jest.fn(async (_seq: number) => undefined),
};
jest.mock('../../recording/recording-runtime', () => ({
  getRecordingRuntime: async () => ({ session: mockSession, worker: { kick: jest.fn() } }),
}));

// Every rendered transcript line formats its timestamp exactly once — counting the calls counts line renders.
const mockFormatTimestamp = jest.fn();
jest.mock('../../utils/segment-formatting', () => {
  const actual = jest.requireActual('../../utils/segment-formatting');
  return {
    ...actual,
    formatSegmentTimestamp: (...args: unknown[]) => {
      mockFormatTimestamp(...args);
      return actual.formatSegmentTimestamp(...args);
    },
  };
});

import RecordingLiveScreen from '../../../app/(app)/recording-live';
import { resetRecordingStore, useRecordingStore } from '../../recording/recording.store';
import { RECORDING_DONE_ROUTE } from '../../navigation/app-routes';
import { APP_HOME_ROUTE } from '../../navigation/route-guards';
import { Waveform } from './waveform';

// Every screen subscribes to the shared store — unmount after each test so an old one cannot react.
const mounted: TestRenderer.ReactTestRenderer[] = [];
afterEach(() => act(() => mounted.splice(0).forEach((r) => r.unmount())));

const clients: QueryClient[] = [];
afterEach(() => clients.splice(0).forEach((c) => c.clear()));

function render() {
  let r!: TestRenderer.ReactTestRenderer;
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
  clients.push(client);
  act(() => {
    r = TestRenderer.create(
      <QueryClientProvider client={client}>
        <RecordingLiveScreen />
      </QueryClientProvider>,
    );
  });
  mounted.push(r);
  return r;
}
const texts = (r: TestRenderer.ReactTestRenderer) => r.root.findAllByType(Text).map((t) => [t.props.children].flat().join(''));
const flush = () => act(async () => undefined);

describe('(app)/recording-live screen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetRecordingStore();
    useRecordingStore.setState({ phase: 'recording', meetingId: 'm-1', startedAt: Date.now() - 65_000, quality: 'high', volume: 5 });
  });

  it('with no recording going on, sends the user Home instead of showing a fake recorder', () => {
    resetRecordingStore();
    render();
    expect(mockRedirect).toHaveBeenCalledWith(expect.objectContaining({ href: APP_HOME_ROUTE }));
  });

  it('shows the truth: recording indicator, real clock, lines, partial and sync state', () => {
    useRecordingStore.setState({
      lines: [{ seq: 1, text: 'xin chào', startedAtMs: 1_000, endedAtMs: 2_000, gapBeforeMs: 12_000 }],
      partial: 'đang nói',
      sync: { pending: 3, online: true },
    });
    const r = render();
    const all = texts(r);
    expect(all).toContain('Đang ghi âm');
    expect(all).toContain('00:01:05');
    expect(all).toContain('xin chào');
    expect(all).toContain('— Gián đoạn 12 giây —');
    expect(all).toContain('đang nói');
    expect(all).toContain('Đang chờ đồng bộ 3 đoạn');
    expect(r.root.findByType(Waveform).props.active).toBe(true);
  });

  it('paused: grey indicator, frozen waveform, the button resumes', async () => {
    useRecordingStore.setState({ phase: 'paused', pausedAt: Date.now() });
    const r = render();
    expect(texts(r)).toContain('Đã tạm dừng');
    expect(r.root.findByType(Waveform).props.active).toBe(false);
    await act(async () => r.root.findByProps({ testID: 'recording-pause-button' }).props.onPress());
    expect(mockSession.resume).toHaveBeenCalled();
    expect(mockSession.pause).not.toHaveBeenCalled();
  });

  it('battery-saving quality draws no waveform level', () => {
    useRecordingStore.setState({ quality: 'standard' });
    expect(render().root.findByType(Waveform).props.active).toBe(false);
  });

  it('pause button pauses', async () => {
    const r = render();
    await act(async () => r.root.findByProps({ testID: 'recording-pause-button' }).props.onPress());
    expect(mockSession.pause).toHaveBeenCalled();
  });

  it('"Kết thúc" asks first, and ends only on confirmation', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const r = render();
    act(() => r.root.findByProps({ testID: 'recording-end-button' }).props.onPress());
    expect(mockSession.end).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0][2]!;
    await act(async () => buttons.find((b) => b.text === 'Kết thúc')!.onPress!());
    expect(mockSession.end).toHaveBeenCalled();
  });

  it('while ending, shows sync progress; offline, lets the user leave with the transcript kept on the phone', () => {
    useRecordingStore.setState({ phase: 'ending', sync: { pending: 7, online: false } });
    const r = render();
    expect(r.root.findAllByProps({ testID: 'recording-end-button' })).toHaveLength(0);
    expect(texts(r)).toContain('7 đoạn được giữ an toàn trên máy và sẽ tự gửi khi có mạng.');
    act(() => r.root.findByProps({ label: 'Về trang chủ' }).props.onPress());
    expect(mockBack).toHaveBeenCalled();
  });

  it('moves on to screen 07 once the server accepted `end`', async () => {
    render();
    act(() => useRecordingStore.setState({ phase: 'idle', meetingId: null, endedMeetingId: 'm-1' }));
    await flush();
    expect(mockReplace).toHaveBeenCalledWith({ pathname: RECORDING_DONE_ROUTE, params: { id: 'm-1' } });
    expect(useRecordingStore.getState().endedMeetingId).toBeNull();
    expect(mockRedirect).not.toHaveBeenCalled(); // not also bounced Home by the now-idle store
  });

  it('X minimises — recording carries on', () => {
    const r = render();
    act(() => r.root.findByProps({ testID: 'recording-close-button' }).props.onPress());
    expect(mockBack).toHaveBeenCalled();
    expect(mockSession.end).not.toHaveBeenCalled();
  });

  it('shows the problem the user has to act on', () => {
    useRecordingStore.setState({ problem: 'Máy chưa tải gói nhận diện offline cho ngôn ngữ này.' });
    expect(texts(render())).toContain('Máy chưa tải gói nhận diện offline cho ngôn ngữ này.');
  });

  it('says the pause came from a phone call, and only for that pause', () => {
    useRecordingStore.setState({ phase: 'paused', pausedAt: Date.now(), pausedBy: 'call' });
    expect(texts(render()).join(' ')).toContain('tạm dừng vì có cuộc gọi');
  });

  it('shows no call notice for a pause the user chose', () => {
    useRecordingStore.setState({ phase: 'paused', pausedAt: Date.now() });
    expect(texts(render()).join(' ')).not.toContain('cuộc gọi');
  });

  describe('render isolation (high-frequency updates never re-render transcript lines)', () => {
    const line = (seq: number) => ({ seq, text: `câu ${seq}`, startedAtMs: seq * 1_000, endedAtMs: seq * 1_000 + 500, gapBeforeMs: null });

    beforeEach(() => {
      useRecordingStore.setState({ lines: [line(1), line(2), line(3)] });
    });

    it('input level changes (every 150 ms) re-render no line', () => {
      render();
      mockFormatTimestamp.mockClear();
      for (let i = 0; i < 10; i += 1) act(() => useRecordingStore.setState({ volume: i % 4 }));
      expect(mockFormatTimestamp).not.toHaveBeenCalled();
    });

    it('the elapsed clock ticking re-renders no line', () => {
      jest.useFakeTimers();
      try {
        render();
        mockFormatTimestamp.mockClear();
        act(() => jest.advanceTimersByTime(3_000));
        expect(mockFormatTimestamp).not.toHaveBeenCalled();
        // Unmount under fake timers: the list's batched updates must not fire after real timers return.
        act(() => mounted.splice(0).forEach((r) => r.unmount()));
      } finally {
        jest.useRealTimers();
      }
    });

    it('a growing partial re-renders no finished line', () => {
      render();
      mockFormatTimestamp.mockClear();
      act(() => useRecordingStore.setState({ partial: 'đang' }));
      act(() => useRecordingStore.setState({ partial: 'đang nói' }));
      expect(mockFormatTimestamp).not.toHaveBeenCalled();
    });

    it('a new line renders only that line', () => {
      render();
      mockFormatTimestamp.mockClear();
      act(() => useRecordingStore.setState((s) => ({ lines: [...s.lines, line(4)] })));
      expect(mockFormatTimestamp).toHaveBeenCalledTimes(1);
      expect(mockFormatTimestamp).toHaveBeenCalledWith(4_000);
    });

    it('a translation landing re-renders only its line', () => {
      render();
      mockFormatTimestamp.mockClear();
      act(() => useRecordingStore.setState({ translations: { 2: { status: 'done', text: 'sentence 2', to: 'en-US' } } }));
      expect(mockFormatTimestamp).toHaveBeenCalledTimes(1);
      expect(mockFormatTimestamp).toHaveBeenCalledWith(2_000);
    });
  });

  describe('translations (Phase 21, on the device)', () => {
    const line = (seq: number, text: string) => ({ seq, text, startedAtMs: seq * 1_000, endedAtMs: seq * 1_000 + 500, gapBeforeMs: null });

    it('shows a translation under its line as soon as it is translated', () => {
      useRecordingStore.setState({ lines: [line(1, 'xin chào')] });
      const r = render();
      expect(texts(r)).not.toContain('hello');
      act(() => useRecordingStore.setState({ translations: { 1: { status: 'done', text: 'hello', to: 'en-US' } } }));
      const all = texts(r);
      expect(all.indexOf('hello')).toBe(all.indexOf('xin chào') + 1);
    });

    it('a pending translation shows nothing yet; the ending panel says it is translating the last line', () => {
      useRecordingStore.setState({ phase: 'ending', lines: [line(1, 'xin chào')], translations: { 1: { status: 'pending' } } });
      const all = texts(render());
      expect(all).toContain('Đang dịch nốt câu cuối…');
      expect(all.filter((t) => t === 'Chưa dịch được')).toEqual([]);
    });

    it('once nothing is pending the ending panel goes back to the sync message', () => {
      useRecordingStore.setState({ phase: 'ending', lines: [line(1, 'xin chào')], translations: { 1: { status: 'failed' } }, sync: { pending: 0, online: true } });
      expect(texts(render())).not.toContain('Đang dịch nốt câu cuối…');
    });

    it('"Thử lại" on a failed line translates it again on the device', async () => {
      useRecordingStore.setState({ lines: [line(1, 'xin chào')], translations: { 1: { status: 'failed' } } });
      const r = render();
      expect(texts(r)).toContain('Chưa dịch được');
      const retry = r.root.findAll((n) => n.props.accessibilityLabel === 'Thử lại dịch đoạn này' && typeof n.props.onPress === 'function')[0];
      await act(async () => retry.props.onPress());
      expect(mockSession.retryTranslation).toHaveBeenCalledWith(1);
    });

    it('says why when the retry itself blows up, and keeps "Thử lại"', async () => {
      mockSession.retryTranslation.mockRejectedValueOnce(new Error('boom'));
      useRecordingStore.setState({ lines: [line(1, 'xin chào')], translations: { 1: { status: 'failed' } } });
      const r = render();
      const retry = r.root.findAll((n) => n.props.accessibilityLabel === 'Thử lại dịch đoạn này' && typeof n.props.onPress === 'function')[0];
      await act(async () => retry.props.onPress());
      expect(texts(r).join(' ')).toContain('Chưa dịch được trên máy');
      expect(texts(r)).toContain('Thử lại');
    });
  });
});
