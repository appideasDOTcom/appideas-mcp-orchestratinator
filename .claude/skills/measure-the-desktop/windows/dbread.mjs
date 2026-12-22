// dbread.mjs <orchestratinator.db> <sql> : read-only, through a core checkout's better-sqlite3 (ORCH_CORE, else the
// current folder). Never writes. For a scratch app's board database while the app runs.
import { createRequire } from 'node:module'; import { join } from 'node:path';
const Database = createRequire(join(process.env.ORCH_CORE ?? process.cwd(), 'package.json'))('better-sqlite3');
const [file, sql] = process.argv.slice(2);
const db = new Database(file, { readonly: true, fileMustExist: true });
console.log(JSON.stringify(db.prepare(sql).all(), null, 1)); db.close();
