// REQ-065: worker 任务履历 + 消息队列。
// 履历:派工一律落行,每 worker 保留最近 20 条滚动清理(finish 时顺手清)。
// 队列:target busy 时入队(pending),dequeue 置 consuming,resetConsuming 供崩溃恢复。
import { getConnection } from '@/modules/database/connection.js';

export type WorkerTaskRow = {
  task_id: string;
  worker_session_id: string;
  root_session_id: string;
  message: string;
  result: string | null;
  state: 'queued' | 'running' | 'completed' | 'failed' | 'timeout';
  mode: 'sync' | 'async';
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  // REQ-100 二期: 执行记录挂 Item + worktree + 验收留痕。
  board_card_id: string | null;
  worktree_path: string | null;
  worktree_branch: string | null;
  accepted_at: string | null;
};

export type WorkerQueueRow = {
  id: number;
  target_session_id: string;
  task_id: string | null;
  message: string;
  mode: 'sync' | 'async';
  permission_mode: string | null;
  status: 'pending' | 'consuming' | 'done';
  enqueued_at: string;
};

const HISTORY_KEEP = 20;

type TaskDbRow = WorkerTaskRow;
type QueueDbRow = WorkerQueueRow;

export const workerTasksDb = {
  create(input: {
    taskId: string;
    workerSessionId: string;
    rootSessionId: string;
    message: string;
    mode: 'sync' | 'async';
    boardCardId?: string | null;
    worktreePath?: string | null;
    worktreeBranch?: string | null;
  }): string {
    getConnection()
      .prepare(
        `INSERT INTO worker_tasks (task_id, worker_session_id, root_session_id, message, mode, state, board_card_id, worktree_path, worktree_branch)
         VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?)`
      )
      .run(input.taskId, input.workerSessionId, input.rootSessionId, input.message, input.mode,
        input.boardCardId ?? null, input.worktreePath ?? null, input.worktreeBranch ?? null);
    return input.taskId;
  },

  markRunning(taskId: string): void {
    getConnection()
      .prepare(`UPDATE worker_tasks SET state = 'running', started_at = CURRENT_TIMESTAMP WHERE task_id = ?`)
      .run(taskId);
  },

  finish(taskId: string, out: { state: 'completed' | 'failed' | 'timeout'; result: string }): void {
    getConnection()
      .prepare(
        `UPDATE worker_tasks SET state = ?, result = ?, finished_at = CURRENT_TIMESTAMP WHERE task_id = ?`
      )
      .run(out.state, out.result, taskId);
    // 滚动清理:每 worker 只保留最近 HISTORY_KEEP 条;挂卡的执行记录是 Item 审计链,免清(REQ-100 二期)。
    getConnection()
      .prepare(
        `DELETE FROM worker_tasks WHERE worker_session_id = (
           SELECT worker_session_id FROM worker_tasks WHERE task_id = ?
         ) AND board_card_id IS NULL AND task_id NOT IN (
           SELECT task_id FROM worker_tasks
           WHERE worker_session_id = (SELECT worker_session_id FROM worker_tasks WHERE task_id = ?)
             AND board_card_id IS NULL
           ORDER BY rowid DESC LIMIT ?
         )`
      )
      .run(taskId, taskId, HISTORY_KEEP);
  },

  get(taskId: string): WorkerTaskRow | null {
    const row = getConnection()
      .prepare('SELECT * FROM worker_tasks WHERE task_id = ? LIMIT 1')
      .get(taskId) as TaskDbRow | undefined;
    return row ?? null;
  },

  /** 该 worker 最近一条履历(任意终态/运行态)。 */
  lastTask(workerSessionId: string): WorkerTaskRow | null {
    const row = getConnection()
      .prepare(
        'SELECT *, rowid AS _rid FROM worker_tasks WHERE worker_session_id = ? ORDER BY rowid DESC LIMIT 1'
      )
      .get(workerSessionId) as TaskDbRow | undefined;
    return row ?? null;
  },

  /** 该 worker 最近一条终态履历(完成/失败/超时)——list_peers 的 lastTask。 */
  lastFinishedTask(workerSessionId: string): WorkerTaskRow | null {
    const row = getConnection()
      .prepare(
        `SELECT * FROM worker_tasks WHERE worker_session_id = ? AND state IN ('completed','failed','timeout')
         ORDER BY rowid DESC LIMIT 1`
      )
      .get(workerSessionId) as TaskDbRow | undefined;
    return row ?? null;
  },

  /** 该 worker 正在执行的任务(busy 时 currentTask)。 */
  runningTask(workerSessionId: string): WorkerTaskRow | null {
    const row = getConnection()
      .prepare(
        `SELECT * FROM worker_tasks WHERE worker_session_id = ? AND state IN ('queued','running')
         ORDER BY rowid DESC LIMIT 1`
      )
      .get(workerSessionId) as TaskDbRow | undefined;
    return row ?? null;
  },

  /** 倒序履历(最新在前),封顶 limit。 */
  history(workerSessionId: string, limit = HISTORY_KEEP): WorkerTaskRow[] {
    return getConnection()
      .prepare(
        'SELECT *, rowid AS _rid FROM worker_tasks WHERE worker_session_id = ? ORDER BY rowid DESC LIMIT ?'
      )
      .all(workerSessionId, limit) as WorkerTaskRow[];
  },

  enqueue(input: { targetSessionId: string; message: string; mode: 'sync' | 'async'; taskId?: string; permissionMode?: string }): number {
    const out = getConnection()
      .prepare(
        `INSERT INTO worker_message_queue (target_session_id, task_id, message, mode, permission_mode, status)
         VALUES (?, ?, ?, ?, ?, 'pending')`
      )
      .run(input.targetSessionId, input.taskId ?? null, input.message, input.mode, input.permissionMode ?? null);
    return Number(out.lastInsertRowid);
  },

  /** pending 计数(consuming 不算——正在跑的已经在 worker_tasks 里可见)。 */
  queueCount(targetSessionId: string): number {
    const row = getConnection()
      .prepare(`SELECT COUNT(*) AS c FROM worker_message_queue WHERE target_session_id = ? AND status = 'pending'`)
      .get(targetSessionId) as { c: number };
    return row.c;
  },

  /** 取最旧 pending 一条并置 consuming;空返回 null。 */
  dequeue(targetSessionId: string): WorkerQueueRow | null {
    const row = getConnection()
      .prepare(
        `SELECT * FROM worker_message_queue
         WHERE target_session_id = ? AND status = 'pending'
         ORDER BY id ASC LIMIT 1`
      )
      .get(targetSessionId) as QueueDbRow | undefined;
    if (!row) return null;
    getConnection()
      .prepare(`UPDATE worker_message_queue SET status = 'consuming' WHERE id = ?`)
      .run(row.id);
    return { ...row, status: 'consuming' };
  },

  markQueueDone(id: number): void {
    getConnection().prepare(`UPDATE worker_message_queue SET status = 'done' WHERE id = ?`).run(id);
  },

  /** 崩溃恢复:consuming 回滚 pending(重新消费)。 */
  resetConsuming(targetSessionId: string): void {
    getConnection()
      .prepare(`UPDATE worker_message_queue SET status = 'pending' WHERE target_session_id = ? AND status = 'consuming'`)
      .run(targetSessionId);
  },

  /** 所有有 pending/consuming 消息的目标(进程启动恢复用)。 */
  queuedTargets(): string[] {
    const rows = getConnection()
      .prepare("SELECT DISTINCT target_session_id FROM worker_message_queue WHERE status IN ('pending','consuming')")
      .all() as Array<{ target_session_id: string }>;
    return rows.map((row) => row.target_session_id);
  },

  /** 会话删除联动:清队列(履历保留——历史记录,见 spec §会话删除联动)。 */
  cleanupQueueBySession(targetSessionId: string): void {
    getConnection().prepare('DELETE FROM worker_message_queue WHERE target_session_id = ?').run(targetSessionId);
  },

  /** REQ-100 二期: 该 Item 最近一条执行记录。 */
  getByCard(boardCardId: string): WorkerTaskRow | null {
    const row = getConnection()
      .prepare('SELECT * FROM worker_tasks WHERE board_card_id = ? ORDER BY rowid DESC LIMIT 1')
      .get(boardCardId) as WorkerTaskRow | undefined;
    return row ?? null;
  },

  /** REQ-100 二期: 验收留痕(终态 UPDATE,幂等)。 */
  markAccepted(taskId: string): void {
    getConnection()
      .prepare(`UPDATE worker_tasks SET accepted_at = CURRENT_TIMESTAMP WHERE task_id = ? AND accepted_at IS NULL`)
      .run(taskId);
  },
};
