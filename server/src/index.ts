import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import db from './db';
import { enqueue } from './runner';
import { UPLOAD_DIR, VERIFICATION_DIR, toRel, toAbs } from './paths';

const app = express();
app.use(cors());
app.use(express.json());

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(VERIFICATION_DIR, { recursive: true });

// busboy 解析 multipart 头时按 latin1 切分字节，非 ASCII 文件名会乱码，这里还原为 UTF-8
const fixFilename = (name: string) =>
  /^[\x00-\xff]*$/.test(name) ? Buffer.from(name, 'latin1').toString('utf8') : name;

const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (_req, file, cb) => {
    const ext = path.extname(fixFilename(file.originalname));
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  },
});
const upload = multer({ storage });

// ---------- 服务 / 微服务 ----------
app.get('/api/services', (_req, res) => {
  const services = db.prepare('SELECT * FROM services ORDER BY id DESC').all() as any[];
  const micro = db.prepare('SELECT * FROM micro_services').all() as any[];
  res.json(services.map((s) => ({ ...s, microServices: micro.filter((m) => m.service_id === s.id) })));
});

app.post('/api/services', (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'name required' });
  const info = db.prepare('INSERT INTO services(name) VALUES (?)').run(name);
  res.json(db.prepare('SELECT * FROM services WHERE id=?').get(info.lastInsertRowid));
});

app.delete('/api/services/:id', (req, res) => {
  // 级联删除：服务下所有微服务、验证数据脚本文件一并删除（表行由外键级联）
  db.prepare('DELETE FROM micro_services WHERE service_id=?').run(req.params.id);
  const vs = db.prepare('SELECT filepath FROM verification_scripts WHERE service_id=?').all(req.params.id) as any[];
  for (const v of vs) { try { fs.unlinkSync(toAbs(v.filepath)); } catch { /* ignore */ } }
  db.prepare('DELETE FROM services WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

app.patch('/api/services/:id', (req, res) => {
  const { name } = req.body;
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'name required' });
  db.prepare('UPDATE services SET name=? WHERE id=?').run(name, req.params.id);
  res.json(db.prepare('SELECT * FROM services WHERE id=?').get(req.params.id));
});

// ---------- 验证数据脚本（服务+版本 维度，执行用例的基础数据） ----------
// 一个 服务+版本 最多一个脚本；文件统一保存为 init_data.sql，重新上传即覆盖
const verificationFile = (serviceId: string | number, releaseId: string | number) =>
  path.join(VERIFICATION_DIR, `${serviceId}_${releaseId}`, 'init_data.sql');

app.post('/api/verification-scripts', upload.single('file'), (req, res) => {
  // multipart 字段在 body，URL 参数在 query；两者都接受
  const service_id = req.body.service_id ?? req.query.service_id;
  const release_id = req.body.release_id ?? req.query.release_id;
  const svc = db.prepare('SELECT * FROM services WHERE id=?').get(service_id) as any;
  const rel = db.prepare('SELECT * FROM releases WHERE id=?').get(release_id) as any;
  if (!svc || !rel) return res.status(400).json({ error: 'service_id / release_id 无效' });
  if (!req.file) return res.status(400).json({ error: 'file required' });
  if (!/\.sql$/i.test(req.file.originalname)) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: '仅支持 .sql 脚本文件' });
  }
  const dir = path.join(VERIFICATION_DIR, `${service_id}_${release_id}`);
  const target = verificationFile(service_id, release_id);
  // 同目录已有脚本（重新上传）先删除，再落新文件
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  fs.mkdirSync(dir, { recursive: true });
  fs.renameSync(req.file.path, target);
  // upsert：同 服务+版本 只保留最新一条记录
  const upsert = db.prepare(`
    INSERT INTO verification_scripts(service_id,release_id,filename,filepath) VALUES (?,?,?,?)
    ON CONFLICT(service_id,release_id) DO UPDATE SET filename=excluded.filename, filepath=excluded.filepath,
      uploaded_at=datetime('now','localtime')`);
  upsert.run(service_id, release_id, fixFilename(req.file.originalname), toRel(target));
  res.json(db.prepare('SELECT * FROM verification_scripts WHERE service_id=? AND release_id=?').get(service_id, release_id));
});

