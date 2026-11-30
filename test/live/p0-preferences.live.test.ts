import type { AssistantMessage } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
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
function prepare(c: SemanticCase, arm: Arm, library: readonly RevisionPreference[]) {
  function resolve(id: PreferenceId) {
    const entry = library.find(e => e.id === id);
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

const schedule = cases.flatMap(c => arms(c).map(arm => ({ c, arm })));
const library = [...BUILTIN_PREFERENCES, translation];
const slots = schedule.filter(({ c }) => (!process.env.P0_CASE || c.id === process.env.P0_CASE) &&
  (!process.env.P0_GROUP || c.comparison.group === process.env.P0_GROUP));
const preflight = process.env.P0_PREFLIGHT === "1";
const live = process.env.P0_LIVE === "1";
if ((preflight || live) && !slots.length) throw new Error("No matching P0_CASE/P0_GROUP");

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

it("pairs synthetic inputs without changing drafts, history, output caps or unrelated instructions", () => {
  expect(new Set(cases.map(c => c.id)).size).toBe(cases.length);
  // Routing stand-ins for the pre-P0 checkout; never passed to the live runner.
  const routingFixtures: RevisionPreference[] = ["minimal-changes", "verify-results", "plan-only", "review-points"].map(id => ({
    scope: "builtin", version: 1, id, name: id, body: `fixture: ${id}`, metadata: { kind: id === "review-points" ? "result" : "task", activation: "manual", description: id },
  }));
  checkPackets(cases, [...library, ...routingFixtures]);
});

it.skipIf(!preflight)("prepares every scheduled arm with the installed preference bodies", () => {
  checkPackets([...new Set(slots.map(s => s.c))], library);
});

const systemPrompt = buildRefineSystemPrompt(false);
describe.skipIf(!live)("P0 model observations (human semantic review required)", () => {
  let runtime: ModelRuntime;
  const output = process.env.P0_OUTPUT;
  const provider = process.env.P0_PROVIDER;
  const modelId = process.env.P0_MODEL;
  beforeAll(async () => {
    if (preflight || !output || !provider || !modelId || !(process.env.P0_CASE || process.env.P0_GROUP)) {
      throw new Error("Use P0_LIVE alone with P0_CASE or P0_GROUP, an explicit P0_PROVIDER/P0_MODEL and a new P0_OUTPUT path.");
    }
    checkPackets([...new Set(slots.map(s => s.c))], library);
    runtime = await ModelRuntime.create();
    const sha256 = createHash("sha256");
    for (const file of ["test/live/p0-preferences.cases.ts", "test/live/p0-preferences.live.test.ts"]) sha256.update(await readFile(file));
    await writeFile(output, JSON.stringify({ type: "schedule", revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      suiteSha256: sha256.digest("hex"), provider, modelId, reasoning: "low", tools: [], maxRetries: 0, systemPrompt,
      slots: slots.map(({ c, arm }) => ({ id: c.id, arm: arm.label, maxTokens: c.maxTokens ?? 2048 })) }) + "\n", { flag: "wx", mode: 0o600 });
  });

  it.each(slots)("$c.id / $arm.label", async ({ c, arm }) => {
    const model = runtime.getModel(provider!, modelId!);
    expect(model, "Use an authorized, locally configured model").toBeDefined();
    const { input, notes } = prepare(c, arm, library);
    const timestamp = Date.now();
    const record = { id: c.id, group: c.comparison.group, arm: arm.label, selected: arm.ids, timestamp, input: JSON.parse(input) };
    let response: AssistantMessage;
    try {
      response = await runtime.streamSimple(model!, { systemPrompt, tools: [], messages: [{ role: "user", content: input, timestamp }] },
        { maxTokens: c.maxTokens ?? 2048, reasoning: "low", maxRetries: 0, signal: AbortSignal.timeout(180_000) }).result();
    } catch (error) {
      await appendFile(output!, JSON.stringify({ ...record, elapsedMs: Date.now() - timestamp, failure: "provider exception" }) + "\n");
      throw error;
    }
    const raw = finalResponseText(response.content);
    const parsed = parseRefineOutput(raw, notes);
    const toolCall = response.content.some(block => block.type === "toolCall");
    let validJson = true;
    try { JSON.parse(raw); } catch { validJson = false; }
    const missingLiterals = parsed ? c.literals?.filter(value => !parsed.text.includes(value)) ?? [] : null;
    await appendFile(output!, JSON.stringify({ ...record, elapsedMs: Date.now() - timestamp, model: model!.id, stopReason: response.stopReason, toolCall,
      usage: response.usage, raw, validJson, prompt: parsed?.text ?? null, notes: parsed?.additional,
      unavailableNotes: parsed ? parsed.additional?.filter(n => !n.text).map(n => n.name) ?? [] : null, missingLiterals,
      ...(c.comparison.group === "notes-only" ? { previousCandidatePreserved: parsed?.text === c.previous } : {}) }) + "\n");
    expect(response.stopReason).toBe("stop");
    expect(toolCall).toBe(false);
    expect(parsed).toBeDefined();
    expect(missingLiterals).toEqual([]);
    if (c.comparison.group === "notes-only") expect(parsed?.text).toBe(c.previous);
  }, 190_000);
});
