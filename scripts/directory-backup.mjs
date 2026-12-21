import mysql from '../server/node_modules/mysql2/promise.js';
import { createServer } from 'vite';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const config = { host: '127.0.0.1', user: 'root', multipleStatements: true };
const db = await mysql.createConnection(config);
const target = 'tilmid_directory_local',
  test = 'tilmid_directory_restore_test';
const path = '.private/avant-import.sql';
const dump = (name) =>
  execFileSync('C:/xampp/mysql/bin/mysqldump.exe', [
    '--host=127.0.0.1',
    '--user=root',
    '--default-character-set=utf8mb4',
    '--single-transaction',
    '--skip-comments',
    '--order-by-primary',
    name,
  ]);
try {
  assert(!existsSync(path));
  const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  const { INSTITUTIONS } = await vite.ssrLoadModule('/src/constants/institutions.ts');
  await vite.close();
  assert.equal(INSTITUTIONS.length, 176);
  await db.query('CREATE DATABASE ' + target + ' CHARACTER SET utf8mb4');
  await db.query('USE ' + target);
  for (const file of ['server/schema.sql', 'server/directory.sql'])
    await db.query(readFileSync(file, 'utf8'));
  for (const s of INSTITUTIONS)
    await db.execute('INSERT INTO directory_schools VALUES(?,?,?,?)', [
      s.slug,
      s.name,
      JSON.stringify(s.fields),
      JSON.stringify(s),
    ]);
  const snapshot = dump(target);
  writeFileSync(path, snapshot, { flag: 'wx' });
  await db.query('CREATE DATABASE ' + test + ' CHARACTER SET utf8mb4');
  const restore = () =>
    execFileSync(
      'C:/xampp/mysql/bin/mysql.exe',
      ['--host=127.0.0.1', '--user=root', '--default-character-set=utf8mb4', test],
      { input: readFileSync(path) },
    );
  restore();
  await db.query('UPDATE ' + test + ".directory_schools SET domains='[]' WHERE slug='ensa'");
  assert(!dump(test).equals(snapshot));
  restore();
  assert(dump(test).equals(snapshot), 'Restored dump differs');
  console.log('Restore verified byte for byte', snapshot.length);
} finally {
  await db.end();
}
