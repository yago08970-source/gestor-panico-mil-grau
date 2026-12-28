// Gestor Adega Pânico Mil Grau — Node sem dependências, SQLite no volume.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const ROOT = __dirname;
const PORT = process.env.PORT || 3000;
const VOLUME = process.env.RAILWAY_VOLUME_MOUNT_PATH || '';
const DB_PATH = process.env.DB_PATH || process.env.APP_DB_PATH ||
  (VOLUME ? path.join(VOLUME, 'gestor.db') : path.join(ROOT, 'gestor.db'));
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, created_at TEXT);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, category TEXT,
 price_cents INTEGER, cost_cents INTEGER, stock INTEGER, min_stock INTEGER, unit TEXT, barcode TEXT,
 photo_mime TEXT, photo_b64 TEXT, active INTEGER DEFAULT 1, created_at TEXT,
 track_stock INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS customers(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, phone TEXT, notes TEXT, active INTEGER DEFAULT 1, created_at TEXT);
CREATE TABLE IF NOT EXISTS sales(id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT, total_cents INTEGER,
 payment TEXT, customer_id INTEGER, comanda_id INTEGER, notes TEXT);
CREATE TABLE IF NOT EXISTS sale_items(id INTEGER PRIMARY KEY AUTOINCREMENT, sale_id INTEGER, product_id INTEGER,
 name TEXT, qty INTEGER, price_cents INTEGER, cost_cents INTEGER, category TEXT);
CREATE TABLE IF NOT EXISTS comandas(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, customer_id INTEGER,
 status TEXT DEFAULT 'aberta', created_at TEXT, closed_at TEXT, payment TEXT, total_cents INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS comanda_items(id INTEGER PRIMARY KEY AUTOINCREMENT, comanda_id INTEGER, product_id INTEGER,
 name TEXT, qty INTEGER, price_cents INTEGER);
CREATE TABLE IF NOT EXISTS fiado_payments(id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER,
 amount_cents INTEGER, created_at TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS stock_movements(id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER,
 type TEXT, qty INTEGER, stock_after INTEGER, created_at TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS cash_closings(id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT,
 period_start TEXT, expected_cents INTEGER, counted_cents INTEGER, diff_cents INTEGER, notes TEXT);
CREATE TABLE IF NOT EXISTS online_orders(id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT,
 customer_name TEXT, fulfillment TEXT, street TEXT, number TEXT, neighborhood TEXT,
 payment TEXT, change_for_cents INTEGER, notes TEXT, total_cents INTEGER,
 status TEXT DEFAULT 'novo', sale_id INTEGER, decided_at TEXT);
CREATE TABLE IF NOT EXISTS online_order_items(id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER,
 product_id INTEGER, name TEXT, category TEXT, qty INTEGER, price_cents INTEGER, cost_cents INTEGER);
`);
// Migração segura em banco já existente: produto sem controle de estoque.
{
  const cols = db.prepare('PRAGMA table_info(products)').all().map(c => c.name);
  if (!cols.includes('track_stock'))
    db.exec('ALTER TABLE products ADD COLUMN track_stock INTEGER DEFAULT 1');
  db.exec('UPDATE products SET track_stock=1 WHERE track_stock IS NULL');
  // Bipador: código de barras único entre produtos ativos (índice parcial).
  // Se já houver duplicado antigo, não derruba o servidor: a validação na
  // aplicação continua barrando vínculo duplicado novo.
  try {
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_products_barcode_active
      ON products(barcode) WHERE active=1 AND barcode IS NOT NULL AND TRIM(barcode)<>''`);
  } catch (e) { console.error('Índice de código de barras não criado (duplicado antigo?):', e.message); }
}
const now = () => new Date().toISOString();
const getSet = k => { const r = db.prepare('SELECT value FROM settings WHERE key=?').get(k); return r ? r.value : ''; };
const setSet = (k, v) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v ?? ''));

// Seed somente com banco vazio: redeploy nunca duplica nem apaga.
function seed() {
  const n = db.prepare('SELECT COUNT(*) c FROM products').get().c;
  if (!getSet('storeName')) {
    setSet('storeName', 'Adega Pânico Mil Grau');
    setSet('address', 'Rua Thomaz Cardoso, 445 - Boituva/SP');
    setSet('instagram', '@panico_mil_grau');
    setSet('phone', ''); setSet('ownerName', '');
  }
  if (n > 0) return;
  const seedData = JSON.parse(fs.readFileSync(path.join(ROOT, 'seed-data.json'), 'utf8'));
  const ins = db.prepare(`INSERT INTO products(name,category,price_cents,cost_cents,stock,min_stock,unit,barcode,photo_mime,photo_b64,active,created_at)
    VALUES(?,?,?,?,?,?,?,'',?,?,1,?)`);
  const mov = db.prepare('INSERT INTO stock_movements(product_id,type,qty,stock_after,created_at,notes) VALUES(?,?,?,?,?,?)');
  let brahmaId = null;
  for (const p of seedData.products) {
    const r = ins.run(p.name, p.category, p.price_cents, p.cost_cents, p.stock, p.min_stock, p.unit, p.photo_mime, p.photo_b64, now());
    mov.run(r.lastInsertRowid, 'entrada', p.stock, p.stock, now(), 'Estoque inicial migrado');
    if (p.name.startsWith('Brahma Duplo Malte')) brahmaId = r.lastInsertRowid;
  }
  // Venda já registrada no gestor anterior (estoque 95 já descontado no CSV).
  const s = db.prepare('INSERT INTO sales(created_at,total_cents,payment,customer_id,comanda_id,notes) VALUES(?,?,?,?,NULL,?)')
    .run('2026-12-09T02:17:58.228Z', 399, 'dinheiro', null, 'Venda migrada do gestor anterior');
  db.prepare('INSERT INTO sale_items(sale_id,product_id,name,qty,price_cents,cost_cents,category) VALUES(?,?,?,?,?,?,?)')
    .run(s.lastInsertRowid, brahmaId, 'Brahma Duplo Malte Lata 350ml', 1, 399, 289, 'Cerveja');
  console.log('Seed: 36 produtos migrados');
}
seed();

