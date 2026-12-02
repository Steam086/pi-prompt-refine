const frames = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
export const RUN_SPINNER_INTERVAL_MS = 100;

/** Report a visible spinner to the overlay that owns redraws. */
export type AnimateRun = (recordId: number) => void;

export function runSpinnerFrame(): string {
  return frames[Math.floor(Date.now() / RUN_SPINNER_INTERVAL_MS) % frames.length]!;
}