app.get('/api/verification-scripts', (req, res) => {
  const { service_id, release_id } = req.query;
  if (!service_id || !release_id) return res.status(400).json({ error: 'service_id / release_id required' });
  res.json(db.prepare('SELECT * FROM verification_scripts WHERE service_id=? AND release_id=?').get(service_id, release_id) ?? null);
});

app.get('/api/verification-scripts/content', (req, res) => {
  const { service_id, release_id } = req.query;
  const vs = db.prepare('SELECT * FROM verification_scripts WHERE service_id=? AND release_id=?').get(service_id, release_id) as any;
  if (!vs) return res.status(404).json({ error: 'not found' });
  try {
    res.type('text/plain').send(fs.readFileSync(toAbs(vs.filepath), 'utf-8'));
  } catch {
    res.status(410).json({ error: '脚本文件已丢失，请重新上传' });
  }
});

app.delete('/api/verification-scripts', (req, res) => {
  const { service_id, release_id } = req.query;
  const vs = db.prepare('SELECT * FROM verification_scripts WHERE service_id=? AND release_id=?').get(service_id, release_id) as any;
  if (vs) {
    try { fs.rmSync(path.dirname(toAbs(vs.filepath)), { recursive: true, force: true }); } catch { /* ignore */ }
    db.prepare('DELETE FROM verification_scripts WHERE id=?').run(vs.id);
  }
  res.json({ ok: true });
});

// ---------- 微服务 ----------
app.post('/api/services/:id/micro-services', (req, res) => {
  const { name, repo_url } = req.body;
  if (!name || !repo_url) return res.status(400).json({ error: 'name & repo_url required' });
  const info = db.prepare('INSERT INTO micro_services(service_id,name,repo_url) VALUES (?,?,?)')
    .run(req.params.id, name, repo_url);
  res.json(db.prepare('SELECT * FROM micro_services WHERE id=?').get(info.lastInsertRowid));
});

app.delete('/api/micro-services/:id', (req, res) => {
  db.prepare('DELETE FROM micro_services WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

app.patch('/api/micro-services/:id', (req, res) => {
  const { name, repo_url } = req.body;
  if (name !== undefined && !String(name).trim()) return res.status(400).json({ error: 'name 不能为空' });
  if (repo_url !== undefined && !String(repo_url).trim()) return res.status(400).json({ error: 'repo_url 不能为空' });
  const ms = db.prepare('SELECT * FROM micro_services WHERE id=?').get(req.params.id) as any;
  if (!ms) return res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE micro_services SET name=?, repo_url=? WHERE id=?')
    .run(name ?? ms.name, repo_url ?? ms.repo_url, req.params.id);
  res.json(db.prepare('SELECT * FROM micro_services WHERE id=?').get(req.params.id));
});

// ---------- 版本（全局时间轴，不隶属服务；迭代挂在版本下） ----------
app.get('/api/releases', (_req, res) => {
  const releases = db.prepare('SELECT * FROM releases ORDER BY name').all() as any[];
  const its = db.prepare('SELECT * FROM iterations ORDER BY start_date, code').all() as any[];
  const bvs = db.prepare('SELECT * FROM b_versions ORDER BY id').all() as any[];
  res.json(releases.map((r) => ({
    ...r,
    iterations: its.filter((it) => it.release_id === r.id)
      .map((it) => ({ ...it, bVersions: bvs.filter((bv) => bv.iteration_id === it.id) })),
  })));
});

app.post('/api/releases', (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'name required' });
  const info = db.prepare('INSERT INTO releases(name) VALUES (?)').run(name);
  res.json(db.prepare('SELECT * FROM releases WHERE id=?').get(info.lastInsertRowid));
});

app.patch('/api/releases/:id', (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'name required' });
  db.prepare('UPDATE releases SET name=? WHERE id=?').run(name, req.params.id);
  res.json(db.prepare('SELECT * FROM releases WHERE id=?').get(req.params.id));
});