// Cardápio real fotografado em 2026-12-28: só preço, sem controle de estoque.
// Roda uma única vez (chave em settings); redeploy não duplica nem apaga nada.
function migrateMenu() {
  const KEY = 'menu_cardapio_2026_12_28_v1';
  if (getSet(KEY)) return;
  const menu = JSON.parse(fs.readFileSync(path.join(ROOT, 'menu-data.json'), 'utf8'));
  const seedData = JSON.parse(fs.readFileSync(path.join(ROOT, 'seed-data.json'), 'utf8'));
  db.exec('BEGIN');
  try {
    // Desativa só os 36 genéricos exatos do seed (nome+categoria), sem apagar histórico.
    const deact = db.prepare('UPDATE products SET active=0 WHERE active=1 AND name=? AND category=?');
    let deactivated = 0;
    for (const p of seedData.products) deactivated += deact.run(p.name, p.category).changes;
    const find = db.prepare('SELECT id, active FROM products WHERE name=? AND category=? ORDER BY active DESC, id ASC LIMIT 1');
    const ins = db.prepare(`INSERT INTO products(name,category,price_cents,cost_cents,stock,min_stock,unit,barcode,
      photo_mime,photo_b64,active,created_at,track_stock) VALUES(?,?,?,0,0,0,'un','','','',1,?,0)`);
    let inserted = 0;
    for (const it of menu.items) {
      const ex = find.get(it.name, it.category);
      if (ex && ex.active) continue; // já existe ativo: não duplica, não mexe no preço dela
      if (ex) { // existia desativado: reativa como item do cardápio, sem controle
        db.prepare('UPDATE products SET active=1, track_stock=0, price_cents=? WHERE id=?').run(it.price_cents, ex.id);
      } else { ins.run(it.name, it.category, it.price_cents, now()); inserted++; }
    }
    setSet(KEY, now());
    db.exec('COMMIT');
    console.log(`Cardápio 2026-12-28: ${inserted} itens inseridos sem controle de estoque, ${deactivated} genéricos desativados`);
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
migrateMenu();

// Páginas novas do cardápio (Long Necks + Cervejas, fotos de 2026-12-28): v2.
// Insere só item que ainda não existe (nome+categoria); não reativa item que a
// dona desativou, não mexe em preço, venda, fiado, comanda nem senha.
// Banco novo: a v1 acima já inseriu os 123 do menu-data.json e aqui entra 0.
// Banco de produção (v1 já aplicada): entram só os 26 novos.
function migrateMenuV2() {
  const KEY = 'menu_cardapio_2026_12_28_v2';
  if (getSet(KEY)) return;
  const menu = JSON.parse(fs.readFileSync(path.join(ROOT, 'menu-data.json'), 'utf8'));
  db.exec('BEGIN');
  try {
    const find = db.prepare('SELECT id FROM products WHERE name=? AND category=? LIMIT 1');
    const ins = db.prepare(`INSERT INTO products(name,category,price_cents,cost_cents,stock,min_stock,unit,barcode,
      photo_mime,photo_b64,active,created_at,track_stock) VALUES(?,?,?,0,0,0,'un','','','',1,?,0)`);
    let inserted = 0;
    for (const it of menu.items) {
      if (find.get(it.name, it.category)) continue; // já existe: não duplica nem altera
      ins.run(it.name, it.category, it.price_cents, now()); inserted++;
    }
    setSet(KEY, now());
    db.exec('COMMIT');
    console.log(`Cardápio v2 (Long Necks + Cervejas): ${inserted} itens inseridos sem controle de estoque`);
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
migrateMenuV2();

// Imagens dos 123 itens do cardápio (2026-12-28): foto real da marca quando
// existe, ilustração por categoria no restante (product-images.json).
// Roda uma vez (chave em settings) e só preenche produto SEM foto: nunca
// sobrescreve foto colocada manualmente, não duplica, não mexe em preço,
// venda, fiado, comanda nem senha.
function migrateMenuImages() {
  const KEY = 'menu_imagens_2026_12_28_v1';
  if (getSet(KEY)) return;
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'product-images.json'), 'utf8'));
  db.exec('BEGIN');
  try {
    const upd = db.prepare(`UPDATE products SET photo_mime=?, photo_b64=?
      WHERE name=? AND category=? AND (photo_b64 IS NULL OR photo_b64='')`);
    let filled = 0;
    for (const [key, imgKey] of Object.entries(data.items)) {
      const i = key.lastIndexOf('|');
      const img = data.images[imgKey];
      if (!img) continue;
      filled += upd.run(img.mime, img.b64, key.slice(0, i), key.slice(i + 1)).changes;
    }
    setSet(KEY, now());
    db.exec('COMMIT');
    console.log(`Imagens do cardápio: ${filled} produtos ganharam imagem`);
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
migrateMenuImages();

// Fotos originais em todos os 123 itens (2026-12-28, pedido do Yago): as
// ilustrações geradas da v1 viram foto real do produto (product-images.json
// v2, sem nenhuma ilustração). Roda uma vez (chave em settings) e substitui
// SOMENTE onde a foto atual é a ilustração gerada (image/svg+xml) ou está
// vazia: foto real/manual colocada pela dona nunca é sobrescrita, não
// duplica produto, não mexe em preço, venda, fiado, comanda, senha nem backup.
function migrateMenuImagesV2() {
  const KEY = 'menu_imagens_2026_12_28_v2';
  if (getSet(KEY)) return;
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'product-images.json'), 'utf8'));
  db.exec('BEGIN');
  try {
    const upd = db.prepare(`UPDATE products SET photo_mime=?, photo_b64=?
      WHERE name=? AND category=?
        AND (photo_b64 IS NULL OR photo_b64='' OR photo_mime='image/svg+xml')`);
    let changed = 0;
    for (const [key, imgKey] of Object.entries(data.items)) {
      const i = key.lastIndexOf('|');
      const img = data.images[imgKey];
      if (!img || img.mime === 'image/svg+xml') continue;
      changed += upd.run(img.mime, img.b64, key.slice(0, i), key.slice(i + 1)).changes;
    }
    setSet(KEY, now());
    db.exec('COMMIT');
    console.log(`Fotos originais do cardápio: ${changed} produtos atualizados`);
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
migrateMenuImagesV2();

// Correção de fotos erradas (2026-12-28, auditoria pedida pelo Yago):
// product-images.json v3 traz "replaces" só dos itens corrigidos, com o
// SHA-256 da foto antiga que NÓS colocamos. A troca só acontece se a foto
// atual for exatamente essa (hash igual), estiver vazia ou for ilustração —
// foto manual colocada pela dona tem hash diferente e nunca é sobrescrita.
// Roda uma vez (chave em settings), idempotente, sem mexer em preço, venda,
// fiado, comanda, senha nem backup. Banco novo já nasce com a foto certa
// pela v1 e aqui não muda nada.
function migrateMenuImagesV3() {
  const KEY = 'menu_imagens_2026_12_28_v3';
  if (getSet(KEY)) return;
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'product-images.json'), 'utf8'));
  const replaces = data.replaces || {};
  db.exec('BEGIN');
  try {
    const find = db.prepare('SELECT id, photo_mime, photo_b64 FROM products WHERE name=? AND category=?');
    const upd = db.prepare('UPDATE products SET photo_mime=?, photo_b64=? WHERE id=?');
    let changed = 0, preserved = 0;
    for (const [key, rep] of Object.entries(replaces)) {
      const i = key.lastIndexOf('|');
      const img = data.images[rep.image];
      if (!img) continue;
      for (const p of find.all(key.slice(0, i), key.slice(i + 1))) {
        const curHash = p.photo_b64
          ? crypto.createHash('sha256').update(p.photo_b64).digest('hex') : '';
        if (!p.photo_b64 || p.photo_mime === 'image/svg+xml' || curHash === rep.old_sha256) {
          if (p.photo_b64 !== img.b64) { upd.run(img.mime, img.b64, p.id); changed++; }
        } else preserved++; // foto manual/diferente: não toca
      }
    }
    setSet(KEY, now());
    db.exec('COMMIT');
    console.log(`Correção de fotos do cardápio: ${changed} atualizados, ${preserved} fotos manuais preservadas`);
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
migrateMenuImagesV3();

// ===== Backup automático contra perda de dados (fiado, vendas, comandas) =====
// Cópia consistente do banco inteiro (VACUUM INTO) numa pasta "backups" ao lado
// do banco — em produção, dentro do volume (/data/backups). Roda no boot, a
// cada 6h e depois de escrita importante (no máximo 1 a cada 10 min por esse
// gatilho). Falha de backup NUNCA derruba venda nem servidor: loga e segue.
// Intervalos por variável de ambiente só para teste; sem elas valem os padrões.
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(path.dirname(DB_PATH), 'backups');
const BACKUP_MAX = 30;
const BACKUP_PERIODIC_MS = Math.max(1000, +process.env.BACKUP_PERIODIC_MS || 6 * 60 * 60 * 1000);
const BACKUP_WRITE_MIN_MS = Math.max(0, process.env.BACKUP_WRITE_MIN_MS === undefined
  ? 10 * 60 * 1000 : +process.env.BACKUP_WRITE_MIN_MS || 0);
const BACKUP_RE = /^gestor-backup-\d{4}-\d{2}-\d{2}T[\d-]+Z-\d+\.db$/;
let backupCounter = 0;
let lastBackupAt = null;      // último backup automático que deu certo (ISO)
let lastWriteBackupAt = 0;    // freio do gatilho de escrita (só entre escritas)
let lastBackupError = '';

function backupStamp(d = new Date()) {
  return d.toISOString().replace(/[:.]/g, '-');
}
function listBackups() {
  try {
    return fs.readdirSync(BACKUP_DIR)
      .filter(f => BACKUP_RE.test(f))
      .map(f => { const st = fs.statSync(path.join(BACKUP_DIR, f));
        return { file: f, mtime: st.mtime, size: st.size }; })
      .sort((a, b) => b.mtime - a.mtime);
  } catch { return []; }
}
function rotateBackups() {
  for (const old of listBackups().slice(BACKUP_MAX)) {
    try { fs.unlinkSync(path.join(BACKUP_DIR, old.file)); }
    catch (e) { console.error('Backup: não consegui apagar cópia antiga', old.file, e.message); }
  }
}
// Gera cópia consistente em arquivo temporário e renomeia: nunca fica backup
// pela metade com nome final. Retorna o caminho final ou lança erro.
function makeBackupFile(dir, prefix) {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = backupStamp();
  const finalName = `${prefix}-${stamp}-${++backupCounter}.db`;
  const tmp = path.join(dir, `.tmp-${finalName}`);
  const final = path.join(dir, finalName);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    fs.renameSync(tmp, final);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
  return final;
}
function runBackup(reason) {
  try {
    // Limpa temporários órfãos de um backup interrompido (só os nossos).
    try { for (const f of fs.readdirSync(BACKUP_DIR))
      if (f.startsWith('.tmp-gestor-backup-')) fs.unlinkSync(path.join(BACKUP_DIR, f)); } catch {}
    const file = makeBackupFile(BACKUP_DIR, 'gestor-backup');
    lastBackupAt = new Date().toISOString();
    lastBackupError = '';
    rotateBackups();
    console.log(`Backup automático (${reason}): ${path.basename(file)}`);
    return file;
  } catch (e) {
    lastBackupError = e.message;
    console.error(`Backup automático (${reason}) FALHOU: ${e.message} — servidor segue normal.`);
    return null;
  }
}
// Depois de escrita importante: agenda sem travar a resposta, com freio.
function scheduleWriteBackup() {
  const t = Date.now();
  if (t - lastWriteBackupAt < BACKUP_WRITE_MIN_MS) return;
  lastWriteBackupAt = t;
  setImmediate(() => runBackup('escrita'));
}
function backupStatus() {
  const list = listBackups();
  return {
    count: list.length,
    max: BACKUP_MAX,
    lastBackupAt: lastBackupAt || (list[0] ? list[0].mtime.toISOString() : null),
    lastBackupFile: list[0] ? list[0].file : null,
    lastBackupSize: list[0] ? list[0].size : 0,
    lastError: lastBackupError || null,
    periodicHours: BACKUP_PERIODIC_MS / 3600000,
    writeThrottleMinutes: BACKUP_WRITE_MIN_MS / 60000,
  };
}
// (a) no boot, depois das migrações; (b) periódico enquanto estiver no ar.
runBackup('inicialização');
setInterval(() => runBackup('periódico'), BACKUP_PERIODIC_MS).unref();

function hashPw(pw, salt) { return crypto.scryptSync(pw, salt, 64).toString('hex'); }
function checkPw(pw) {
  const salt = getSet('pw_salt'), hash = getSet('pw_hash');
  if (!salt || !hash) return false;
  const a = Buffer.from(hashPw(pw, salt)), b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function newSession(res) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token,created_at) VALUES(?,?)').run(token, now());
  res.setHeader('Set-Cookie', `sess=${token}; HttpOnly; Path=/; Max-Age=${60*60*24*30}; SameSite=Lax`);
}
function authed(req) {
  const m = /(?:^|;\s*)sess=([a-f0-9]+)/.exec(req.headers.cookie || '');
  if (!m) return false;
  return !!db.prepare('SELECT token FROM sessions WHERE token=?').get(m[1]);
}
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function body(req) {
  return new Promise((resolve, reject) => {
    let d = '', size = 0;
    req.on('data', c => { size += c.length; if (size > 12 * 1024 * 1024) { reject(new Error('grande demais')); req.destroy(); } d += c; });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch { resolve({}); } });
    req.on('error', reject);
  });
}
const prodOut = p => ({ id:p.id, name:p.name, category:p.category, price_cents:p.price_cents, cost_cents:p.cost_cents,
  stock:p.stock, min_stock:p.min_stock, unit:p.unit, barcode:p.barcode || '',
  track_stock: p.track_stock === 0 ? 0 : 1,
  photo: p.photo_b64 ? `data:${p.photo_mime || 'image/jpeg'};base64,${p.photo_b64}` : '' });
