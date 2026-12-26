import {openEncryptedDatabase} from './encrypted-db.mjs';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {randomBytes,scryptSync} from 'node:crypto';

const userSchema=`CREATE TABLE users (
 id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, salt TEXT NOT NULL,
 ledger_id INTEGER NOT NULL REFERENCES ledgers(id), seat INTEGER NOT NULL CHECK(seat IN (1,2)),
 email TEXT UNIQUE COLLATE NOCASE, email_enabled INTEGER NOT NULL DEFAULT 1 CHECK(email_enabled IN (0,1)),
 UNIQUE(ledger_id,seat));`;
export function openDatabase(dir) {
 mkdirSync(dir,{recursive:true});
 const db=openEncryptedDatabase(path.join(dir,'calendar.sqlite'));
 db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
 const existing=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get();
 const legacy=existing&&!db.prepare('PRAGMA table_info(users)').all().some(c=>c.name==='ledger_id');
 if(legacy) {
  const backup=path.join(dir,`before-v1.3-${Date.now()}.sqlite`);
  db.prepare('VACUUM INTO ?').run(backup);
  db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
  try {
   db.exec('CREATE TABLE ledgers(id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE);');
   db.prepare('INSERT INTO ledgers(id,code) VALUES(1,?)').run(randomBytes(12).toString('hex').toUpperCase());
   db.exec(userSchema.replace('CREATE TABLE users','CREATE TABLE users_v3'));
   db.exec(`INSERT INTO users_v3(id,name,hash,salt,ledger_id,seat) SELECT id,name,hash,salt,1,id FROM users;
    DROP TABLE users; ALTER TABLE users_v3 RENAME TO users;
    ALTER TABLE memories ADD COLUMN ledger_id INTEGER REFERENCES ledgers(id);
    UPDATE memories SET ledger_id=1;`);
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}finally{db.exec('PRAGMA foreign_keys=ON');}
 }
 db.exec('CREATE TABLE IF NOT EXISTS ledgers(id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE);');
 if(!existing)db.exec(userSchema);
 db.exec(`
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id),expires INTEGER);
 CREATE TABLE IF NOT EXISTS memories(id INTEGER PRIMARY KEY,day TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,author INTEGER REFERENCES users(id),updated INTEGER NOT NULL,ledger_id INTEGER NOT NULL REFERENCES ledgers(id));
 CREATE TABLE IF NOT EXISTS photos(id TEXT PRIMARY KEY,memory_id INTEGER REFERENCES memories(id) ON DELETE CASCADE,mime TEXT NOT NULL,data BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS attempts(key TEXT PRIMARY KEY,count INTEGER NOT NULL,until INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS verification(email TEXT NOT NULL,purpose TEXT NOT NULL,owner INTEGER NOT NULL DEFAULT 0,digest TEXT NOT NULL,nonce TEXT NOT NULL,expires INTEGER NOT NULL,tries INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(email,purpose,owner));
 CREATE TABLE IF NOT EXISTS reminders(id INTEGER PRIMARY KEY,ledger_id INTEGER NOT NULL REFERENCES ledgers(id),creator INTEGER REFERENCES users(id),title TEXT NOT NULL,base_day TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('solar','lunar')),month INTEGER NOT NULL,day INTEGER NOT NULL,enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)));
 CREATE TABLE IF NOT EXISTS deliveries(reminder_id INTEGER REFERENCES reminders(id) ON DELETE CASCADE,user_id INTEGER REFERENCES users(id),day TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,retry_at INTEGER NOT NULL DEFAULT 0,error TEXT,PRIMARY KEY(reminder_id,user_id,day));
 CREATE INDEX IF NOT EXISTS memories_ledger_day ON memories(ledger_id,day);
 CREATE TRIGGER IF NOT EXISTS immutable_membership BEFORE UPDATE OF ledger_id,seat ON users BEGIN SELECT RAISE(ABORT,'membership is permanent'); END;
 CREATE TRIGGER IF NOT EXISTS memory_same_ledger_insert BEFORE INSERT ON memories WHEN NEW.ledger_id IS NULL OR NEW.ledger_id != (SELECT ledger_id FROM users WHERE id=NEW.author) BEGIN SELECT RAISE(ABORT,'invalid ledger'); END;
 CREATE TRIGGER IF NOT EXISTS memory_same_ledger_update BEFORE UPDATE OF ledger_id,author ON memories WHEN NEW.ledger_id IS NULL OR NEW.ledger_id != (SELECT ledger_id FROM users WHERE id=NEW.author) BEGIN SELECT RAISE(ABORT,'invalid ledger'); END;
 PRAGMA user_version=3;`);
 // Additive migration: retain original memory text and assign existing photos to its author.
 db.exec('BEGIN IMMEDIATE');
 try {
  if(!db.prepare('PRAGMA table_info(reminders)').all().some(c=>c.name==='recipient_id'))db.exec('ALTER TABLE reminders ADD COLUMN recipient_id INTEGER REFERENCES users(id)');
  if(!db.prepare('PRAGMA table_info(reminders)').all().some(c=>c.name==='private_owner'))db.exec('ALTER TABLE reminders ADD COLUMN private_owner INTEGER REFERENCES users(id)');
  if(!db.prepare('PRAGMA table_info(photos)').all().some(c=>c.name==='author')){
   db.exec('ALTER TABLE photos ADD COLUMN author INTEGER REFERENCES users(id); UPDATE photos SET author=(SELECT author FROM memories WHERE memories.id=photos.memory_id)');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS perspectives(memory_id INTEGER NOT NULL REFERENCES memories(id) ON DELETE CASCADE,author INTEGER NOT NULL REFERENCES users(id),body TEXT NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(memory_id,author));
   INSERT OR IGNORE INTO perspectives(memory_id,author,body,updated) SELECT id,author,body,updated FROM memories;
   PRAGMA user_version=4;`);
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
 db.exec('CREATE TABLE IF NOT EXISTS thumbnails(photo_id TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,data BLOB NOT NULL,mime TEXT NOT NULL)');
 db.exec('CREATE TABLE IF NOT EXISTS memory_attachments(id TEXT PRIMARY KEY,memory_id INTEGER NOT NULL REFERENCES memories(id) ON DELETE CASCADE,author INTEGER NOT NULL REFERENCES users(id),name TEXT NOT NULL,kind TEXT NOT NULL,mime TEXT NOT NULL,data BLOB NOT NULL)');
 for(const [name,type] of [['delete_at','INTEGER'],['delete_kind','TEXT']])if(!db.prepare('PRAGMA table_info(ledgers)').all().some(c=>c.name===name))db.exec(`ALTER TABLE ledgers ADD COLUMN ${name} ${type}`);
 for(const [name,type] of [['avatar','TEXT'],['avatar_data','BLOB']])if(!db.prepare('PRAGMA table_info(users)').all().some(c=>c.name===name))db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
 db.exec(`CREATE TABLE IF NOT EXISTS ledger_confirmations(id TEXT PRIMARY KEY,ledger_id INTEGER UNIQUE REFERENCES ledgers(id) ON DELETE CASCADE,purpose TEXT NOT NULL,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS ledger_votes(request_id TEXT REFERENCES ledger_confirmations(id) ON DELETE CASCADE,user_id INTEGER REFERENCES users(id),email TEXT NOT NULL,nonce TEXT NOT NULL,digest TEXT NOT NULL,tries INTEGER NOT NULL DEFAULT 0,approved INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(request_id,user_id));
 PRAGMA secure_delete=ON;`);
 db.exec(`CREATE TABLE IF NOT EXISTS memo_categories(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,UNIQUE(user_id,name));
 CREATE TABLE IF NOT EXISTS memo_notes(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,body TEXT NOT NULL,category_id INTEGER REFERENCES memo_categories(id));
 CREATE INDEX IF NOT EXISTS memo_notes_user ON memo_notes(user_id);
 CREATE TABLE IF NOT EXISTS memo_images(id INTEGER PRIMARY KEY,note_id INTEGER NOT NULL REFERENCES memo_notes(id) ON DELETE CASCADE,data BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS memo_summaries(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,content TEXT NOT NULL);`);
 db.exec('CREATE TABLE IF NOT EXISTS memo_ai_categories(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,PRIMARY KEY(user_id,name))');
 db.exec(`CREATE TABLE IF NOT EXISTS agreements(id INTEGER PRIMARY KEY,ledger_id INTEGER NOT NULL REFERENCES ledgers(id) ON DELETE CASCADE,creator INTEGER NOT NULL REFERENCES users(id),title TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',planned_day TEXT,completed_day TEXT,completed_by INTEGER REFERENCES users(id),created INTEGER NOT NULL,updated INTEGER NOT NULL);CREATE INDEX IF NOT EXISTS agreements_ledger ON agreements(ledger_id);`);
 for(const [name,type] of [['warm_line',"TEXT NOT NULL DEFAULT ''"],['warm_source',"TEXT NOT NULL DEFAULT ''"],['warm_error',"TEXT NOT NULL DEFAULT ''"]])if(!db.prepare('PRAGMA table_info(agreements)').all().some(c=>c.name===name))db.exec(`ALTER TABLE agreements ADD COLUMN ${name} ${type}`);
 db.exec('CREATE TABLE IF NOT EXISTS memo_display_order(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,content TEXT NOT NULL)');
 for(const [name,type] of [['day','TEXT'],['title',"TEXT NOT NULL DEFAULT ''"]])if(!db.prepare('PRAGMA table_info(memo_notes)').all().some(c=>c.name===name))db.exec(`ALTER TABLE memo_notes ADD COLUMN ${name} ${type}`);
 // The owner confirmed the date of these previously undated originals.
 db.prepare("UPDATE memo_notes SET day='2026-10-07' WHERE day IS NULL OR day=''").run();
 if(!db.prepare('PRAGMA table_info(memo_notes)').all().some(c=>c.name==='ai_category')){
  db.exec('ALTER TABLE memo_notes ADD COLUMN ai_category TEXT');
  db.transaction(()=>{for(const row of db.prepare('SELECT user_id,content FROM memo_summaries').all())for(const item of JSON.parse(row.content)){db.prepare('INSERT OR IGNORE INTO memo_ai_categories(user_id,name) VALUES(?,?)').run(row.user_id,item.category);db.prepare('UPDATE memo_notes SET ai_category=? WHERE id=? AND user_id=? AND category_id IS NULL').run(item.category,item.id,row.user_id);}})();
 }
 db.exec(`CREATE TABLE IF NOT EXISTS chat_messages(id INTEGER PRIMARY KEY,ledger_id INTEGER NOT NULL REFERENCES ledgers(id),sender INTEGER NOT NULL REFERENCES users(id),kind TEXT NOT NULL CHECK(kind IN ('text','image','audio')),text TEXT NOT NULL DEFAULT '',data BLOB,mime TEXT,created INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS chat_ledger_id ON chat_messages(ledger_id,id);`);
 if(!db.prepare('PRAGMA table_info(chat_messages)').all().some(c=>c.name==='retracted_at'))db.exec('ALTER TABLE chat_messages ADD COLUMN retracted_at INTEGER');
 db.exec(`CREATE TABLE IF NOT EXISTS memory_chat_messages(id TEXT PRIMARY KEY,memory_id INTEGER NOT NULL REFERENCES memories(id) ON DELETE CASCADE,position INTEGER NOT NULL,sender INTEGER NOT NULL REFERENCES users(id),sender_name TEXT NOT NULL,kind TEXT NOT NULL,text TEXT NOT NULL,data BLOB,mime TEXT,created INTEGER NOT NULL,UNIQUE(memory_id,position));`);
 if(!db.prepare('PRAGMA table_info(memory_chat_messages)').all().some(c=>c.name==='source_message'))db.exec('ALTER TABLE memory_chat_messages ADD COLUMN source_message INTEGER');
 db.exec(`CREATE INDEX IF NOT EXISTS photos_memory_author ON photos(memory_id,author);
 CREATE INDEX IF NOT EXISTS attachments_memory_author ON memory_attachments(memory_id,author);
 CREATE TABLE IF NOT EXISTS memoir_transcripts(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attachment TEXT REFERENCES memory_attachments(id) ON DELETE CASCADE,
  saved_message TEXT REFERENCES memory_chat_messages(id) ON DELETE CASCADE,
  text TEXT NOT NULL, CHECK ((attachment IS NULL) <> (saved_message IS NULL)),
  UNIQUE(user_id,attachment), UNIQUE(user_id,saved_message))`);
 for(const table of ['chat_messages','memory_chat_messages'])if(!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name==='duration'))db.exec(`ALTER TABLE ${table} ADD COLUMN duration REAL`);
 db.exec(`CREATE TABLE IF NOT EXISTS memory_replies(id INTEGER PRIMARY KEY,memory_id INTEGER NOT NULL REFERENCES memories(id) ON DELETE CASCADE,author INTEGER NOT NULL REFERENCES users(id),body TEXT NOT NULL,created INTEGER NOT NULL);CREATE INDEX IF NOT EXISTS memory_replies_memory_author ON memory_replies(memory_id,author);`);
 db.exec('CREATE TABLE IF NOT EXISTS chat_reads(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,through_id INTEGER NOT NULL DEFAULT 0)');
 db.exec(`CREATE TABLE IF NOT EXISTS widget_notes(id INTEGER PRIMARY KEY AUTOINCREMENT,ledger_id INTEGER NOT NULL REFERENCES ledgers(id) ON DELETE CASCADE,sender INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,recipient INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,text TEXT NOT NULL,created INTEGER NOT NULL,read_at INTEGER);
 CREATE INDEX IF NOT EXISTS widget_notes_recipient ON widget_notes(ledger_id,recipient,read_at,created);
 CREATE TABLE IF NOT EXISTS widget_settings(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,reminder_id INTEGER REFERENCES reminders(id) ON DELETE SET NULL);`);
 for(const [name,type] of [['custom_day','TEXT'],['title',"TEXT NOT NULL DEFAULT ''"]])if(!db.prepare('PRAGMA table_info(widget_settings)').all().some(c=>c.name===name))db.exec(`ALTER TABLE widget_settings ADD COLUMN ${name} ${type}`);
 db.exec(`CREATE TABLE IF NOT EXISTS stickers(id TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,title TEXT NOT NULL,tags TEXT NOT NULL DEFAULT '',hash TEXT NOT NULL,data BLOB NOT NULL,mime TEXT NOT NULL,source TEXT NOT NULL DEFAULT 'upload',created INTEGER NOT NULL,UNIQUE(user_id,hash));
 CREATE TABLE IF NOT EXISTS sticker_search_usage(provider TEXT NOT NULL,month TEXT NOT NULL,used INTEGER NOT NULL DEFAULT 0,exhausted INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(provider,month));
 CREATE TABLE IF NOT EXISTS sticker_search_results(id TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,url TEXT NOT NULL,preview TEXT NOT NULL,title TEXT NOT NULL,provider TEXT NOT NULL,expires INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS sticker_results_expiry ON sticker_search_results(expires);`);
 for(const table of ['chat_messages','memory_chat_messages'])if(!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name==='sticker'))db.exec(`ALTER TABLE ${table} ADD COLUMN sticker INTEGER NOT NULL DEFAULT 0`);
 db.exec(`CREATE TABLE IF NOT EXISTS notification_events(id INTEGER PRIMARY KEY AUTOINCREMENT,ledger_id INTEGER NOT NULL REFERENCES ledgers(id) ON DELETE CASCADE,sender INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL,object_id INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS notification_events_ledger ON notification_events(ledger_id,id);
 CREATE TRIGGER IF NOT EXISTS notification_chat_insert AFTER INSERT ON chat_messages BEGIN INSERT INTO notification_events(ledger_id,sender,kind,object_id) VALUES(NEW.ledger_id,NEW.sender,'chat',NEW.id); END;
 CREATE TRIGGER IF NOT EXISTS notification_memory_insert AFTER INSERT ON memories BEGIN INSERT INTO notification_events(ledger_id,sender,kind,object_id) VALUES(NEW.ledger_id,NEW.author,'memory',NEW.id); END;`);
 // Optional bootstrap for an explicitly configured private installation or isolated preview.
 if(!db.prepare('SELECT id FROM users LIMIT 1').get() && process.env.USER1_NAME) {
  for(const n of [1,2])if(!process.env[`USER${n}_NAME`]||String(process.env[`USER${n}_PASSWORD`]||'').length<12)throw Error('预设账号须配置两组不同用户名及至少12位密码');
  db.exec('BEGIN IMMEDIATE');
  try {
   const id=Number(db.prepare('INSERT INTO ledgers(code) VALUES(?)').run(randomBytes(12).toString('hex').toUpperCase()).lastInsertRowid);
   for(const seat of [1,2]){const salt=randomBytes(16).toString('hex');db.prepare('INSERT INTO users(name,hash,salt,ledger_id,seat) VALUES(?,?,?,?,?)').run(process.env[`USER${seat}_NAME`],scryptSync(process.env[`USER${seat}_PASSWORD`],salt,64).toString('hex'),salt,id,seat);}
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
 }
 if(db.prepare('PRAGMA foreign_key_check').all().length)throw Error('数据库外键检查失败');
 return db;
}