app.delete('/api/releases/:id', (req, res) => {
  // 级联删除：版本下所有迭代及其B版本一并删除；相关需求/问题单一并删除（用例、执行记录由外键级联）
  const its = db.prepare('SELECT id FROM iterations WHERE release_id=?').all(req.params.id) as any[];
  const bvIds = its.flatMap((it) => (db.prepare('SELECT id FROM b_versions WHERE iteration_id=?').all(it.id) as any[]).map((v) => v.id));
  // 清理挂在删除对象上的用例文件
  const cases = db.prepare(
    `SELECT tc.filepath FROM test_cases tc
     JOIN items i ON i.id = tc.item_id
     WHERE i.release_id = ? OR i.iteration_id IN (${its.map(() => '?').join(',') || 'NULL'})
        OR i.b_version_id IN (${bvIds.map(() => '?').join(',') || 'NULL'})`
  ).all(req.params.id, ...its.map((i) => i.id), ...bvIds) as any[];
  for (const c of cases) { try { fs.unlinkSync(toAbs(c.filepath)); } catch { /* ignore */ } }
  // 清理该版本的验证数据脚本文件（verification_scripts 行由外键级联删除）
  const vss = db.prepare('SELECT filepath FROM verification_scripts WHERE release_id=?').all(req.params.id) as any[];
  for (const v of vss) { try { fs.rmSync(path.dirname(toAbs(v.filepath)), { recursive: true, force: true }); } catch { /* ignore */ } }
  db.prepare(
    `DELETE FROM items WHERE release_id = ?
       OR iteration_id IN (${its.map(() => '?').join(',') || 'NULL'})
       OR b_version_id IN (${bvIds.map(() => '?').join(',') || 'NULL'})`
  ).run(req.params.id, ...its.map((i) => i.id), ...bvIds);
  for (const it of its) {
    db.prepare('DELETE FROM b_versions WHERE iteration_id=?').run(it.id);
  }
  db.prepare('DELETE FROM iterations WHERE release_id=?').run(req.params.id);
  db.prepare('DELETE FROM releases WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- 迭代 / B版本 ----------
app.get('/api/iterations', (req, res) => {
  const { release_id } = req.query;
  const iterations = (release_id
    ? db.prepare('SELECT * FROM iterations WHERE release_id=? ORDER BY id DESC').all(release_id)
    : db.prepare('SELECT * FROM iterations ORDER BY id DESC').all()) as any[];
  const versions = db.prepare('SELECT * FROM b_versions').all() as any[];
  res.json(iterations.map((it) => ({ ...it, bVersions: versions.filter((v) => v.iteration_id === it.id) })));
});

app.post('/api/releases/:id/iterations', (req, res) => {
  const { code, start_date, end_date } = req.body;
  if (!code || !start_date || !end_date) return res.status(400).json({ error: 'code/start_date/end_date required' });
  const info = db.prepare('INSERT INTO iterations(release_id,code,start_date,end_date) VALUES (?,?,?,?)')
    .run(req.params.id, code, start_date, end_date);
  res.json(db.prepare('SELECT * FROM iterations WHERE id=?').get(info.lastInsertRowid));
});

app.delete('/api/iterations/:id', (req, res) => {
  // 级联删除：迭代下所有B版本一并删除；相关需求/问题单一并删除（用例、执行记录由外键级联）
  const bvs = db.prepare('SELECT id FROM b_versions WHERE iteration_id=?').all(req.params.id) as any[];
  const bvIds = bvs.map((v) => v.id);
  const cases = db.prepare(
    `SELECT tc.filepath FROM test_cases tc
     JOIN items i ON i.id = tc.item_id
     WHERE i.iteration_id = ? OR i.b_version_id IN (${bvIds.map(() => '?').join(',') || 'NULL'})`
  ).all(req.params.id, ...bvIds) as any[];
  for (const c of cases) { try { fs.unlinkSync(toAbs(c.filepath)); } catch { /* ignore */ } }
  db.prepare(
    `DELETE FROM items WHERE iteration_id = ? OR b_version_id IN (${bvIds.map(() => '?').join(',') || 'NULL'})`
  ).run(req.params.id, ...bvIds);
  db.prepare('DELETE FROM b_versions WHERE iteration_id=?').run(req.params.id);
  db.prepare('DELETE FROM iterations WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

app.patch('/api/iterations/:id', (req, res) => {
  const { code, start_date, end_date } = req.body;
  if (code !== undefined && !code.trim()) return res.status(400).json({ error: 'code 不能为空' });
  const it = db.prepare('SELECT * FROM iterations WHERE id=?').get(req.params.id) as any;
  if (!it) return res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE iterations SET code=?, start_date=?, end_date=? WHERE id=?')
    .run(code ?? it.code, start_date ?? it.start_date, end_date ?? it.end_date, req.params.id);
  res.json(db.prepare('SELECT * FROM iterations WHERE id=?').get(req.params.id));
});

app.post('/api/iterations/:id/b-versions', (req, res) => {
  const { version, zhuan_ce_time } = req.body;
  if (!version) return res.status(400).json({ error: 'version required' });
  if (!zhuan_ce_time) return res.status(400).json({ error: 'zhuan_ce_time required' });
  const info = db.prepare('INSERT INTO b_versions(iteration_id,version,zhuan_ce_time) VALUES (?,?,?)')
    .run(req.params.id, version, zhuan_ce_time || null);
  res.json(db.prepare('SELECT * FROM b_versions WHERE id=?').get(info.lastInsertRowid));
});

app.delete('/api/b-versions/:id', (req, res) => {
  // 级联删除：挂在该B版本上的需求/问题单一并删除（用例、执行记录由外键级联）
  const cases = db.prepare(
    `SELECT tc.filepath FROM test_cases tc JOIN items i ON i.id = tc.item_id WHERE i.b_version_id = ?`
  ).all(req.params.id) as any[];
  for (const c of cases) { try { fs.unlinkSync(toAbs(c.filepath)); } catch { /* ignore */ } }
  db.prepare('DELETE FROM items WHERE b_version_id=?').run(req.params.id);
  db.prepare('DELETE FROM b_versions WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

app.patch('/api/b-versions/:id', (req, res) => {
  const { version, zhuan_ce_time } = req.body;
  if (version !== undefined && !String(version).trim()) return res.status(400).json({ error: 'version 不能为空' });
  const bv = db.prepare('SELECT * FROM b_versions WHERE id=?').get(req.params.id) as any;
  if (!bv) return res.status(404).json({ error: 'not found' });
  if (zhuan_ce_time !== undefined && !zhuan_ce_time) return res.status(400).json({ error: '转测时间不能为空' });
  db.prepare('UPDATE b_versions SET version=?, zhuan_ce_time=? WHERE id=?')
    .run(version !== undefined ? version : bv.version,
      zhuan_ce_time !== undefined ? (zhuan_ce_time || null) : bv.zhuan_ce_time,
      req.params.id);
  res.json(db.prepare('SELECT * FROM b_versions WHERE id=?').get(req.params.id));
});

// ---------- 需求/问题单 items ----------
const zhuanCeStatusText: Record<string, string> = {
  not_started: '未转测', in_progress: '转测中', done: '转测完成', rejected: '已打回',
};

app.get('/api/items', (req, res) => {
  const { type, service_id, release_id, page, page_size, code, description, iteration_id, b_version_id } = req.query;
  const conds: string[] = [];
  const params: Record<string, unknown> = {};
  if (type) { conds.push('i.type = @type'); params.type = type as string; }
  if (service_id) { conds.push('i.service_id = @service_id'); params.service_id = Number(service_id); }
  if (release_id) { conds.push('i.release_id = @release_id'); params.release_id = Number(release_id); }
  // 筛选：标题模糊匹配，单号/迭代/B版本精确匹配
  if (code) { conds.push('i.code = @code'); params.code = code as string; }
  if (description) { conds.push('i.description LIKE @description'); params.description = `%${description}%`; }
  if (iteration_id) { conds.push('i.iteration_id = @iteration_id'); params.iteration_id = Number(iteration_id); }
  if (b_version_id) { conds.push('i.b_version_id = @b_version_id'); params.b_version_id = Number(b_version_id); }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const baseSql = `
    SELECT i.*,
      s.name AS service_name,
      r.name AS release_name,
      it.code AS iteration_code,
      bv.version AS b_version,
      (SELECT COUNT(*) FROM test_cases tc WHERE tc.item_id = i.id) AS case_count,
      (SELECT COUNT(*) FROM test_cases tc WHERE tc.item_id = i.id AND tc.execution_status='passed') AS approved_count
    FROM items i
    LEFT JOIN services s ON s.id = i.service_id
    LEFT JOIN releases r ON r.id = i.release_id
    LEFT JOIN iterations it ON it.id = i.iteration_id
    LEFT JOIN b_versions bv ON bv.id = i.b_version_id
    ${where}`;
  const mapRow = (r: any) => ({ ...r, zhuan_ce_status_text: zhuanCeStatusText[r.zhuan_ce_status] });

  // 传 page 时返回 { total, rows } 分页结构；不传则维持原数组结构（时间线页在用）
  if (page !== undefined) {
    const size = Math.min(Math.max(Number(page_size) || 10, 1), 100);
    const num = Math.max(Number(page) || 1, 1);
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM items i ${where}`).get(params) as any).n;
    const rows = db.prepare(`${baseSql} ORDER BY i.id DESC LIMIT @limit OFFSET @offset`)
      .all({ ...params, limit: size, offset: (num - 1) * size }) as any[];
    res.json({ total, rows: rows.map(mapRow) });
    return;
  }
  const rows = db.prepare(`${baseSql} ORDER BY i.id DESC`).all(params) as any[];
  res.json(rows.map(mapRow));
});

app.post('/api/items', (req, res) => {
  const { type, code, description, service_id, release_id, iteration_id, b_version_id } = req.body;
  if (!['demand', 'bug'].includes(type)) return res.status(400).json({ error: 'type must be demand|bug' });
  if (!code) return res.status(400).json({ error: 'code required' });
  if (!description || !description.trim()) return res.status(400).json({ error: '标题必填' });
  if (!service_id) return res.status(400).json({ error: 'service_id required' });
  if (!release_id) return res.status(400).json({ error: 'release_id required' });
  // 迭代与B版本均为可选；选了迭代则校验归属链
  if (iteration_id) {
    const it = db.prepare('SELECT * FROM iterations WHERE id=? AND release_id=?').get(iteration_id, release_id);
    if (!it) return res.status(400).json({ error: '迭代不属于所选版本' });
  }
  if (b_version_id) {
    const relOfBv = db.prepare(
      `SELECT 1 FROM b_versions bv JOIN iterations it ON it.id = bv.iteration_id
       WHERE bv.id=? AND it.release_id=?`
    ).get(b_version_id, release_id);
    if (!relOfBv) return res.status(400).json({ error: 'b_version 不属于所选版本' });
  }
  const info = db.prepare(
    `INSERT INTO items(type,code,description,service_id,release_id,iteration_id,b_version_id) VALUES (?,?,?,?,?,?,?)`
  ).run(type, code, description || '', service_id, release_id, iteration_id || null, b_version_id || null);
  res.json(db.prepare('SELECT * FROM items WHERE id=?').get(info.lastInsertRowid));
});

app.patch('/api/items/:id', (req, res) => {
  const { b_version_id, description, code, release_id, iteration_id } = req.body as {
    b_version_id?: number | null; description?: string; code?: string; release_id?: number; iteration_id?: number;
  };
  const item = db.prepare('SELECT * FROM items WHERE id=?').get(req.params.id) as any;
  if (!item) return res.status(404).json({ error: 'not found' });

  // 换版本时校验新版本下的迭代；B版本只需属于该版本（允许不属于单据所在迭代）
  const targetRelease = release_id ?? item.release_id;
  const targetIteration = iteration_id ?? item.iteration_id;
  if (iteration_id !== undefined && iteration_id !== null) {
    const it = db.prepare('SELECT * FROM iterations WHERE id=? AND release_id=?').get(iteration_id, targetRelease);
    if (!it) return res.status(400).json({ error: '迭代不属于所选版本' });
  }
  if (b_version_id !== undefined && b_version_id !== null) {
    const relOfBv = db.prepare(
      `SELECT 1 FROM b_versions bv JOIN iterations it ON it.id = bv.iteration_id
       WHERE bv.id=? AND it.release_id=?`
    ).get(b_version_id, targetRelease);
    if (!relOfBv) return res.status(400).json({ error: 'b_version 不属于该单据所在版本' });
  }
  if (b_version_id !== undefined) {
    db.prepare('UPDATE items SET b_version_id=? WHERE id=?').run(b_version_id, req.params.id);
  }
  if (release_id !== undefined) {
    db.prepare('UPDATE items SET release_id=? WHERE id=?').run(release_id, req.params.id);
  }
  if (iteration_id !== undefined) {
    db.prepare('UPDATE items SET iteration_id=? WHERE id=?').run(iteration_id, req.params.id);
  }
  if (code !== undefined) {
    if (!code.trim()) return res.status(400).json({ error: 'code 不能为空' });
    db.prepare('UPDATE items SET code=? WHERE id=?').run(code, req.params.id);
  }
  if (description !== undefined) {
    if (!description.trim()) return res.status(400).json({ error: '标题必填' });
    db.prepare('UPDATE items SET description=? WHERE id=?').run(description, req.params.id);
  }
  res.json(db.prepare('SELECT * FROM items WHERE id=?').get(req.params.id));
});

app.delete('/api/items/:id', (req, res) => {
  // 级联删除：单据下的用例及执行记录一并删除（用例文件同步清理）
  const cases = db.prepare('SELECT filepath FROM test_cases WHERE item_id=?').all(req.params.id) as any[];
  for (const c of cases) { try { fs.unlinkSync(toAbs(c.filepath)); } catch { /* ignore */ } }
  db.prepare('DELETE FROM test_cases WHERE item_id=?').run(req.params.id);
  db.prepare('DELETE FROM items WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// 转测
app.post('/api/items/:id/zhuan-ce', (req, res) => {
  const item = db.prepare('SELECT * FROM items WHERE id=?').get(req.params.id) as any;
  if (!item) return res.status(404).json({ error: 'not found' });
  if (!item.b_version_id) return res.status(400).json({ error: '未关联 B 版本，无法转测' });
  const pending = db.prepare(
    `SELECT COUNT(*) AS n FROM test_cases WHERE item_id=? AND execution_status != 'passed'`
  ).get(item.id) as any;
  if (pending.n > 0) return res.status(400).json({ error: '存在未执行通过的用例（或尚未上传用例），无法转测' });
  db.prepare(`UPDATE items SET zhuan_ce_status='in_progress' WHERE id=?`).run(item.id);
  res.json(db.prepare('SELECT * FROM items WHERE id=?').get(item.id));
});

app.post('/api/items/:id/zhuan-ce/finish', (_req, res) => {
  db.prepare(`UPDATE items SET zhuan_ce_status='done' WHERE id=?`).run(_req.params.id);
  res.json(db.prepare('SELECT * FROM items WHERE id=?').get(_req.params.id));
});

app.post('/api/items/:id/zhuan-ce/reject', (_req, res) => {
  db.prepare(`UPDATE items SET zhuan_ce_status='rejected' WHERE id=?`).run(_req.params.id);
  res.json(db.prepare('SELECT * FROM items WHERE id=?').get(_req.params.id));
});

// ---------- 用例 ----------
app.get('/api/items/:id/test-cases', (req, res) => {
  res.json(db.prepare('SELECT * FROM test_cases WHERE item_id=? ORDER BY id DESC').all(req.params.id));
});

// 查看用例 YAML 内容
app.get('/api/test-cases/:id/content', (req, res) => {
  const tc = db.prepare('SELECT * FROM test_cases WHERE id=?').get(req.params.id) as any;
  if (!tc) return res.status(404).json({ error: 'not found' });
  try {
    res.type('text/plain').send(fs.readFileSync(toAbs(tc.filepath), 'utf-8'));
  } catch (e) {
    res.status(410).json({ error: '用例文件已丢失（可能被移动或删除）' });
  }
});

app.post('/api/items/:id/test-cases', upload.single('file'), (req, res) => {
  const item = db.prepare('SELECT * FROM items WHERE id=?').get(req.params.id) as any;
  if (!item) return res.status(404).json({ error: 'not found' });
  if (!req.file) return res.status(400).json({ error: 'file required' });
  const info = db.prepare(
    `INSERT INTO test_cases(item_id,filename,filepath) VALUES (?,?,?)`
  ).run(item.id, fixFilename(req.file.originalname), toRel(req.file.path));
  res.json(db.prepare('SELECT * FROM test_cases WHERE id=?').get(info.lastInsertRowid));
});

app.post('/api/test-cases/:id/review', (req, res) => {
  const { action } = req.body; // 'approve' | 'reject'
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: 'action must be approve|reject' });
  db.prepare(`UPDATE test_cases SET review_status=? WHERE id=?`)
    .run(action === 'approve' ? 'approved' : 'rejected', req.params.id);
  res.json(db.prepare('SELECT * FROM test_cases WHERE id=?').get(req.params.id));
});

app.delete('/api/test-cases/:id', (req, res) => {
  const tc = db.prepare('SELECT * FROM test_cases WHERE id=?').get(req.params.id) as any;
  if (tc) { try { fs.unlinkSync(toAbs(tc.filepath)); } catch { /* ignore */ } }
  db.prepare('DELETE FROM test_cases WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- 执行 ----------
// Python 解释器与执行脚本路径（替换真实脚本时改 RUNNER_PATH 即可）
const PYTHON = process.env.PYTHON_PATH || 'C:\\Users\\xihaowei\\AppData\\Local\\Programs\\Python\\Python312\\python.exe';
const RUNNER_PATH = path.join(__dirname, '..', '..', 'scripts', 'mock_runner.py');

// 单据级执行：该单据下所有用例逐个执行（并发1队列）。环境信息仅本次内存传递，不落库。
app.post('/api/items/:id/execute', (req, res) => {
  const item = db.prepare('SELECT * FROM items WHERE id=?').get(req.params.id) as any;
  if (!item) return res.status(404).json({ error: 'not found' });
  const { ip, username, password, ssh_port } = req.body ?? {};
  if (!ip || !username || !password || !ssh_port) {
    return res.status(400).json({ error: '执行环境参数不完整（需要 ip/username/password/ssh_port）' });
  }
  const cases = db.prepare('SELECT * FROM test_cases WHERE item_id=?').all(item.id) as any[];
  if (cases.length === 0) return res.status(400).json({ error: '该单据下暂无用例' });
  // 前置：当前 服务+版本 必须已关联验证数据脚本（执行的基础数据）
  const vs = db.prepare('SELECT * FROM verification_scripts WHERE service_id=? AND release_id=?')
    .get(item.service_id, item.release_id) as any;
  if (!vs) return res.status(400).json({ error: '当前服务+版本尚未上传验证数据脚本（init_data.sql），无法执行' });
  // 评审前置：仅执行评审通过的用例
  const toRun = cases.filter((tc) => tc.review_status === 'approved');
  if (toRun.length === 0) return res.status(400).json({ error: '没有评审通过的用例，请先完成评审' });
  // 防重复执行：该单据下已有排队/执行中的用例时拒绝
  const busy = db.prepare(
    `SELECT COUNT(*) AS n FROM executions e JOIN test_cases tc ON tc.id=e.case_id
     WHERE tc.item_id=? AND e.status IN ('queued','running')`
  ).get(item.id) as any;
  if (busy.n > 0) return res.status(409).json({ error: '该单据存在执行中的用例，请等待完成后再执行' });

  const target = { ip: String(ip), username: String(username), password: String(password), ssh_port: Number(ssh_port) };
  const executionIds: number[] = [];
  for (const tc of toRun) {
    const resultPath = toAbs(tc.filepath).replace(/\.ya?ml$/i, '.result.json');
    const info = db.prepare(
      `INSERT INTO executions(case_id,result_path) VALUES (?,?)`
    ).run(tc.id, toRel(resultPath));
    db.prepare(`UPDATE test_cases SET execution_status='running', result_json=NULL WHERE id=?`).run(tc.id);
    enqueue({
      executionId: Number(info.lastInsertRowid),
      caseId: tc.id,
      casePath: toAbs(tc.filepath),
      resultPath,
      target,
      db,
      runnerPath: RUNNER_PATH,
      pythonPath: PYTHON,
    });
    executionIds.push(Number(info.lastInsertRowid));
  }
  res.json({ ok: true, execution_ids: executionIds, case_count: toRun.length });
});

app.get('/api/executions', (req, res) => {
  const ids = (req.query.ids as string | undefined)?.split(',').filter(Boolean).map(Number);
  const rows = db.prepare(`
    SELECT e.*, tc.filename AS case_filename, i.code AS item_code, i.type AS item_type
    FROM executions e
    JOIN test_cases tc ON tc.id = e.case_id
    JOIN items i ON i.id = tc.item_id
    ORDER BY e.id DESC
  `).all() as any[];
  res.json(ids ? rows.filter((r) => ids.includes(r.id)) : rows);
});

app.get('/api/executions/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM executions WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not found' });
  res.json(row);
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`[zhuance-server] listening on http://localhost:${PORT}`));