// Bipador: normaliza e garante código único entre produtos ativos.
const normBarcode = v => String(v ?? '').trim().replace(/\s+/g, '');
function barcodeOwner(barcode, exceptId) {
  if (!barcode) return null;
  return db.prepare(`SELECT id, name FROM products
    WHERE active=1 AND TRIM(COALESCE(barcode,''))=? AND id<>? LIMIT 1`).get(barcode, exceptId || 0) || null;
}
function barcodeConflict(barcode, exceptId) {
  const owner = barcodeOwner(barcode, exceptId);
  return owner ? `Esse código já está no produto "${owner.name}". Não dá para usar o mesmo código em dois produtos.` : '';
}
function fiadoBalance(cid) {
  const d = db.prepare("SELECT COALESCE(SUM(total_cents),0) s FROM sales WHERE payment='fiado' AND customer_id=?").get(cid).s;
  const p = db.prepare('SELECT COALESCE(SUM(amount_cents),0) s FROM fiado_payments WHERE customer_id=?').get(cid).s;
  return d - p;
}
function dashboard() {
  const today = new Date(); today.setHours(0,0,0,0);
  const month = new Date(today.getFullYear(), today.getMonth(), 1);
  const sum = (from) => db.prepare('SELECT COALESCE(SUM(total_cents),0) s, COUNT(*) c FROM sales WHERE created_at>=?').get(from.toISOString());
  const all = db.prepare('SELECT COALESCE(SUM(total_cents),0) s, COUNT(*) c FROM sales').get();
  const items = db.prepare('SELECT COALESCE(SUM(qty),0) q, COALESCE(SUM((price_cents-cost_cents)*qty),0) profit FROM sale_items').get();
  // Só produto COM controle entra em itens/valor em estoque e alerta de reposição.
  const stock = db.prepare(`SELECT (SELECT COUNT(*) FROM products WHERE active=1) c,
    (SELECT COUNT(*) FROM products WHERE active=1 AND track_stock=0) noctl,
    COALESCE(SUM(stock),0) units, COALESCE(SUM(stock*price_cents),0) value
    FROM products WHERE active=1 AND track_stock=1`).get();
  const low = db.prepare('SELECT * FROM products WHERE active=1 AND track_stock=1 AND stock<=min_stock ORDER BY stock ASC LIMIT 20').all().map(prodOut);
  const open = db.prepare("SELECT COUNT(*) c FROM comandas WHERE status='aberta'").get().c;
  const newOrders = db.prepare("SELECT COUNT(*) c FROM online_orders WHERE status='novo'").get().c;
  const debtors = db.prepare('SELECT id FROM customers WHERE active=1').all().map(r => fiadoBalance(r.id)).filter(v => v > 0);
  const top = db.prepare('SELECT name, SUM(qty) qty, SUM(qty*price_cents) total FROM sale_items GROUP BY name ORDER BY qty DESC LIMIT 5').all();
  const t = sum(today), mo = sum(month);
  return { salesToday:t.s, salesTodayCount:t.c, salesMonth:mo.s, salesTotal:all.s, salesCount:all.c,
    unitsSold:items.q, profit:items.profit, margin: all.s ? Math.round(items.profit/all.s*100) : 0,
    ticket: all.c ? Math.round(all.s/all.c) : 0, products:stock.c, noStockControl:stock.noctl,
    stockUnits:stock.units, stockValue:stock.value,
    lowStock:low, openComandas:open, newOrders, fiadoPending:debtors.reduce((a,b)=>a+b,0), debtors:debtors.length, top };
}
function cashSummary() {
  const last = db.prepare('SELECT * FROM cash_closings ORDER BY id DESC LIMIT 1').get();
  const from = last ? last.created_at : '1970-01-01';
  const rows = db.prepare('SELECT payment, COALESCE(SUM(total_cents),0) s, COUNT(*) c FROM sales WHERE created_at>? GROUP BY payment').all(from);
  const fiadoPaid = db.prepare('SELECT COALESCE(SUM(amount_cents),0) s FROM fiado_payments WHERE created_at>?').get(from).s;
  const byPay = {}; let expected = fiadoPaid;
  for (const r of rows) { byPay[r.payment] = r.s; if (r.payment !== 'fiado') expected += r.s; }
  return { periodStart: last ? last.created_at : null, byPay, fiadoPaid, expected };
}
function makeSale(items, payment, customerId, comandaId, notes) {
  // items: [{product_id, qty}]
  let total = 0; const lines = [];
  for (const it of items) {
    const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(it.product_id);
    if (!p) throw new Error('Produto não encontrado');
    const qty = Math.max(1, parseInt(it.qty) || 1);
    // Sem controle de estoque: vende sempre, sem bloquear por estoque zero.
    if (p.track_stock !== 0 && p.stock < qty) throw new Error(`Estoque insuficiente: ${p.name} tem ${p.stock}`);
    total += p.price_cents * qty;
    lines.push({ p, qty });
  }
  if (!lines.length) throw new Error('Nenhum item na venda');
  if (payment === 'fiado' && !customerId) throw new Error('Escolha o cliente do fiado');
  const s = db.prepare('INSERT INTO sales(created_at,total_cents,payment,customer_id,comanda_id,notes) VALUES(?,?,?,?,?,?)')
    .run(now(), total, payment, customerId || null, comandaId || null, notes || '');
  for (const { p, qty } of lines) {
    db.prepare('INSERT INTO sale_items(sale_id,product_id,name,qty,price_cents,cost_cents,category) VALUES(?,?,?,?,?,?,?)')
      .run(s.lastInsertRowid, p.id, p.name, qty, p.price_cents, p.cost_cents, p.category);
    if (p.track_stock !== 0) { // sem controle não baixa estoque nem gera movimento
      const after = p.stock - qty;
      db.prepare('UPDATE products SET stock=? WHERE id=?').run(after, p.id);
      db.prepare('INSERT INTO stock_movements(product_id,type,qty,stock_after,created_at,notes) VALUES(?,?,?,?,?,?)')
        .run(p.id, 'saida', -qty, after, now(), 'Venda #' + s.lastInsertRowid);
    }
  }
  return { id: s.lastInsertRowid, total };
}

