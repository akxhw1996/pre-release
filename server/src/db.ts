import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'zhuance.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS micro_services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  repo_url TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS iterations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id INTEGER REFERENCES releases(id) ON DELETE SET NULL,
  code TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS b_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  iteration_id INTEGER NOT NULL REFERENCES iterations(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('demand','bug')),
  code TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  service_id INTEGER REFERENCES services(id) ON DELETE CASCADE,
  release_id INTEGER REFERENCES releases(id) ON DELETE SET NULL,
  iteration_id INTEGER REFERENCES iterations(id) ON DELETE SET NULL,
  b_version_id INTEGER REFERENCES b_versions(id) ON DELETE SET NULL,
  zhuan_ce_status TEXT NOT NULL DEFAULT 'not_started'
    CHECK (zhuan_ce_status IN ('not_started','in_progress','done','rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS test_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  filepath TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','approved','rejected')),
  execution_status TEXT NOT NULL DEFAULT 'not_executed'
    CHECK (execution_status IN ('not_executed','running','passed','failed')),
  executed_at TEXT,
  result_json TEXT,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS executions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id INTEGER NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','success','failed')),
  result_path TEXT,
  log_text TEXT,
  result_json TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 验证数据脚本：服务+版本 维度关联，执行用例时作为基础数据（文件统一保存为 init_data.sql）
CREATE TABLE IF NOT EXISTS verification_scripts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  filepath TEXT NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE(service_id, release_id)
);
`);

export default db;

// ---- 轻量迁移：为已有表补列 / 重建结构差异 ----
function ensureColumn(table: string, column: string, ddl: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}
function dropColumnIfExists(table: string, column: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; type: string; notnull: number; pk: number }[];
  if (cols.some((c) => c.name === column)) {
    const remain = cols.filter((c) => c.name !== column).map((c) => c.name);
    const colDefs = remain.map((c) => {
      const def = cols.find((x) => x.name === c)!;
      const pk = def.pk ? ' PRIMARY KEY' : '';
      const notnull = def.notnull && !def.pk ? ' NOT NULL' : '';
      // 重建时去掉 NOT NULL 约束，避免旧行该列为 NULL 时插入失败（CREATE TABLE 里含 DEFAULT 也不保留）
      return `${c} ${def.type}${pk}`;
    });
    // 一次性完成：建新表 → 拷数据 → 删旧表 → 改名（数据由 SELECT 直接拷贝，不回读）
    db.exec(`
      CREATE TABLE ${table}_new (${colDefs.join(',')});
      INSERT INTO ${table}_new (${remain.join(',')}) SELECT ${remain.join(',')} FROM ${table};
      DROP TABLE ${table};
      ALTER TABLE ${table}_new RENAME TO ${table};
    `);
    console.log(`[migrate] ${table}: dropped column ${column}, rows preserved`);
  }
}
// 重建表结构。必须先关 foreign_keys：DROP TABLE 会对引用它的子表按 ON DELETE 动作逐行置 NULL/级联删除，
// 造成重启后 items 归属字段悄悄丢失；重建完成后恢复。
function rebuildTable(table: string, colDefs: string[], remain: string[], log: string) {
  const wasFk = db.pragma('foreign_keys', { simple: true }) as number;
  db.pragma('foreign_keys = OFF');
  db.exec(`
    CREATE TABLE ${table}_rebuild (${colDefs.join(',')});
    INSERT INTO ${table}_rebuild (${remain.join(',')}) SELECT ${remain.join(',')} FROM ${table};
    DROP TABLE ${table};
    ALTER TABLE ${table}_rebuild RENAME TO ${table};
  `);
  db.pragma(`foreign_keys = ${wasFk ? 'ON' : 'OFF'}`);
  console.log(log);
}
function fixCreatedAtDefault(table: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as any[];
  const col = cols.find((c) => c.name === 'created_at');
  // 已有 DEFAULT 则无需重建（避免每次重启都重建表）
  if (!col || (col.dflt_value || '').includes("'now'")) return;
  const remain = cols.map((c) => c.name);
  const colDefs = remain.map((c) => {
    const def = cols.find((x) => x.name === c)!;
    const pk = def.pk ? ' PRIMARY KEY' : '';
    const nn = def.notnull && !def.pk ? ' NOT NULL' : '';
    const dflt = c === 'created_at' ? ` DEFAULT (datetime('now','localtime'))` : '';
    return `${c} ${def.type}${pk}${nn}${dflt}`;
  });
  rebuildTable(table, colDefs, remain, `[migrate] ${table}: restored created_at DEFAULT`);
}

ensureColumn('items', 'service_id', 'service_id INTEGER REFERENCES services(id) ON DELETE CASCADE');
ensureColumn('items', 'release_id', 'release_id INTEGER REFERENCES releases(id) ON DELETE SET NULL');
ensureColumn('iterations', 'release_id', 'release_id INTEGER REFERENCES releases(id) ON DELETE SET NULL');
ensureColumn('b_versions', 'zhuan_ce_time', 'zhuan_ce_time TEXT');
// 用例执行结果字段（单据级整单执行）
ensureColumn('test_cases', 'execution_status', "execution_status TEXT NOT NULL DEFAULT 'not_executed'");
ensureColumn('test_cases', 'executed_at', 'executed_at TEXT');
ensureColumn('test_cases', 'result_json', 'result_json TEXT');
// 旧的按用例执行（配置上传）已移除，config_path 列一并清理
dropColumnIfExists('executions', 'config_path');
dropColumnIfExists('test_cases', 'config_path');
dropColumnIfExists('releases', 'service_id');
// 修复 dropColumnIfExists 曾把 created_at 的 DEFAULT 丢掉导致 INSERT 失败的问题
fixCreatedAtDefault('releases');
fixCreatedAtDefault('iterations');
fixCreatedAtDefault('b_versions');
