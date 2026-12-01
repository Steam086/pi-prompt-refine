const PROGRESS_DELAY_MS = 150;

type Progress = { kind: "waiting"; timer: ReturnType<typeof setTimeout> } | { kind: "visible" };

export class DelayedProgress {
  private progress?: Progress;

  constructor(private readonly redraw: () => void) {}

  get active(): boolean { return this.progress !== undefined; }
  get visible(): boolean { return this.progress?.kind === "visible"; }

  start(): void {
    if (this.active) return;
    const timer = setTimeout(() => {
      this.progress = { kind: "visible" };
      this.redraw();
    }, PROGRESS_DELAY_MS);
    this.progress = { kind: "waiting", timer };
  }

  stop(): void {
    if (this.progress?.kind === "waiting") clearTimeout(this.progress.timer);
    this.progress = undefined;
  }
}
