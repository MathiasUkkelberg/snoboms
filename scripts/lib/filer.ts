import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

/** All files under `mappe`, as sorted paths relative to it. */
export function alleFiler(mappe: string, hoppOver: readonly string[] = []): string[] {
  const ut: string[] = [];
  const gaa = (dir: string): void => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      if (f.name === '.DS_Store' || hoppOver.includes(f.name)) continue;
      const full = join(dir, f.name);
      if (f.isDirectory()) gaa(full);
      else ut.push(relative(mappe, full));
    }
  };
  gaa(mappe);
  return ut.sort();
}
