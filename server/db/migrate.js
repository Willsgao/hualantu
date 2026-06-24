const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_PATH = path.join(__dirname, '..', 'data', 'hualantu.db');

function migrate() {
  // Ensure data directory exists
  const dataDir = path.dirname(DB_PATH);
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf-8');
  db.exec(schema);

  // ─── 兼容性迁移：为已有表添加新列 ───
  const patchColumns = [
    { table: 'blueprints', col: 'keywords', type: 'TEXT' },
    { table: 'blueprints', col: 'tags', type: 'TEXT' },
  ];
  for (const { table, col, type } of patchColumns) {
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
      console.log(`  ➕ Added column ${table}.${col}`);
    } catch (e) {
      // 列已存在时忽略
      if (!e.message.includes('duplicate column')) {
        console.warn(`  ⚠️  Migration warning for ${table}.${col}: ${e.message}`);
      }
    }
  }

  console.log('✅ Database migrated successfully');
  console.log(`   Path: ${DB_PATH}`);
  db.close();
}

// Allow direct execution
if (require.main === module) {
  migrate();
}

module.exports = { migrate, DB_PATH };
