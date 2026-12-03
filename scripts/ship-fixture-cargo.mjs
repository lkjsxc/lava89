import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const lintStatuses = {
  'fmt --all --check': 1,
  'clippy --workspace --all-targets -- -D warnings': 101,
};

export function cargo(args, root) {
  const command = args.join(' ');
  if (command.startsWith('clean --profile dev')) {
    rmSync(join(root, 'target/debug'), { recursive: true, force: true });
    return;
  }
  const status = lintStatuses[command];
  if (!status) throw new Error('unexpected simulated cargo command');
  const gate = args[0];
  const overlaps = existsSync(join(root, 'admission-trigger.txt')) && existsSync(join(root, `${gate}-overlap.txt`));
  if (overlaps || existsSync(join(root, `${gate}-fail.txt`))) {
    console.error(`cargo ${gate} fixture failed`);
    process.exit(status);
  }
}