// ===== Pedido online interligado com o gestor (2026-12-28) =====
// O cliente monta o pedido em /pedido e toca em "Enviar pedido no WhatsApp":
// nesse clique o pedido é GRAVADO aqui (status 'novo') e o WhatsApp abre com
// a mensagem pronta. Se o cliente desistir de apertar enviar lá no WhatsApp,
// o pedido fica registrado como 'novo' mesmo assim — por isso o dono confirma
// na aba Pedidos do gestor antes de aceitar/concluir. Concluir lança a venda
// no caixa UMA única vez (idempotente pelo status/sale_id); cancelar não lança.
// Preço e total vêm SEMPRE do banco, nunca do que o navegador do cliente manda.
const ORDER_TABS = {
  'Cervejas': 'cervejas',
  'Bebidas': 'sem-alcool',
  'Combos': 'com-alcool', 'Long Neck': 'com-alcool', 'Doses': 'com-alcool',
  'Copão Gin': 'com-alcool', 'Copão Whisky': 'com-alcool',
  'Tabacaria': 'tabacaria',
  'Utilitários': 'utilitarios',
};
const tabForCategory = c => ORDER_TABS[c] || 'outros';
const ORDER_PAYMENTS = ['pix', 'dinheiro', 'cartao', 'combinar'];
const cleanText = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// Freio simples contra spam no endpoint público: 20 pedidos/10min por IP.
const orderHits = new Map();
function orderRateOk(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '?').split(',')[0].trim();
  const t = Date.now(), win = 10 * 60 * 1000;
  const hits = (orderHits.get(ip) || []).filter(x => t - x < win);
  if (hits.length >= 20) { orderHits.set(ip, hits); return false; }
  hits.push(t); orderHits.set(ip, hits);
  return true;
}

