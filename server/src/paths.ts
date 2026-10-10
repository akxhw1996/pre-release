import path from 'path';

// data 目录：数据库中所有文件路径均相对它存储（统一正斜杠），迁移目录/换机器后仍有效
export const DATA_DIR = path.join(__dirname, '..', 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
// 验证数据脚本目录：<service_id>_<release_id>/init_data.sql
export const VERIFICATION_DIR = path.join(DATA_DIR, 'verification');

// 绝对路径 → 库中相对路径
export const toRel = (p: string) => path.relative(DATA_DIR, p).replace(/\\/g, '/');

// 库中路径 → 绝对路径
export const toAbs = (p: string) => path.join(DATA_DIR, p);
