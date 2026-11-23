/**
 * Global Jest setup for apps/mobile.
 *
 * jest-expo's preset mocks most of the Expo SDK surface automatically, but
 * `expo-secure-store` ships a native module with no built-in Jest mock. Without
 * this, importing `src/storage/secure-store.ts` in a test throws
 * "NativeModule: SecureStore is null" long before the test body runs.
 *
 * The mock below is an in-memory keychain: enough to exercise real read/write/
 * delete behavior in tests without touching the actual OS keychain.
 */
jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    // Distinct values, so a test can tell which keychain accessibility a write asked for.
    AFTER_FIRST_UNLOCK: 'AFTER_FIRST_UNLOCK',
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
    WHEN_UNLOCKED: 'WHEN_UNLOCKED',
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
});

/**
 * `react-native-safe-area-context` reads real insets from a native module, so
 * without this every test that renders a screen has to be wrapped in a
 * provider or the hook throws "No safe area value available". The library's
 * own mock supplies static insets and a provider that just renders children.
 */
jest.mock('react-native-safe-area-context', () =>
  // `.default` — v5 puts the mocked module object on the default export, and
  // requiring the file itself hands back `{ default: ... }`, whose named
  // exports are all undefined. `require`, not `import`: a jest.mock factory is
  // hoisted above every import in the file.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('react-native-safe-area-context/jest/mock').default,
);

/**
 * Recording (Phase 07–08) native modules. The queue runs on REAL SQLite in tests — Node's built-in
 * `node:sqlite` behind the same interface — so a screen test exercises the actual SQL, not a mock.
 * Speech recognition is a scriptable fake (`fakeSpeech`); the Android foreground service is inert.
 */
// The queue's files on the device: a fresh database every time, opened on Node's SQLite (which ignores
// `PRAGMA key` — encryption itself is covered by queue-db-encryption.test.ts against a fake disk).
jest.mock('./src/queue/queue-db-files-native', () => {
  // One Node database stands for the file: the "new connection" of a transaction reaches the same data.
  let current: Promise<object> | null = null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const openOnce = (): Promise<object> => (current = require('./src/queue/test-support/node-sqlite-db').openNodeSqliteDb() as Promise<object>);
  return { nativeQueueDbFiles: {
    state: async () => 'missing',
    exists: () => false,
    move: async () => undefined,
    remove: async () => undefined,
    open: async () => Object.assign(await openOnce(), { closeAsync: async () => undefined }),
    openNewConnection: async () => Object.assign(Object.create(await (current ?? openOnce())), { closeAsync: async () => undefined }),
    path: (name: string) => `/test/${name}`,
  } };
});
jest.mock('expo-crypto', () => ({
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  getRandomBytesAsync: async (n: number) => new Uint8Array(require('crypto').randomBytes(n)),
}));
jest.mock('expo-sqlite', () => ({
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  openDatabaseAsync: async () => require('./src/queue/test-support/node-sqlite-db').openNodeSqliteDb(),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('expo-speech-recognition', () => require('./src/recording/test-support/fake-speech-module'));
jest.mock('react-native-background-actions', () => {
  let running = false;
  return {
    __esModule: true,
    default: {
      start: jest.fn(async () => {
        running = true;
      }),
      stop: jest.fn(async () => {
        running = false;
      }),
      isRunning: () => running,
      updateNotification: jest.fn(async () => {}),
    },
  };
});

/**
 * Android system-integration modules (plan 261005). Each is a native module with no Jest mock of its
 * own. Biometrics default to "enrolled, succeeds" — a test that needs a refusal overrides per call.
 */
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  hasHardwareAsync: jest.fn(async () => true),
  getEnrolledLevelAsync: jest.fn(async () => 3),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));
jest.mock('expo-quick-actions', () => ({
  setItems: jest.fn(async () => {}),
  isSupported: jest.fn(async () => true),
  addListener: jest.fn(() => ({ remove: jest.fn() })),
  initial: undefined,
}));
jest.mock('expo-quick-actions/router', () => ({ useQuickActionRouting: jest.fn() }));
jest.mock('react-native-android-widget', () => ({
  requestWidgetUpdate: jest.fn(async () => {}),
  registerWidgetTaskHandler: jest.fn(),
  FlexWidget: 'FlexWidget',
  TextWidget: 'TextWidget',
  IconWidget: 'IconWidget',
}));

/**
 * Reanimated 4 runs worklets on the UI runtime, which Jest does not have. The library's own mock
 * evaluates `useAnimatedStyle` once at render and keeps shared values as plain `{ value }` boxes.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('react-native-worklets', () => require('react-native-worklets/lib/module/mock'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
