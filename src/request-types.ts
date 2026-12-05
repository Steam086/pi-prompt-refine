import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ModelRef, ProjectContextPolicy } from "./config.js";
import type { BudgetReport } from "./budget.js";
import type { HistorySnapshot, RevisionInput } from "./context.js";
import type { TokenUsage } from "./usage.js";
import type { ProjectSnapshot, ProjectSource } from "./project-context.js";
import type { ResultNote, SelectedPreference } from "./revision-preferences.js";

interface RequestProjectContext { cwd: string; snapshot: ProjectSnapshot; revisionSnapshot?: ProjectSnapshot; config?: ProjectContextPolicy }
export type RefinePhase = "idle" | "generating" | "ready" | "error";
export type RefineStopReason = "stop" | "length" | "toolUse" | "error" | "aborted" | "deferred" | "pending" | "budget" | "network";
export interface RunModel { model: ModelRef; thinking: ModelThinkingLevel }
export interface RefineRequestInput {
  draft: string;
  revision?: RevisionInput;
  /** Per-original editing requirements, separate from the untouched task and round policy. */
  editingInstruction?: string;
  temporaryInstruction?: string;
  /** Frozen selections for the original request, kept when revising. */
  preferences?: SelectedPreference[];
  /** This revision's audit snapshot. An empty array records no selections. */
  revisionPreferences?: SelectedPreference[];
  model: ModelRef;
  thinkingLevel?: ModelThinkingLevel;
  sessionId: string;
  branchLeafId: string | null;
  history: HistorySnapshot;
  /** Frozen rewrite protocol and editing policy, without request-local title instructions. */
  systemPrompt: string;
  /** Full frozen input before per-model budget pruning (reusable by other models). */
  preparedInput?: string;
  /** Prepared serialized input after preflight, independent of the transport stage. */
  sentInput?: string;
  budget?: BudgetReport;
  requestStage?: "attempted" | "responded";
  project?: RequestProjectContext;
  projectDiagnostics?: { warnings: string[]; referencedDirectoryCount: number; directories?: { sources: ProjectSource[]; included: boolean } };
  roundId?: number;
  /** Restored minimal history has no reusable request background. Never execute it. */
  contextUnavailable?: boolean;
}
export interface RefineRequest extends RefineRequestInput {
  requestId: number;
  generation: number;
  recordId: number;
}
export interface RefineCompletion {
  additional?: ResultNote[];
  usage?: TokenUsage;
  /** Validated title; present only if requested in this completion. */
  title?: string;
  invalidOutput?: boolean;
  text: string;
  stopReason: RefineStopReason;
}
export interface Candidate extends RefineRequestInput {
  additional?: ResultNote[];
  recordId?: number;
  elapsedSeconds?: number;
  usage?: TokenUsage;
  title?: string;
  requestId: number;
  version: number;
  generation: number;
  text: string;
}
export interface CandidateToken { requestId: number; version: number; generation: number; sessionId: string }
export interface RestoreSnapshot { id: number; generation: number; sessionId: string; before: string; applied: string }
export interface RestoreToken { id: number; generation: number; sessionId: string }
export interface RequestSource { draft: string; revisionInstruction?: string }
export interface ControllerState {
  elapsedSeconds?: number;
  usage?: TokenUsage;
  phase: RefinePhase;
  requestId: number;
  recordId?: number;
  model?: ModelRef;
  thinkingLevel?: ModelThinkingLevel;
  error?: "timeout" | "failed" | "empty" | "truncated" | "tool-call" | "invalid-output" | "budget" | "network";
  budget?: BudgetReport;
  pendingSend: boolean;
  runningCount?: number;
  queuedCount?: number;
}
export interface Scheduler { setTimeout(callback: () => void, delayMs: number): unknown; clearTimeout(handle: unknown): void }
export interface RefineControllerOptions {
  complete(request: RefineRequest, signal: AbortSignal): Promise<RefineCompletion>;
  timeoutMs: number;
  maxDraftChars: number;
  maxOutputChars?: number;
  maxConcurrent?: number;
  scheduler?: Scheduler;
  onState(state: ControllerState): void;
  onGenerated?(): void;
  onAccepted?(candidate: Candidate): void;
}
export interface RecordIdentity { recordId: number; taskId: number }
export type TriggerResult =
  | ({ kind: "started"; requestId: number; queued: boolean } & RecordIdentity)
  | ({ kind: "captured"; version: number } & RecordIdentity)
  | { kind: "duplicate"; match: (RecordIdentity & { kind: "draft" | "run" }) | null }
  | { kind: "busy"; reason: "send-pending" | "journal-capacity" }
  | { kind: "ready" | "empty" | "too-long" | "no-model" | "stale-source" };
