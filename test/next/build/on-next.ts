// A side-effect import for the test files that build with `sinter({ backend: 'next' })`: `SINTER_BACKEND` wins over
// the option (src/next/backend.ts), so a run of the whole suite with `SINTER_BACKEND=main` (CI's main job) would build
// these on main. Named here, the file's builds are next's whatever the run's back end.
import { afterAll, vi } from 'vitest';

vi.stubEnv('SINTER_BACKEND', 'next');
afterAll(() => { vi.unstubAllEnvs(); });
