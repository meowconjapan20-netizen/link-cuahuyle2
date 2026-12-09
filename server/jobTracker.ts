import { ActiveJobTelemetry, RenderControlState } from '../src/types/manga.ts';

interface InternalJobState {
  jobId: string;
  stepIndex: number;
  totalSteps: number;
  stepLabel: string;
  currentItem: number;
  totalItems: number;
  percent: number;
  startedAt: number;
  pausedAt: number | null;
  totalPausedMs: number;
  status: RenderControlState;
  controller: AbortController;
}

class ServerJobTracker {
  private current: InternalJobState | null = null;
  private clearTimer: NodeJS.Timeout | null = null;

  startJob(params: {
    jobId?: string;
    stepIndex: number;
    totalSteps: number;
    stepLabel: string;
    totalItems?: number;
  }): AbortSignal {
    if (this.clearTimer) {
      clearTimeout(this.clearTimer);
      this.clearTimer = null;
    }

    if (
      this.current &&
      (this.current.status === RenderControlState.RUNNING ||
        this.current.status === RenderControlState.PAUSED)
    ) {
      this.current.controller.abort(new Error('Đã thay thế bằng tác vụ mới.'));
    }

    const job: InternalJobState = {
      jobId: params.jobId || `job-${Date.now()}`,
      stepIndex: params.stepIndex,
      totalSteps: params.totalSteps,
      stepLabel: params.stepLabel,
      currentItem: 0,
      totalItems: Math.max(1, params.totalItems ?? 1),
      percent: 0,
      startedAt: Date.now(),
      pausedAt: null,
      totalPausedMs: 0,
      status: RenderControlState.RUNNING,
      controller: new AbortController(),
    };
    this.current = job;
    return job.controller.signal;
  }

  updateProgress(patch: {
    stepIndex?: number;
    totalSteps?: number;
    stepLabel?: string;
    currentItem?: number;
    totalItems?: number;
    percent?: number;
  }): void {
    if (!this.current) return;
    if (patch.stepIndex !== undefined) this.current.stepIndex = patch.stepIndex;
    if (patch.totalSteps !== undefined) this.current.totalSteps = patch.totalSteps;
    if (patch.stepLabel !== undefined) this.current.stepLabel = patch.stepLabel;
    if (patch.currentItem !== undefined) this.current.currentItem = patch.currentItem;
    if (patch.totalItems !== undefined) {
      this.current.totalItems = Math.max(1, patch.totalItems);
    }
    if (patch.percent !== undefined) {
      this.current.percent = Math.max(0, Math.min(100, Math.round(patch.percent)));
    } else if (this.current.totalItems > 0) {
      this.current.percent = Math.max(
        0,
        Math.min(
          100,
          Math.round((this.current.currentItem / this.current.totalItems) * 100)
        )
      );
    }
  }

  pause(): boolean {
    if (!this.current || this.current.status !== RenderControlState.RUNNING) {
      return false;
    }
    this.current.status = RenderControlState.PAUSED;
    this.current.pausedAt = Date.now();
    return true;
  }

  resume(): boolean {
    if (!this.current || this.current.status !== RenderControlState.PAUSED) {
      return false;
    }
    if (this.current.pausedAt) {
      this.current.totalPausedMs += Date.now() - this.current.pausedAt;
      this.current.pausedAt = null;
    }
    this.current.status = RenderControlState.RUNNING;
    return true;
  }

  cancel(reason = 'Người dùng đã hủy tác vụ tức thì.'): boolean {
    if (!this.current) return false;
    this.current.status = RenderControlState.ABORTED;
    this.current.stepLabel = reason;
    this.current.controller.abort(new Error(reason));
    this.scheduleClear(4000);
    return true;
  }

  complete(finalLabel = 'Hoàn tất'): void {
    if (!this.current) return;
    this.current.status = RenderControlState.COMPLETED;
    this.current.percent = 100;
    this.current.stepLabel = finalLabel;
    this.scheduleClear(4500);
  }

  fail(errorLabel: string): void {
    if (!this.current) return;
    if (this.current.status !== RenderControlState.ABORTED) {
      this.current.status = RenderControlState.ERROR;
      this.current.stepLabel = errorLabel;
    }
    this.scheduleClear(6000);
  }

  private scheduleClear(delayMs: number): void {
    if (this.clearTimer) clearTimeout(this.clearTimer);
    this.clearTimer = setTimeout(() => {
      this.current = null;
      this.clearTimer = null;
    }, delayMs);
  }

  async waitIfPausedOrAborted(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted || this.current?.controller.signal.aborted) {
      throw new Error('Tác vụ đã bị hủy theo yêu cầu.');
    }
    while (this.current && this.current.status === RenderControlState.PAUSED) {
      await new Promise((r) => setTimeout(r, 150));
      if (signal?.aborted || this.current?.controller.signal.aborted) {
        throw new Error('Tác vụ đã bị hủy trong lúc tạm dừng.');
      }
    }
  }

  getSnapshot(): ActiveJobTelemetry | null {
    if (!this.current) return null;
    const now = Date.now();
    const activePause = this.current.pausedAt ? now - this.current.pausedAt : 0;
    const elapsedMs = Math.max(
      0,
      now - this.current.startedAt - this.current.totalPausedMs - activePause
    );

    return {
      jobId: this.current.jobId,
      stepIndex: this.current.stepIndex,
      totalSteps: this.current.totalSteps,
      stepLabel: this.current.stepLabel,
      currentItem: this.current.currentItem,
      totalItems: this.current.totalItems,
      percent: this.current.percent,
      elapsedMs,
      status: this.current.status,
    };
  }
}

export const jobTracker = new ServerJobTracker();
