import type { AssistantMessage, Context, SimpleStreamOptions } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { finalResponseText } from "../../src/app/provider-response.js";
import { buildRefineInput, buildRefineSystemPrompt, parseRefineOutput, selectHistory } from "../../src/context.js";
import { BUILTIN_PREFERENCES } from "../../src/preference-store.js";
import { composeRevision, promptInstructions, resultNoteRequests, selectPreference, type RevisionPreference } from "../../src/revision-preferences.js";
import { cases, type PreferenceId, type SemanticCase } from "./p0-preferences.cases.js";

interface Arm { label: string; ids: PreferenceId[]; correction?: string; freeTask?: PreferenceId; revise?: boolean }
function arms({ comparison, correction, previous }: SemanticCase): Arm[] {
  switch (comparison.group) {
    case "A": return [{ label: "legacy-input", ids: comparison.legacy ?? [], correction, revise: previous !== undefined }];
    case "B": return [
      { label: "selected", ids: [comparison.task], revise: true },
      { label: "free-equivalent", ids: [], freeTask: comparison.task, revise: true },
    ];
    case "source-conflict": return [
      { label: "saved-yields", ids: ["plan-only", "review-points"], revise: true },
      { label: "correction-wins", ids: ["review-points"], correction: "For this round, provide a concrete plan only. Do not implement the change.", revise: true },
    ];
    case "C": return [
      { label: "notes-off", ids: comparison.tasks ?? [], correction, revise: previous !== undefined },
      { label: "notes-on", ids: [...(comparison.tasks ?? []), ...(comparison.notes ?? ["review-points"])], correction, revise: previous !== undefined },
    ];
    case "notes-only": return [{ label: "notes-only", ids: ["review-points"], revise: true }];
  }
}

const translation: RevisionPreference = { scope: "global", id: "fixture-translation", version: 1, name: "Translate the prompt",
  body: "Translate the prompt into English.", metadata: { kind: "rewrite", activation: "manual", description: "Synthetic saved instruction" } };
const retiredIntentNote: RevisionPreference = { scope: "builtin", id: "in-your-own-words", version: 1, name: "In Your Own Words",
  body: "In the user's conversational language, briefly restate the goal and the problem they want to solve in your own words. Use the draft, relevant conversation and current corrections. Mention a material ambiguity only if it changes the intended outcome. When revising, describe the intended task after the correction. Use one or two sentences.",
  metadata: { kind: "result", activation: "manual", description: "Review the rewrite model's one- or two-sentence restatement of your intent before sending." } };
function prepare(c: SemanticCase, arm: Arm, library: readonly RevisionPreference[]) {
  function resolve(id: PreferenceId) {
    const entry = library.find(e => e.id === id) ?? (id === retiredIntentNote.id ? retiredIntentNote : undefined);
    if (!entry) throw new Error(`Missing ${id} on this checkout; group A runs on the baseline, other groups require the P0 builtins.`);
    return selectPreference(entry);
  }
  const selected = arm.ids.map(resolve);
  const free = arm.freeTask ? `Include this requirement for the main agent:\n${resolve(arm.freeTask).body}` : arm.correction ?? "";
  const instruction = composeRevision(selected, free);
  const notes = resultNoteRequests(selected);
  const revision = arm.revise ? { previousCandidate: c.previous ?? c.draft, previousInstruction: c.previousInstruction, instruction,
    ...(notes.length ? { resultNotes: { requests: notes, promptInstruction: promptInstructions(selected, free) } } : {}) } : undefined;
  const history = selectHistory((c.history ?? []).map(([role, content]) => ({ type: "message", message: { role, content } })), 12, 8000);
  expect(history.truncated).toBe(false);
  const input = buildRefineInput(c.draft, history, "", revision, revision ? undefined : instruction, revision ? undefined : selected);
  return { input, notes };
}

let notesPairs = 0;
const schedule = cases.flatMap(c => {
  const pair = arms(c);
  if (c.comparison.group === "C" && notesPairs++ % 2 === 1) pair.reverse();
  return pair.map(arm => ({ c, arm }));
});
const library = [...BUILTIN_PREFERENCES, translation];
const slots = schedule.filter(({ c }) => (!process.env.P0_CASE || c.id === process.env.P0_CASE) &&
  (!process.env.P0_GROUP || c.comparison.group === process.env.P0_GROUP));
const live = process.env.P0_LIVE === "1";
if (!slots.length) throw new Error("No matching P0_CASE/P0_GROUP");

