import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ensureDataDirectory, resolveDataPaths } from '../config/paths.js';
import { openDatabase } from './db.js';
import type { DataPaths } from '../config/paths.js';

export async function createDatabaseBackup(paths: DataPaths = resolveDataPaths()): Promise<string> {
  ensureDataDirectory(paths);
  const backups = join(paths.dataDir, 'backups');
  await mkdir(backups, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = join(backups, `data-${timestamp}.sqlite`);
  const database = openDatabase(paths);
  try {
    await database.backup(target);
  } finally {
    database.close();
  }
  return target;
}

if (process.argv[1]?.endsWith('backup.ts') || process.argv[1]?.endsWith('backup.js')) {
  try {
    const target = await createDatabaseBackup();
    process.stdout.write(`Database backup created: ${target}\n`);
  } catch {
    process.stderr.write('Database backup failed\n');
    process.exitCode = 1;
  }
}
