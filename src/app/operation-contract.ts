import type { Binding, ModelIdentity, Mutation, MutationMeta, Query, Thinking } from "./api.js";

const thinkingLevels: readonly Thinking[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
export const keysOnly = (value: Record<string, unknown>, allowed: readonly string[]): boolean => Object.keys(value).every((key) => allowed.includes(key));
export const identity = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value);
const version = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
export const taskId = (id: number): string => `task-${id}`;
export const runId = (id: number): string => `run-${id}`;
export function localId(value: unknown, kind: "task" | "run"): number | undefined {
  const prefix = `${kind}-`;
  if (typeof value !== "string" || !value.startsWith(prefix)) return undefined;
  const suffix = value.slice(prefix.length);
  return /^[1-9][0-9]{0,14}$/.test(suffix) ? Number(suffix) : undefined;
}
// Shared operation ceiling. The configured maxDraftChars can impose a lower limit.
const text = (value: unknown): value is string => typeof value === "string" && value.length <= 100_000;
const thinking = (value: unknown): value is Thinking => thinkingLevels.some((level) => level === value);
const modelPart = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 512;
function parseModelIdentity(value: unknown): ModelIdentity | undefined {
  if (!isRecord(value) || !keysOnly(value, ["provider", "id"])) return undefined;
  const { provider, id } = value;
  return modelPart(provider) && modelPart(id) ? { provider, id } : undefined;
}
export function binding(value: unknown): value is Binding {
  return isRecord(value) && keysOnly(value, ["runtimeId", "sessionId", "lifecycleEpoch"]) && identity(value.runtimeId) &&
    typeof value.sessionId === "string" && value.sessionId.length > 0 && value.sessionId.length <= 512 && version(value.lifecycleEpoch);
}
export function mutationMeta(value: unknown): value is MutationMeta {
  return isRecord(value) && keysOnly(value, ["binding", "clientLeaseId", "operationId"]) &&
    binding(value.binding) && identity(value.clientLeaseId) && identity(value.operationId);
}

type OperationInput = Record<string, unknown>;
type Parser<T> = (input: OperationInput) => T | undefined;
type OperationParsers<T extends Mutation | Query> = {
  [Method in T["method"]]: Parser<T & { method: Method }>;
};

function parseOperation<T>(value: unknown, parsers: Partial<Record<string, Parser<T>>>): T | undefined {
  if (!isRecord(value)) return undefined;
  const { method } = value;
  if (typeof method !== "string" || !Object.hasOwn(parsers, method)) return undefined;
  const result = parsers[method]?.(value);
  return result && keysOnly(value, Object.keys(result)) ? result : undefined;
}

function isLocalId(value: unknown, kind: "task" | "run"): value is string {
  return localId(value, kind) !== undefined;
}
function draftTarget({ taskId, expectedVersion }: OperationInput) {
  return isLocalId(taskId, "task") && version(expectedVersion) ? { taskId, expectedVersion } : undefined;
}
function modelChoice(input: OperationInput) {
  const { model: rawModel, thinking: level } = input;
  const model = parseModelIdentity(rawModel);
  if ((rawModel !== undefined && !model) || (level !== undefined && !thinking(level))) return undefined;
  return {
    ...(Object.hasOwn(input, "model") ? { model } : {}),
    ...(Object.hasOwn(input, "thinking") ? { thinking: level } : {}),
  };
}

const mutationParsers = {
  createDraft: ({ text: draft }) => text(draft) ? { method: "createDraft", text: draft } : undefined,
  captureDraft: ({ text: draft }) => text(draft) ? { method: "captureDraft", text: draft } : undefined,
  updateDraft(input) {
    const target = draftTarget(input);
    const { text: draft } = input;
    return target && text(draft) ? { method: "updateDraft", ...target, text: draft } : undefined;
  },
  copyToCurrent(input) {
    const target = draftTarget(input);
    return target ? { method: "copyToCurrent", ...target } : undefined;
  },
  discardDraft(input) {
    const target = draftTarget(input);
    return target ? { method: "discardDraft", ...target } : undefined;
  },
  startRun(input) {
    const target = draftTarget(input);
    const choice = modelChoice(input);
    return target && choice ? { method: "startRun", ...target, ...choice } : undefined;
  },
  optimizeText(input) {
    const { text: draft } = input;
    const choice = modelChoice(input);
    return text(draft) && choice ? { method: "optimizeText", text: draft, ...choice } : undefined;
  },
  stopRun: ({ runId }) => isLocalId(runId, "run") ? { method: "stopRun", runId } : undefined,
  setDefaultOptimizer({ expectedVersion, model: rawModel, thinking: level }) {
    const model = parseModelIdentity(rawModel);
    return version(expectedVersion) && model && (level === "inherit" || thinking(level))
      ? { method: "setDefaultOptimizer", expectedVersion, model, thinking: level } : undefined;
  },
} satisfies OperationParsers<Mutation>;

const queryParsers = {
  snapshot: ({ scope }) => scope === "current" || scope === "all" ? { method: "snapshot", scope } : undefined,
  task: ({ taskId }) => isLocalId(taskId, "task") ? { method: "task", taskId } : undefined,
  run: ({ runId }) => isLocalId(runId, "run") ? { method: "run", runId } : undefined,
  models: () => ({ method: "models" }),
  operation: ({ clientLeaseId, operationId }) => identity(clientLeaseId) && identity(operationId)
    ? { method: "operation", clientLeaseId, operationId } : undefined,
} satisfies OperationParsers<Query>;

export function parseMutation(value: unknown): Mutation | undefined {
  return parseOperation<Mutation>(value, mutationParsers);
}
export function parseQuery(value: unknown): Query | undefined {
  return parseOperation<Query>(value, queryParsers);
}