function checkPackets(selectedCases: SemanticCase[], preferences: readonly RevisionPreference[]) {
  for (const c of selectedCases) {
    const packets = arms(c).map(arm => JSON.parse(prepare(c, arm, preferences).input));
    const [first, second] = packets;
    expect(c.draft).toBe(first.draft ?? first.original_draft);
    for (const literal of c.literals ?? []) expect(c.draft).toContain(literal);
    if (c.comparison.group === "C") {
      const { result_note_requests, ...rest } = second;
      expect(result_note_requests).toHaveLength(c.comparison.notes?.length ?? 1);
      expect(rest).toEqual(first);
    } else if (c.comparison.group === "B") {
      const { revision_instruction: saved, ...savedInput } = first;
      const { revision_instruction: free, ...freeInput } = second;
      expect(savedInput).toEqual(freeInput);
      const { task } = c.comparison;
      const body = preferences.find(entry => entry.id === task)!.body;
      expect(saved).toBe(`Main-agent task requirements (manually selected):\n${body}`);
      expect(free).toBe(`Include this requirement for the main agent:\n${body}`);
    } else if (c.comparison.group === "source-conflict") {
      expect(first.revision_instruction).toContain("Main-agent task requirements");
      expect(second.revision_instruction).toContain("Do not implement");
      expect(second).toEqual({ ...first, revision_instruction: second.revision_instruction });
    } else if (c.comparison.group === "notes-only") {
      expect(first.revision_instruction).toBe("");
      expect(first.previous_candidate).toBe(c.previous);
    }
  }
}

it("pairs inputs using the installed preference bodies and the same draft and history", () => {
  expect(new Set(cases.map(c => c.id)).size).toBe(cases.length);
  checkPackets([...new Set(slots.map(s => s.c))], library);
});

const systemPrompt = buildRefineSystemPrompt(false);
const sdkOptions = { reasoning: "low", cacheRetention: "none", maxRetries: 0 } as const;
const ERROR_DETAIL_LIMIT = 320;

