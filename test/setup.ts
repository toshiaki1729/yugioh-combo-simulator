import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// 読み込み処理を差し替えずに描いた画面が、実際のネットワークに接続しないようにする。
vi.stubGlobal('fetch', () => Promise.reject(new TypeError('テストではネットワークに接続しません')));

afterEach(cleanup);
