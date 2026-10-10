import { ChildProcess, spawn } from 'child_process';
import type Database from 'better-sqlite3';
import { toRel } from './paths';

// 执行队列：并发 1，逐个跑 Python 脚本
type Job = {
  executionId: number;
  caseId: number;
  casePath: string;
  resultPath: string;
  target: { ip: string; username: string; password: string; ssh_port: number };
  db: Database.Database;
  runnerPath: string;
  pythonPath: string;
};

const queue: Job[] = [];
let running = false;
let currentProc: ChildProcess | null = null;

export function enqueue(job: Job) {
  queue.push(job);
  pump();
}

export function hasQueuedOrRunning(caseId: number) {
  return queue.some((j) => j.caseId === caseId);
}

function pump() {
  if (running || queue.length === 0) return;
  running = true;
  const job = queue.shift()!;
  runJob(job).finally(() => {
    running = false;
    pump();
  });
}

function runJob(job: Job) {
  const { db, executionId } = job;
  return new Promise<void>((resolve) => {
    const proc = spawn(job.pythonPath, [
      job.runnerPath,
      job.casePath,
      job.resultPath,
      job.target.ip,
      job.target.username,
      job.target.password,
      String(job.target.ssh_port),
    ], { windowsHide: true });
    currentProc = proc;

    db.prepare(
      `UPDATE executions SET status='running', started_at=datetime('now','localtime') WHERE id=?`
    ).run(executionId);

    let stdout = '';
    let stderr = '';
    proc.stdout?.on('data', (d) => (stdout += d));
    proc.stderr?.on('data', (d) => (stderr += d));

    proc.on('error', (err) => {
      // python 不存在等启动失败
      const log = `[spawn error] ${err.message}\nstdout:\n${stdout}\nstderr:\n${stderr}`;
      db.prepare(
        `UPDATE executions SET status='failed', finished_at=datetime('now','localtime'), log_text=?, result_json=? WHERE id=?`
      ).run(log, JSON.stringify({ summary: { total: 0, passed: 0, failed: 0 }, error: err.message }), executionId);
      db.prepare(
        `UPDATE test_cases SET execution_status='failed', executed_at=datetime('now','localtime'), result_json=? WHERE id=?`
      ).run(JSON.stringify({ summary: { total: 0, passed: 0, failed: 0 }, error: err.message }), job.caseId);
      currentProc = null;
      resolve();
    });

    proc.on('close', (code) => {
      let resultJson: string | null = null;
      try {
        if (fs.existsSync(job.resultPath)) resultJson = fs.readFileSync(job.resultPath, 'utf-8');
      } catch { /* ignore */ }
      const log = `exit code: ${code}\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}`;
      const status = code === 0 ? 'success' : 'failed';
      db.prepare(
        `UPDATE executions SET status=?, finished_at=datetime('now','localtime'), log_text=?, result_json=?, result_path=? WHERE id=?`
      ).run(status, log, resultJson, toRel(job.resultPath), executionId);
      // 同步写回用例：执行时间 + 结果报告（「通过」即执行通过）
      if (resultJson) {
        db.prepare(
          `UPDATE test_cases SET execution_status=?, executed_at=datetime('now','localtime'), result_json=? WHERE id=?`
        ).run(status === 'success' ? 'passed' : 'failed', resultJson, job.caseId);
      } else {
        // runner 没产出结果文件（如脚本崩溃），也把失败状态落库
        db.prepare(
          `UPDATE test_cases SET execution_status='failed', executed_at=datetime('now','localtime') WHERE id=?`
        ).run(job.caseId);
      }
      currentProc = null;
      resolve();
    });
  });
}

import fs from 'fs';

export function cancelCurrent() {
  currentProc?.kill();
}