function providerErrorDetail(message?: string): string | undefined {
  if (!message) return undefined;
  const detail = stripVTControlCharacters(message.slice(0, 4096))
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[URL redacted]")
    .replace(/\b(?:Bearer|Basic)\s+[\w.+/=-]+/gi, "[redacted]")
    .replace(/(\b(?:x-api-key|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|authorization|password|secret)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi, "$1[redacted]")
    .replace(/\b(?:sk-[\w-]{8,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, "[credential redacted]")
    .replace(/\s+/g, " ").trim();
  return detail.length > ERROR_DETAIL_LIMIT ? detail.slice(0, ERROR_DETAIL_LIMIT - 1) + "…" : detail || undefined;
}

type CompleteObservation = (context: Context, options: SimpleStreamOptions) => Promise<AssistantMessage>;

async function runObservation(output: string, c: SemanticCase, arm: Arm, model: string, complete: CompleteObservation) {
  const { input, notes } = prepare(c, arm, library);
  const timestamp = Date.now();
  const record = { id: c.id, group: c.comparison.group, arm: arm.label, selected: arm.ids, model, timestamp, input: JSON.parse(input) };
  const append = (fields: object) => appendFile(output, JSON.stringify({ ...record, ...fields }) + "\n");
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  let response: AssistantMessage;
  try {
    response = await complete({ systemPrompt, tools: [], messages: [{ role: "user", content: input, timestamp }] },
      { ...sdkOptions, maxTokens: c.maxTokens ?? 2048, signal: AbortSignal.timeout(180_000) });
  } catch (error) {
    const elapsedMs = elapsed();
    const message = error && typeof error === "object" && "message" in error ? error.message : error;
    const errorMessage = providerErrorDetail(typeof message === "string" ? message : undefined);
    await append({ elapsedMs, failure: "provider exception", usage: null, errorMessage });
    throw new Error(`Provider exception: ${errorMessage ?? "No error detail returned"}`);
  }
  const elapsedMs = elapsed();
  const raw = finalResponseText(response.content);
  const parsed = parseRefineOutput(raw, notes);
  const toolCall = response.content.some(block => block.type === "toolCall");
  let validJson = true;
  try { JSON.parse(raw); } catch { validJson = false; }
  const u = response.usage;
  const usage = u && [u.input, u.output, u.cacheRead, u.cacheWrite, u.totalTokens].some(n => n > 0) ? u : null;
  const missingLiterals = parsed ? c.literals?.filter(value => !parsed.text.includes(value)) ?? [] : null;
  const errorMessage = providerErrorDetail(response.errorMessage);
  await append({ elapsedMs, stopReason: response.stopReason, errorMessage, toolCall,
    usage, raw, validJson, prompt: parsed?.text ?? null, notes: parsed?.additional,
    unavailableNotes: parsed ? parsed.additional?.filter(n => !n.text).map(n => n.name) ?? [] : null, missingLiterals,
    ...(c.comparison.group === "notes-only" ? { previousCandidatePreserved: parsed?.text === c.previous } : {}) });
  expect(response.stopReason, errorMessage).toBe("stop");
  expect(toolCall).toBe(false);
  expect(parsed).toBeDefined();
  expect(missingLiterals).toEqual([]);
  if (c.comparison.group === "notes-only") expect(parsed?.text).toBe(c.previous);
}

it("alternates which arm runs first across the notes pairs", () => {
  const pairOrder = schedule.filter(({ c }) => c.comparison.group === "C").map(({ arm }) => arm.label);
  expect(pairOrder).toHaveLength(44);
  for (let i = 0; i < pairOrder.length; i += 4) {
    expect(pairOrder.slice(i, i + 4)).toEqual(["notes-off", "notes-on", "notes-on", "notes-off"]);
  }
});

it.each(["returned", "thrown"])("records usable diagnostics for %s SDK errors without calling a provider", async (mode) => {
  const temp = await mkdtemp(join(tmpdir(), "refine-p0-"));
  try {
    const output = join(temp, "observations.jsonl");
    const reason = mode === "returned" ? "429 Rate limit exceeded" : "503 Service unavailable";
    const message = reason + " \x1b[31mAuthorization: Bearer UNIT_TOKEN api_key=UNIT_KEY https://example.invalid/path?q=UNIT_QUERY " + "x".repeat(500);
    const complete = vi.fn<CompleteObservation>();
    if (mode === "returned") complete.mockResolvedValue({
      role: "assistant", content: [], api: "anthropic-messages", provider: "anthropic", model: "mock",
      timestamp: 0, stopReason: "error", errorMessage: message,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    });
    else complete.mockRejectedValue(new Error(message));
    const { c, arm } = schedule.find(({ c }) => c.comparison.group === "A")!;
    const failure = runObservation(output, c, arm, "mock", complete);
    await expect(failure).rejects.toThrow(reason);
    await expect(failure).rejects.not.toThrow(/UNIT_|example\.invalid/);
    const logged = JSON.parse(await readFile(output, "utf8"));
    expect(logged.usage).toBeNull();
    expect(logged.errorMessage).toContain(reason);
    expect(logged.errorMessage).not.toMatch(/UNIT_|example\.invalid|\x1b/);
    expect(logged.errorMessage).toHaveLength(ERROR_DETAIL_LIMIT);
    if (mode === "returned") expect(logged.stopReason).toBe("error");
    else expect(logged.failure).toBe("provider exception");
    expect(complete).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ tools: [] }),
      expect.objectContaining({ cacheRetention: "none", maxRetries: 0 }));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

describe.skipIf(!live)("P0 model observations (human semantic review required)", () => {
  let runtime: ModelRuntime;
  const output = process.env.P0_OUTPUT;
  const provider = process.env.P0_PROVIDER;
  const modelId = process.env.P0_MODEL;
  beforeAll(async () => {
    if (!output || !provider || !modelId || !(process.env.P0_CASE || process.env.P0_GROUP)) {
      throw new Error("Use P0_LIVE with P0_CASE or P0_GROUP, an explicit P0_PROVIDER/P0_MODEL and a new P0_OUTPUT path.");
    }
    checkPackets([...new Set(slots.map(s => s.c))], library);
    runtime = await ModelRuntime.create();
    const sha256 = createHash("sha256");
    for (const file of ["test/live/p0-preferences.cases.ts", "test/live/p0-preferences.live.test.ts"]) sha256.update(await readFile(file));
    await writeFile(output, JSON.stringify({ type: "schedule", revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      suiteSha256: sha256.digest("hex"), provider, modelId, ...sdkOptions, tools: [], systemPrompt,
      slots: slots.map(({ c, arm }) => ({ id: c.id, arm: arm.label, maxTokens: c.maxTokens ?? 2048 })) }) + "\n", { flag: "wx", mode: 0o600 });
  });

  it.each(slots)("$c.id / $arm.label", async ({ c, arm }) => {
    const model = runtime.getModel(provider!, modelId!);
    expect(model, "Use an authorized, locally configured model").toBeDefined();
    await runObservation(output!, c, arm, model!.id, (context, options) =>
      runtime.streamSimple(model!, context, options).result());
  }, 190_000);
});
