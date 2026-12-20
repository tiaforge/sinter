import { execFileSync } from 'node:child_process';
import { test, expect } from 'vitest';

// a tracked symlink points at one machine's path: `node_modules` (3109c7e2) and `sinter -> /home/user/sinter` (PR #136)
// came in that way, and inside a worktree each linked back to the main checkout, where an install or a clean then
// changed the wrong tree
test('the repository tracks no symbolic links', () => {
  // (`safe.directory`: CI's container checks the repository out as another user, which git refuses to read otherwise)
  const links = execFileSync('git', ['-c', 'safe.directory=*', 'ls-files', '-s'], { encoding: 'utf8' })
    .split('\n')
    .filter((l) => l.startsWith('120000 '))
    .map((l) => l.split('\t')[1]);
  expect(links).toEqual([]);
});