function createOnlineOrder(b) {
  const name = cleanText(b.customer_name, 80);
  if (name.length < 2) throw new Error('Preencha seu nome.');
  const fulfillment = b.fulfillment === 'retirada' ? 'retirada' : 'entrega';
  const street = cleanText(b.street, 120), number = cleanText(b.number, 20),
    neighborhood = cleanText(b.neighborhood, 80);
  if (fulfillment === 'entrega' && (!street || !number || !neighborhood))
    throw new Error('Preencha rua, número e bairro da entrega (ou escolha retirada).');
  const payment = ORDER_PAYMENTS.includes(b.payment) ? b.payment : 'combinar';
  let changeFor = null;
  if (payment === 'dinheiro' && b.change_for_cents) {
    changeFor = Math.floor(+b.change_for_cents);
    if (!(changeFor > 0) || changeFor > 1000000) throw new Error('Valor do troco inválido.');
  }
  const notes = cleanText(b.notes, 300);
  if (!Array.isArray(b.items) || !b.items.length) throw new Error('Adicione pelo menos um produto ao pedido.');
  if (b.items.length > 50) throw new Error('Pedido com itens demais.');
  // Junta duplicados e valida quantidade; preço SEMPRE do banco.
  const wanted = new Map();
  for (const it of b.items) {
    const id = Math.floor(+it.product_id), qty = Math.floor(+it.qty);
    if (!(id > 0) || !(qty >= 1) || qty > 99) throw new Error('Item do pedido inválido.');
    wanted.set(id, (wanted.get(id) || 0) + qty);
  }
  let totalQty = 0, total = 0; const lines = [];
  for (const [id, qty] of wanted) {
    if (qty > 99) throw new Error('Quantidade grande demais de um item. Chama a adega no WhatsApp.');
    const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(id);
    if (!p) throw new Error('Um produto do pedido não está mais disponível. Recarregue a página.');
    totalQty += qty; total += p.price_cents * qty;
    lines.push({ p, qty });
  }
  if (totalQty > 200) throw new Error('Pedido grande demais. Chama a adega no WhatsApp.');
  if (changeFor !== null && changeFor < total)
    throw new Error('O valor do troco precisa ser maior que o total do pedido.');
  db.exec('BEGIN');
  try {
    const r = db.prepare(`INSERT INTO online_orders(created_at,customer_name,fulfillment,street,number,
      neighborhood,payment,change_for_cents,notes,total_cents,status)
      VALUES(?,?,?,?,?,?,?,?,?,?,'novo')`)
      .run(now(), name, fulfillment,
        fulfillment === 'entrega' ? street : '', fulfillment === 'entrega' ? number : '',
        fulfillment === 'entrega' ? neighborhood : '', payment, changeFor, notes, total);
    const ins = db.prepare(`INSERT INTO online_order_items(order_id,product_id,name,category,qty,price_cents,cost_cents)
      VALUES(?,?,?,?,?,?,?)`);
    for (const { p, qty } of lines)
      ins.run(r.lastInsertRowid, p.id, p.name, p.category, qty, p.price_cents, p.cost_cents);
    db.exec('COMMIT');
    return { id: r.lastInsertRowid, total_cents: total,
      items: lines.map(({ p, qty }) => ({ name: p.name, qty, price_cents: p.price_cents })) };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function onlineOrderOut(o) {
  return { ...o,
    address: o.fulfillment === 'entrega'
      ? `${o.street}, ${o.number} - ${o.neighborhood}` : 'Retirada na adega',
    items: db.prepare('SELECT product_id,name,category,qty,price_cents FROM online_order_items WHERE order_id=? ORDER BY name').all(o.id) };
}

// Conclui o pedido lançando a venda no caixa com os preços DO PEDIDO (não os
// atuais do cardápio). Idempotente: pedido já concluído devolve a mesma venda.
function concludeOnlineOrder(id, paymentChoice) {
  db.exec('BEGIN');
  try {
    const o = db.prepare('SELECT * FROM online_orders WHERE id=?').get(id);
    if (!o) throw new Error('Pedido não encontrado.');
    if (o.status === 'concluido') { db.exec('COMMIT'); return { order: onlineOrderOut(o), sale_id: o.sale_id, already: true }; }
    if (o.status === 'cancelado') throw new Error('Pedido cancelado não pode ser concluído.');
    let payment = o.payment;
    if (payment === 'combinar') {
      if (!['pix', 'dinheiro', 'cartao'].includes(paymentChoice))
        throw new Error('O cliente combinou o pagamento no WhatsApp: escolha como ele pagou (Pix, dinheiro ou cartão).');
      payment = paymentChoice;
    }
    const items = db.prepare('SELECT * FROM online_order_items WHERE order_id=?').all(id);
    if (!items.length) throw new Error('Pedido sem itens.');
    // Estoque: só produto com controle baixa (e trava se não tiver).
    for (const it of items) {
      const p = db.prepare('SELECT * FROM products WHERE id=?').get(it.product_id);
      if (p && p.track_stock !== 0 && p.stock < it.qty)
        throw new Error(`Estoque insuficiente: ${p.name} tem ${p.stock}`);
    }
    const s = db.prepare('INSERT INTO sales(created_at,total_cents,payment,customer_id,comanda_id,notes) VALUES(?,?,?,?,NULL,?)')
      .run(now(), o.total_cents, payment, null,
        `Pedido online #${o.id} — ${o.customer_name}` +
        (o.fulfillment === 'entrega' ? ` (entrega: ${o.street}, ${o.number} - ${o.neighborhood})` : ' (retirada)'));
    for (const it of items) {
      db.prepare('INSERT INTO sale_items(sale_id,product_id,name,qty,price_cents,cost_cents,category) VALUES(?,?,?,?,?,?,?)')
        .run(s.lastInsertRowid, it.product_id, it.name, it.qty, it.price_cents, it.cost_cents, it.category);
      const p = db.prepare('SELECT * FROM products WHERE id=?').get(it.product_id);
      if (p && p.track_stock !== 0) {
        const after = p.stock - it.qty;
        db.prepare('UPDATE products SET stock=? WHERE id=?').run(after, p.id);
        db.prepare('INSERT INTO stock_movements(product_id,type,qty,stock_after,created_at,notes) VALUES(?,?,?,?,?,?)')
          .run(p.id, 'saida', -it.qty, after, now(), 'Pedido online #' + o.id);
      }
    }
    db.prepare("UPDATE online_orders SET status='concluido', sale_id=?, decided_at=? WHERE id=?")
      .run(s.lastInsertRowid, now(), id);
    const done = db.prepare('SELECT * FROM online_orders WHERE id=?').get(id);
    db.exec('COMMIT');
    return { order: onlineOrderOut(done), sale_id: s.lastInsertRowid, total_cents: o.total_cents };
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json', '.svg':'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const pth = url.pathname;
    if (pth === '/api/health') {
      const st = db.prepare(`SELECT (SELECT COUNT(*) FROM products WHERE active=1) c,
        (SELECT COUNT(*) FROM products WHERE active=1 AND track_stock=0) noctl,
        COALESCE(SUM(stock),0) u FROM products WHERE active=1 AND track_stock=1`).get();
      return send(res, 200, { ok:true, app:'gestor-panico-mil-grau', products:st.c, stockUnits:st.u,
        menuItems:st.noctl, noStockControl:st.noctl,
        passwordSet: !!getSet('pw_hash'), dbInVolume: !!VOLUME && DB_PATH.startsWith(VOLUME),
        lastBackupAt: backupStatus().lastBackupAt,
        dbFile: path.basename(DB_PATH) });
    }
    // Catálogo público do pedido online (/pedido): SOMENTE produtos ativos
    // (nome, categoria, aba, preço, foto). Nada de fiado, venda, cliente,
    // comanda, caixa, senha ou backup.
    if (pth === '/api/pedido/catalogo') {
      const rows = db.prepare('SELECT id,name,category,price_cents,photo_mime,photo_b64 FROM products WHERE active=1 ORDER BY category, name').all();
      return send(res, 200, {
        store: { name: getSet('storeName') || 'Adega Pânico Mil Grau',
          address: getSet('address') || 'Rua Thomaz Cardoso, 445 - Boituva/SP',
          instagram: getSet('instagram') || '@panico_mil_grau' },
        whatsapp: '5515991904165',
        products: rows.map(p => ({ id:p.id, name:p.name, category:p.category, tab:tabForCategory(p.category),
          price_cents:p.price_cents,
          photo: p.photo_b64 ? `data:${p.photo_mime || 'image/jpeg'};base64,${p.photo_b64}` : '' })),
      });
    }
    // Criar pedido online (público): grava no banco para aparecer na aba
    // Pedidos do gestor. Valida tudo e usa preço do banco; não devolve
    // nenhum dado do gestor, só o número e o total do próprio pedido.
    if (pth === '/api/pedido/criar' && req.method === 'POST') {
      if (!orderRateOk(req))
        return send(res, 429, { error:'Muitos pedidos seguidos. Aguarde um pouco ou chama a adega no WhatsApp.' });
      const b = await body(req);
      try {
        const order = createOnlineOrder(b);
        scheduleWriteBackup();
        return send(res, 200, { ok:true, order_id:order.id, total_cents:order.total_cents,
          items:order.items, whatsapp:'5515991904165' });
      } catch (e) { return send(res, 400, { error:e.message }); }
    }
    if (pth.startsWith('/api/')) {
      const b = req.method === 'POST' ? await body(req) : {};
      if (pth === '/api/auth/status') return send(res, 200, { passwordSet: !!getSet('pw_hash'), authed: authed(req) });
      if (pth === '/api/auth/setup' && req.method === 'POST') {
        if (getSet('pw_hash')) return send(res, 400, { error:'Senha já criada. Faça login.' });
        if (!b.password || b.password.length < 4) return send(res, 400, { error:'Crie uma senha com pelo menos 4 caracteres.' });
        const salt = crypto.randomBytes(16).toString('hex');
        setSet('pw_salt', salt); setSet('pw_hash', hashPw(b.password, salt));
        scheduleWriteBackup(); newSession(res); return send(res, 200, { ok:true });
      }
      if (pth === '/api/auth/login' && req.method === 'POST') {
        if (!checkPw(b.password || '')) return send(res, 401, { error:'Senha errada. Tente de novo.' });
        newSession(res); return send(res, 200, { ok:true });
      }
      if (!authed(req)) return send(res, 401, { error:'Faça login para continuar.' });
      if (pth === '/api/auth/logout') {
        const m = /(?:^|;\s*)sess=([a-f0-9]+)/.exec(req.headers.cookie || '');
        if (m) db.prepare('DELETE FROM sessions WHERE token=?').run(m[1]);
        res.setHeader('Set-Cookie', 'sess=; HttpOnly; Path=/; Max-Age=0');
        return send(res, 200, { ok:true });
      }
      if (pth === '/api/auth/change-password' && req.method === 'POST') {
        if (!checkPw(b.current || '')) return send(res, 401, { error:'Senha atual errada.' });
        if (!b.password || b.password.length < 4) return send(res, 400, { error:'Nova senha com pelo menos 4 caracteres.' });
        const salt = crypto.randomBytes(16).toString('hex');
        setSet('pw_salt', salt); setSet('pw_hash', hashPw(b.password, salt));
        scheduleWriteBackup(); return send(res, 200, { ok:true });
      }
      if (pth === '/api/backup/status') return send(res, 200, backupStatus());
      if (pth === '/api/backup/download') {
        // Backup completo e restaurável (.db consistente, gerado na hora).
        // Tenta guardar também na pasta de backups; se ela falhar, baixa de
        // arquivo temporário mesmo assim — o download não depende da pasta.
        let file = runBackup('download');
        let cleanup = null;
        if (!file) {
          const os = require('node:os');
          file = makeBackupFile(os.tmpdir(), 'gestor-backup-completo');
          cleanup = file;
        }
        const name = `gestor-panico-backup-completo-${backupStamp()}.db`;
        res.writeHead(200, { 'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${name}"`,
          'Content-Length': fs.statSync(file).size, 'Cache-Control': 'no-store' });
        const stream = fs.createReadStream(file);
        stream.on('error', e => { console.error('Download de backup falhou:', e.message); res.destroy(); });
        if (cleanup) res.on('close', () => { try { fs.unlinkSync(cleanup); } catch {} });
        return stream.pipe(res);
      }
      if (pth === '/api/dashboard') return send(res, 200, dashboard());
      if (pth === '/api/settings') {
        if (req.method === 'POST') {
          for (const k of ['storeName','address','phone','ownerName','instagram']) if (k in b) setSet(k, b[k]);
          scheduleWriteBackup(); return send(res, 200, { ok:true });
        }
        return send(res, 200, { storeName:getSet('storeName'), address:getSet('address'), phone:getSet('phone'),
          ownerName:getSet('ownerName'), instagram:getSet('instagram') });
      }
      // Bipador (leitor de código de barras): só logado, nada público novo.
      if (pth === '/api/products/by-barcode') {
        const code = normBarcode(b.barcode || new URL(req.url, 'http://x').searchParams.get('barcode'));
        if (!code) return send(res, 400, { error:'Bipe ou digite um código de barras.' });
        const p = db.prepare(`SELECT * FROM products
          WHERE active=1 AND TRIM(COALESCE(barcode,''))=? LIMIT 1`).get(code);
        if (!p) return send(res, 404, { error:'Código ainda não cadastrado.', barcode:code });
        return send(res, 200, { product: prodOut(p) });
      }
      if (pth === '/api/products/link-barcode' && req.method === 'POST') {
        const code = normBarcode(b.barcode);
        if (!code) return send(res, 400, { error:'Código de barras vazio.' });
        const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(b.product_id);
        if (!p) return send(res, 404, { error:'Produto não encontrado.' });
        const conflict = barcodeConflict(code, p.id);
        if (conflict) return send(res, 409, { error:conflict });
        try {
          db.prepare('UPDATE products SET barcode=? WHERE id=?').run(code, p.id);
        } catch (e) {
          return send(res, 409, { error:'Esse código já está em outro produto. Não dá para usar o mesmo código em dois produtos.' });
        }
        scheduleWriteBackup();
        const updated = db.prepare('SELECT * FROM products WHERE id=?').get(p.id);
        return send(res, 200, { ok:true, product: prodOut(updated) });
      }
      if (pth === '/api/products') {
        if (req.method === 'POST') {
          if (!b.name) return send(res, 400, { error:'Nome do produto é obrigatório.' });
          b.barcode = normBarcode(b.barcode);
          const conflict = barcodeConflict(b.barcode, b.id || 0);
          if (conflict) return send(res, 409, { error:conflict });
          let photo_b64 = '', photo_mime = '';
          if (b.photo && b.photo.includes(',')) { photo_mime = /data:([^;]+)/.exec(b.photo)[1]; photo_b64 = b.photo.split(',')[1]; }
          if (b.id) {
            const cur = db.prepare('SELECT * FROM products WHERE id=?').get(b.id);
            if (!cur) return send(res, 404, { error:'Produto não encontrado.' });
            const track = b.track_stock === undefined ? (cur.track_stock === 0 ? 0 : 1) : (b.track_stock ? 1 : 0);
            db.prepare(`UPDATE products SET name=?,category=?,price_cents=?,cost_cents=?,stock=?,min_stock=?,unit=?,barcode=?,
              photo_mime=?,photo_b64=?,track_stock=? WHERE id=?`).run(b.name, b.category||'Geral', b.price_cents|0, b.cost_cents|0,
              b.stock|0, b.min_stock|0, b.unit||'un', b.barcode||'',
              photo_b64 ? photo_mime : cur.photo_mime, photo_b64 || cur.photo_b64, track, b.id);
            if (track && (b.stock|0) !== cur.stock)
              db.prepare('INSERT INTO stock_movements(product_id,type,qty,stock_after,created_at,notes) VALUES(?,?,?,?,?,?)')
                .run(b.id,'contagem',(b.stock|0)-cur.stock,b.stock|0,now(),'Edição do produto');
            scheduleWriteBackup(); return send(res, 200, { ok:true, id:b.id });
          }
          const track = b.track_stock === undefined ? 1 : (b.track_stock ? 1 : 0);
          const r = db.prepare(`INSERT INTO products(name,category,price_cents,cost_cents,stock,min_stock,unit,barcode,photo_mime,photo_b64,active,created_at,track_stock)
            VALUES(?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(b.name, b.category||'Geral', b.price_cents|0, b.cost_cents|0, b.stock|0,
            b.min_stock|0, b.unit||'un', b.barcode||'', photo_mime, photo_b64, now(), track);
          if (track)
            db.prepare('INSERT INTO stock_movements(product_id,type,qty,stock_after,created_at,notes) VALUES(?,?,?,?,?,?)')
              .run(r.lastInsertRowid,'entrada',b.stock|0,b.stock|0,now(),'Cadastro do produto');
          scheduleWriteBackup(); return send(res, 200, { ok:true, id:r.lastInsertRowid });
        }
        const rows = db.prepare('SELECT * FROM products WHERE active=1 ORDER BY category, name').all();
        return send(res, 200, { products: rows.map(prodOut), categories:[...new Set(rows.map(r=>r.category))] });
      }
      if (pth === '/api/products/delete' && req.method === 'POST') {
        db.prepare('UPDATE products SET active=0 WHERE id=?').run(b.id);
        scheduleWriteBackup(); return send(res, 200, { ok:true });
      }
      if (pth === '/api/stock/adjust' && req.method === 'POST') {
        const p = db.prepare('SELECT * FROM products WHERE id=?').get(b.id);
        if (!p) return send(res, 404, { error:'Produto não encontrado.' });
        if (p.track_stock === 0) return send(res, 400, { error:'Produto sem controle de estoque. Ative o controle no cadastro para ajustar.' });
        let after;
        if (b.type === 'contagem') after = Math.max(0, b.qty|0);
        else if (b.type === 'entrada') after = p.stock + Math.abs(b.qty|0);
        else after = Math.max(0, p.stock - Math.abs(b.qty|0));
        db.prepare('UPDATE products SET stock=? WHERE id=?').run(after, b.id);
        db.prepare('INSERT INTO stock_movements(product_id,type,qty,stock_after,created_at,notes) VALUES(?,?,?,?,?,?)')
          .run(b.id, b.type, after - p.stock, after, now(), b.notes || '');
        scheduleWriteBackup(); return send(res, 200, { ok:true, stock:after });
      }
      if (pth === '/api/movements') {
        const rows = db.prepare(`SELECT m.*, p.name FROM stock_movements m LEFT JOIN products p ON p.id=m.product_id
          ORDER BY m.id DESC LIMIT 50`).all();
        return send(res, 200, { movements: rows });
      }
      if (pth === '/api/sales') {
        if (req.method === 'POST') {
          try { const sale = makeSale(b.items||[], b.payment||'dinheiro', b.customer_id, null, b.notes); scheduleWriteBackup(); return send(res, 200, { ok:true, ...sale }); }
          catch (e) { return send(res, 400, { error:e.message }); }
        }
        const sales = db.prepare(`SELECT s.*, c.name customer_name FROM sales s LEFT JOIN customers c ON c.id=s.customer_id
          ORDER BY s.id DESC LIMIT 100`).all();
        for (const s of sales) s.items = db.prepare('SELECT * FROM sale_items WHERE sale_id=?').all(s.id);
        return send(res, 200, { sales });
      }
      if (pth === '/api/sales/delete' && req.method === 'POST') {
        const items = db.prepare('SELECT * FROM sale_items WHERE sale_id=?').all(b.id);
        for (const it of items) {
          const p = db.prepare('SELECT * FROM products WHERE id=?').get(it.product_id);
          if (p && p.track_stock !== 0) { const after = p.stock + it.qty;
            db.prepare('UPDATE products SET stock=? WHERE id=?').run(after, p.id);
            db.prepare('INSERT INTO stock_movements(product_id,type,qty,stock_after,created_at,notes) VALUES(?,?,?,?,?,?)')
              .run(p.id,'entrada',it.qty,after,now(),'Cancelamento da venda #' + b.id); }
        }
        db.prepare('DELETE FROM sale_items WHERE sale_id=?').run(b.id);
        db.prepare('DELETE FROM sales WHERE id=?').run(b.id);
        scheduleWriteBackup(); return send(res, 200, { ok:true });
      }
      if (pth === '/api/customers') {
        if (req.method === 'POST') {
          if (!b.name) return send(res, 400, { error:'Nome do cliente é obrigatório.' });
          if (b.id) { db.prepare('UPDATE customers SET name=?,phone=?,notes=? WHERE id=?').run(b.name,b.phone||'',b.notes||'',b.id);
            scheduleWriteBackup(); return send(res, 200, { ok:true, id:b.id }); }
          const r = db.prepare('INSERT INTO customers(name,phone,notes,active,created_at) VALUES(?,?,?,1,?)')
            .run(b.name, b.phone||'', b.notes||'', now());
          scheduleWriteBackup(); return send(res, 200, { ok:true, id:r.lastInsertRowid });
        }
        const rows = db.prepare('SELECT * FROM customers WHERE active=1 ORDER BY name').all()
          .map(c => ({ ...c, balance: fiadoBalance(c.id) }));
        return send(res, 200, { customers: rows });
      }
      if (pth === '/api/customers/detail') {
        const id = +url.searchParams.get('id');
        const c = db.prepare('SELECT * FROM customers WHERE id=?').get(id);
        if (!c) return send(res, 404, { error:'Cliente não encontrado.' });
        const sales = db.prepare("SELECT * FROM sales WHERE customer_id=? AND payment='fiado' ORDER BY id DESC").all(id);
        for (const s of sales) s.items = db.prepare('SELECT * FROM sale_items WHERE sale_id=?').all(s.id);
        const payments = db.prepare('SELECT * FROM fiado_payments WHERE customer_id=? ORDER BY id DESC').all(id);
        return send(res, 200, { customer:{ ...c, balance: fiadoBalance(id) }, sales, payments });
      }
      if (pth === '/api/fiado/payment' && req.method === 'POST') {
        if (!b.customer_id || !(b.amount_cents > 0)) return send(res, 400, { error:'Informe cliente e valor.' });
        db.prepare('INSERT INTO fiado_payments(customer_id,amount_cents,created_at,notes) VALUES(?,?,?,?)')
          .run(b.customer_id, b.amount_cents|0, now(), b.notes||'');
        scheduleWriteBackup(); return send(res, 200, { ok:true, balance: fiadoBalance(b.customer_id) });
      }
      if (pth === '/api/comandas') {
        if (req.method === 'POST') {
          if (!b.name) return send(res, 400, { error:'Nome da comanda é obrigatório.' });
          const r = db.prepare("INSERT INTO comandas(name,customer_id,status,created_at) VALUES(?,?,'aberta',?)")
            .run(b.name, b.customer_id||null, now());
          scheduleWriteBackup(); return send(res, 200, { ok:true, id:r.lastInsertRowid });
        }
        const rows = db.prepare(`SELECT c.*, cu.name customer_name FROM comandas c
          LEFT JOIN customers cu ON cu.id=c.customer_id ORDER BY (c.status='aberta') DESC, c.id DESC LIMIT 50`).all();
        for (const c of rows) {
          c.items = db.prepare('SELECT * FROM comanda_items WHERE comanda_id=?').all(c.id);
          c.total = c.items.reduce((a,i)=>a+i.qty*i.price_cents,0);
        }
        return send(res, 200, { comandas: rows });
      }
      if (pth === '/api/comandas/item' && req.method === 'POST') {
        const c = db.prepare("SELECT * FROM comandas WHERE id=? AND status='aberta'").get(b.comanda_id);
        const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(b.product_id);
        if (!c || !p) return send(res, 404, { error:'Comanda ou produto não encontrado.' });
        const ex = db.prepare('SELECT * FROM comanda_items WHERE comanda_id=? AND product_id=?').get(b.comanda_id, b.product_id);
        if (ex) db.prepare('UPDATE comanda_items SET qty=qty+? WHERE id=?').run(Math.max(1,b.qty|0||1), ex.id);
        else db.prepare('INSERT INTO comanda_items(comanda_id,product_id,name,qty,price_cents) VALUES(?,?,?,?,?)')
          .run(b.comanda_id, p.id, p.name, Math.max(1,b.qty|0||1), p.price_cents);
        scheduleWriteBackup(); return send(res, 200, { ok:true });
      }
      if (pth === '/api/comandas/item-remove' && req.method === 'POST') {
        db.prepare('DELETE FROM comanda_items WHERE id=?').run(b.id);
        scheduleWriteBackup(); return send(res, 200, { ok:true });
      }
      if (pth === '/api/comandas/close' && req.method === 'POST') {
        const c = db.prepare("SELECT * FROM comandas WHERE id=? AND status='aberta'").get(b.id);
        if (!c) return send(res, 404, { error:'Comanda não encontrada ou já fechada.' });
        const items = db.prepare('SELECT * FROM comanda_items WHERE comanda_id=?').all(b.id);
        if (!items.length) return send(res, 400, { error:'Comanda sem itens.' });
        try {
          const sale = makeSale(items.map(i=>({product_id:i.product_id,qty:i.qty})),
            b.payment||'dinheiro', b.customer_id || c.customer_id, c.id, 'Comanda ' + c.name);
          db.prepare("UPDATE comandas SET status='fechada', closed_at=?, payment=?, total_cents=? WHERE id=?")
            .run(now(), b.payment||'dinheiro', sale.total, c.id);
          scheduleWriteBackup(); return send(res, 200, { ok:true, total:sale.total });
        } catch (e) { return send(res, 400, { error:e.message }); }
      }
      if (pth === '/api/comandas/cancel' && req.method === 'POST') {
        db.prepare("UPDATE comandas SET status='cancelada', closed_at=? WHERE id=? AND status='aberta'").run(now(), b.id);
        scheduleWriteBackup(); return send(res, 200, { ok:true });
      }
      // Pedidos online no gestor (só logado): listar, aceitar, concluir
      // (lança no caixa uma vez só) e cancelar (não lança nada).
      if (pth === '/api/online-orders/count') {
        const c = db.prepare("SELECT COUNT(*) c FROM online_orders WHERE status='novo'").get().c;
        return send(res, 200, { newOrders: c });
      }
      if (pth === '/api/online-orders') {
        const rows = db.prepare(`SELECT * FROM online_orders
          ORDER BY (status='novo') DESC, (status='aceito') DESC, id DESC LIMIT 100`).all();
        const counts = {};
        for (const r of db.prepare('SELECT status, COUNT(*) c FROM online_orders GROUP BY status').all())
          counts[r.status] = r.c;
        return send(res, 200, { orders: rows.map(onlineOrderOut), counts });
      }
      if (pth === '/api/online-orders/status' && req.method === 'POST') {
        const id = Math.floor(+b.id);
        const o = db.prepare('SELECT * FROM online_orders WHERE id=?').get(id);
        if (!o) return send(res, 404, { error:'Pedido não encontrado.' });
        try {
          if (b.action === 'aceitar') {
            if (o.status === 'concluido' || o.status === 'cancelado')
              return send(res, 400, { error:'Esse pedido já foi encerrado.' });
            db.prepare("UPDATE online_orders SET status='aceito' WHERE id=?").run(id);
          } else if (b.action === 'cancelar') {
            if (o.status === 'concluido')
              return send(res, 400, { error:'Pedido já concluído e lançado no caixa. Para desfazer, cancele a venda em Mais → Vendas recentes.' });
            db.prepare("UPDATE online_orders SET status='cancelado', decided_at=? WHERE id=?").run(now(), id);
          } else if (b.action === 'concluir') {
            const r = concludeOnlineOrder(id, b.payment);
            scheduleWriteBackup();
            return send(res, 200, { ok:true, order:r.order, sale_id:r.sale_id, already:!!r.already });
          } else return send(res, 400, { error:'Ação inválida.' });
          scheduleWriteBackup();
          const updated = db.prepare('SELECT * FROM online_orders WHERE id=?').get(id);
          return send(res, 200, { ok:true, order: onlineOrderOut(updated) });
        } catch (e) { return send(res, 400, { error:e.message }); }
      }
      if (pth === '/api/report') {
        const days = Math.min(90, Math.max(1, +url.searchParams.get('days') || 7));
        const from = new Date(); from.setHours(0,0,0,0); from.setDate(from.getDate()-days+1);
        const sales = db.prepare('SELECT * FROM sales WHERE created_at>=? ORDER BY created_at').all(from.toISOString());
        const byDay = {};
        for (let i=0;i<days;i++){ const d=new Date(from); d.setDate(d.getDate()+i);
          byDay[d.toISOString().slice(0,10)] = 0; }
        const byPay = {};
        for (const s of sales) { const k=s.created_at.slice(0,10); if (k in byDay) byDay[k]+=s.total_cents;
          byPay[s.payment]=(byPay[s.payment]||0)+s.total_cents; }
        const byCat = db.prepare(`SELECT category, SUM(qty*price_cents) total, SUM(qty) qty FROM sale_items
          WHERE sale_id IN (SELECT id FROM sales WHERE created_at>=?) GROUP BY category ORDER BY total DESC`).all(from.toISOString());
        const topProfit = db.prepare(`SELECT name, SUM(qty) qty, SUM(qty*(price_cents-cost_cents)) profit, SUM(qty*price_cents) total
          FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE created_at>=?)
          GROUP BY name ORDER BY profit DESC LIMIT 10`).all(from.toISOString());
        const total = sales.reduce((a,s)=>a+s.total_cents,0);
        const profit = topProfit.reduce((a,r)=>a+r.profit,0);
        return send(res, 200, { days, total, count:sales.length, ticket:sales.length?Math.round(total/sales.length):0,
          profit, margin: total?Math.round(profit/total*100):0, byDay, byPay, byCat, topProfit });
      }
      if (pth === '/api/cash') return send(res, 200, cashSummary());
      if (pth === '/api/cash/close' && req.method === 'POST') {
        const cs = cashSummary();
        const counted = b.counted_cents|0;
        const r = db.prepare('INSERT INTO cash_closings(created_at,period_start,expected_cents,counted_cents,diff_cents,notes) VALUES(?,?,?,?,?,?)')
          .run(now(), cs.periodStart, cs.expected, counted, counted - cs.expected, b.notes||'');
        scheduleWriteBackup(); return send(res, 200, { ok:true, id:r.lastInsertRowid, expected:cs.expected, diff:counted-cs.expected });
      }
      if (pth === '/api/cash/closings')
        return send(res, 200, { closings: db.prepare('SELECT * FROM cash_closings ORDER BY id DESC LIMIT 30').all() });
      if (pth === '/api/export') {
        const products = db.prepare('SELECT id,name,category,price_cents,cost_cents,stock,min_stock,unit,track_stock FROM products WHERE active=1 ORDER BY name').all();
        const sales = db.prepare('SELECT * FROM sales ORDER BY id').all();
        for (const s of sales) s.items = db.prepare('SELECT name,qty,price_cents FROM sale_items WHERE sale_id=?').all(s.id);
        const customers = db.prepare('SELECT * FROM customers WHERE active=1 ORDER BY name').all()
          .map(c=>({ id:c.id, name:c.name, phone:c.phone, balance:fiadoBalance(c.id) }));
        return send(res, 200, { products, sales, customers });
      }
      return send(res, 404, { error:'Rota não encontrada.' });
    }
    // estáticos
    let file = pth === '/' ? '/index.html' : pth === '/pedido' ? '/pedido.html' : pth;
    const full = path.join(ROOT, 'public', path.normalize(file).replace(/^(\.\.[/\\])+/, ''));
    if (!full.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404, {'Content-Type':'text/plain; charset=utf-8'}); return res.end('Não encontrado');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream',
      'Cache-Control': (file === '/index.html' || file === '/pedido.html') ? 'no-cache' : 'public, max-age=3600' });
    fs.createReadStream(full).pipe(res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error:'Erro no servidor. Tente de novo.' });
  }
});
server.listen(PORT, '0.0.0.0', () => console.log(`Gestor Pânico Mil Grau na porta ${PORT} — banco ${DB_PATH} (volume: ${VOLUME || 'local'})`));
