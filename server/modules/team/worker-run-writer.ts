// REQ-066 §①: worker 轮 writer——A2AInboundWriter 的审批转发扩展。
// 职责:①permission_request/permission_cancelled 转发给注入的 forward
// (deliverToSession 绑 run.writer.send → registry 事件缓冲/attach 实时到前端);
// ②审批挂起期间冻结 waitComplete 的业务超时,改用 needs-you 窗口(默认 24h,
// PLANRLA_NEEDS_YOU_TIMEOUT_MS 可配,决策 D);应答回流(cancelled 或任意后续
// 普通帧)恢复剩余业务窗口;窗口耗尽按 timeout 结算兜底(SDK 侧已 deny)。
// REQ-065 文本收集/provider id 捕获语义由父类原样保留(回归测试钉死)。
import { A2AInboundWriter } from '@/modules/a2a/index.js';

export type WorkerRunWriterClock = {
  setTimeout(fn: () => void, ms: number): NodeJS.Timeout;
  clearTimeout(t: NodeJS.Timeout): void;
};

export type WorkerRunWriterOptions = {
  /** 审批事件转发目标(deliverToSession 绑 run.writer.send)。 */
  forward: (message: Record<string, unknown>) => void;
  /** 可注入时钟(测试);缺省真实 setTimeout。 */
  clock?: WorkerRunWriterClock;
  /** needs-you 挂起窗口;缺省读 env 或 24h。 */
  approvalWindowMs?: number;
  /** 挂起窗口耗尽回调(orchestrator: registry 移除+root 超时通知,spec 决策 D)。 */
  onApprovalTimeout?: (requestId: string) => void;
  /** provider id 捕获回调(REQ-065 既有语义,deliverToSession 传)。 */
  onProviderSessionId?: (sessionId: string) => void;
};

const DEFAULT_APPROVAL_WINDOW_MS = 24 * 60 * 60 * 1000;

export class WorkerRunWriter extends A2AInboundWriter {
  private readonly forwardEvent: (message: Record<string, unknown>) => void;
  private readonly clock: WorkerRunWriterClock;
  private readonly approvalWindowMs: number;
  private readonly onApprovalTimeout?: (requestId: string) => void;

  private pendingApproval: {
    requestId: string;
    approvalTimer: NodeJS.Timeout;
    /** 挂起开始时业务计时剩余额度;恢复时按该额度重建(挂起期间不推进)。 */
    businessRemainingBefore: number;
  } | null = null;
  private businessTimer: NodeJS.Timeout | null = null;
  private businessRemaining = Number.MAX_SAFE_INTEGER;

  constructor(options: WorkerRunWriterOptions) {
    super(options.onProviderSessionId);
    this.forwardEvent = options.forward;
    this.clock = options.clock
      ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t) };
    this.approvalWindowMs = options.approvalWindowMs
      ?? (Number(process.env.PLANRLA_NEEDS_YOU_TIMEOUT_MS) || DEFAULT_APPROVAL_WINDOW_MS);
    this.onApprovalTimeout = options.onApprovalTimeout;
  }

  send(data: unknown): void {
    if (this.done) return;

    const msg = typeof data === 'string' ? safeParse(data) : (data as Record<string, unknown>);
    if (!msg || typeof msg !== 'object') return;
    const kind = msg.kind;

    if (kind === 'permission_request' || kind === 'permission_cancelled') {
      this.forwardEvent(msg);
      if (kind === 'permission_request') this.enterApprovalPending(String(msg.requestId ?? ''));
      else this.exitApprovalPending();
      return;
    }

    // 任意后续普通帧 = 应答回流的兜底信号(cancelled 可能被父类路径先消化,
    // 普通帧到达说明 run 已从挂起点恢复)。
    if (this.pendingApproval) this.exitApprovalPending();

    super.send(data);
  }

  /**
   * 重写以拦截业务计时器的创建——父类 waitComplete 自建 timer,这里改为本类
   * 管理(挂起冻结 = 清业务 timer,恢复 = 按剩余额度重建)。
   * 实现:借父类建 resolver(super.waitComplete),随即拆掉父类 timer——
   * 传 MAX_SAFE_INTEGER 不可行(Node 把 >2^31 的延时钳到 1ms 立即触发),
   * 所以先按 timeoutMs 让父类正常注册,再立刻 clear,结算权完全移交本类。
   */
  override waitComplete(timeoutMs: number): Promise<{ text: string; error?: string }> {
    const promise = super.waitComplete(timeoutMs);
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.businessRemaining = timeoutMs;
    this.armBusinessTimer(timeoutMs);
    return promise;
  }

  private armBusinessTimer(ms: number): void {
    this.clearBusinessTimer();
    this.businessRemaining = ms;
    this.businessTimer = this.clock.setTimeout(() => {
      this.businessTimer = null;
      this.finishWithTimeout();
    }, ms);
  }

  private clearBusinessTimer(): void {
    if (this.businessTimer) {
      this.clock.clearTimeout(this.businessTimer);
      this.businessTimer = null;
    }
  }

  private enterApprovalPending(requestId: string): void {
    if (this.pendingApproval) return; // 一次一个(串行轮语义)
    // 记录挂起前业务计时剩余,清业务 timer,起挂起 timer。
    this.pendingApproval = {
      requestId,
      approvalTimer: this.clock.setTimeout(() => {
        const entry = this.pendingApproval;
        this.pendingApproval = null;
        this.clearBusinessTimer();
        if (entry) this.onApprovalTimeout?.(entry.requestId);
        this.finishWithTimeout();
      }, this.approvalWindowMs),
      businessRemainingBefore: this.businessRemaining,
    };
    this.clearBusinessTimer();
  }

  private exitApprovalPending(): void {
    const entry = this.pendingApproval;
    if (!entry) return;
    this.pendingApproval = null;
    this.clock.clearTimeout(entry.approvalTimer);
    // 恢复剩余业务窗口(挂起期间业务计时已冻结——重挂同额)。
    this.armBusinessTimer(entry.businessRemainingBefore);
  }

  private finishWithTimeout(): void {
    // 与父类 timeout 结算同语义(text 已收集, error='timeout')。
    this.clearBusinessTimer();
    if (this.pendingApproval) {
      this.clock.clearTimeout(this.pendingApproval.approvalTimer);
      this.pendingApproval = null;
    }
    this.finish({ text: this.chunks.join('').trim(), error: 'timeout' });
  }
}

function safeParse(s: string): Record<string, unknown> | null {
  try { return JSON.parse(s); } catch { return null; }
}
