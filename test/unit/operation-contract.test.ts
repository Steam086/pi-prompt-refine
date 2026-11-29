import { describe, expect, it } from "vitest";
import type { Mutation, Query } from "../../src/app/api.js";
import { parseMutation, parseQuery } from "../../src/app/operation-contract.js";

const target = { taskId: "task-17", expectedVersion: 2 };
const model = { provider: "provider", id: "model" };
const mutations = [
  { method: "createDraft", text: "" },
  { method: "captureDraft", text: "  中文\n" },
  { method: "updateDraft", ...target, text: "new draft" },
  { method: "copyToCurrent", ...target },
  { method: "discardDraft", ...target },
  { method: "startRun", ...target, model, thinking: "high" },
  { method: "optimizeText", text: "draft" },
  { method: "stopRun", runId: "run-3" },
  { method: "setDefaultOptimizer", model, expectedVersion: 2, thinking: "inherit" },
] satisfies Mutation[];
const queries = [
  { method: "snapshot", scope: "all" },
  { method: "task", taskId: target.taskId },
  { method: "run", runId: "run-3" },
  { method: "models" },
  { method: "operation", clientLeaseId: "lease-1", operationId: "operation-1" },
] satisfies Query[];

describe("operation input contract", () => {
  it.each(mutations)("parses $method and rejects extra fields", (request) => {
    expect(parseMutation(request)).toStrictEqual(request);
    expect(parseMutation({ ...request, unexpected: true })).toBeUndefined();
  });

  it.each(queries)("parses $method and rejects extra fields", (request) => {
    expect(parseQuery(request)).toStrictEqual(request);
    expect(parseQuery({ ...request, unexpected: true })).toBeUndefined();
  });

  it.each([
    { method: "updateDraft", taskId: target.taskId, text: "draft" },
    { method: "copyToCurrent", ...target, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
    { method: "discardDraft", ...target, expectedVersion: 0 },
    { method: "stopRun", runId: "task-17" },
    { method: "optimizeText", text: "draft", thinking: "inherit" },
    { method: "startRun", ...target, model: { ...model, extra: true } },
    { method: "setDefaultOptimizer", expectedVersion: 2, model, thinking: "turbo" },
    { method: "constructor" },
  ])("rejects malformed mutation $method", (request) => {
    expect(parseMutation(request)).toBeUndefined();
  });

  it.each([
    { method: "snapshot", scope: "unknown" },
    { method: "task", taskId: "task-0" },
    { method: "run", runId: "run-1234567890123456" },
    { method: "operation", clientLeaseId: "lease-1" },
    { method: "constructor" },
  ])("rejects malformed query $method", (request) => {
    expect(parseQuery(request)).toBeUndefined();
  });

  it("accepts exactly 100,000 UTF-16 code units without changing the text", () => {
    const text = "😀".repeat(50_000);
    const request = { method: "createDraft", text };
    expect(parseMutation(request)).toStrictEqual(request);
    expect(parseMutation({ ...request, text: text + "x" })).toBeUndefined();
  });

  it("preserves omitted and explicitly undefined model choices", () => {
    const start = { method: "startRun", ...target };
    const optimize = { method: "optimizeText", text: "draft", model: undefined, thinking: undefined };
    expect(parseMutation(start)).toStrictEqual(start);
    expect(parseMutation(optimize)).toStrictEqual(optimize);
  });

  it("returns model choices detached from the caller's object", () => {
    const inputModel = { provider: "provider", id: "before" };
    const parsed = parseMutation({ method: "optimizeText", text: "draft", model: inputModel });
    inputModel.id = "after";
    expect(parsed).toStrictEqual({ method: "optimizeText", text: "draft", model: { provider: "provider", id: "before" } });
  });
});
