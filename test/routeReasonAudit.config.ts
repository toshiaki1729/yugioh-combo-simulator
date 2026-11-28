import { configDefaults, mergeConfig } from 'vitest/config';
import config from '../vite.config';

// 既存の盤面・分岐・画面のテストをそのまま通し、理由の生成元を実際に通ったコードだけを集める。
export default mergeConfig(config, { test: { setupFiles: ['./test/moves/routeReasonAudit.ts'],
  exclude: [...configDefaults.exclude, '**/routeDiagnosticVocabulary.test.ts'] } });
