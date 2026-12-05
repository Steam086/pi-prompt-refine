import { constants } from "node:fs";
import { link, mkdir, open, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { metadataValidation, preferenceValidation, preferenceKey, resolvePreferenceSelection, type SelectedPreference, type PreferenceLibrary, type PreferenceMetadata, type PreferenceRepository, type PreferenceScope, type PreferenceValue, type RevisionPreference } from "./revision-preferences.js";
import { PreferenceDefaultsFile } from "./preference-defaults.js";
import { PreferenceUsageFile } from "./preference-usage.js";

export const BUILTIN_PREFERENCES: readonly RevisionPreference[] = [
  {
    scope: "builtin", id: "domain-terminology", version: 1, name: "Domain Terminology",
    body: `Explain established terms that help the user describe or understand this task. Draw from the original draft, the refined prompt, or directly relevant concepts not named in either.

Write in the user's conversational language. Use Key Terms when useful: usually two to four terms, each in its searchable spelling with a one-sentence plain-language definition. Use Ambiguities only for materially ambiguous or easily confused terms: distinguish the meanings briefly and leave the choice open when the supplied context does not settle it. If neither section is useful, say so in one short sentence. Do not pad the list, restate the task, or propose follow-up work.`,
    metadata: { kind: "result", activation: "manual", description: "Explain useful terms and distinguish meanings that could change how you understand the task." },
  },
  {
    scope: "builtin", id: "minimal-changes", version: 1, name: "Minimal Changes",
    body: "Make the smallest coherent changes that fully satisfy the requested outcome. Follow relevant existing patterns and preserve unrelated behavior. Add refactors, abstractions, dependencies, or files only when needed for this task. Keep explicitly requested restructuring in scope, and do not sacrifice correctness or necessary validation merely to minimize the diff.",
    metadata: { kind: "task", activation: "manual", description: "Keep changes focused on the requested outcome. Avoid unrelated refactors, abstractions, and dependencies." },
  },
  {
    scope: "builtin", id: "review-points", version: 1, name: "Review Points",
    body: "In the user's conversational language, identify up to three unresolved choices, material assumptions, or conflicting instructions that could change the task, scope, authorization, or deliverable. Use only the supplied input. Distinguish supported context from unresolved choices and briefly state the consequence. Do not invent issues, repeat resolved questions, or request details the main agent can obtain by ordinary inspection. If a saved preference conflicts with a current explicit requirement, note which requirement prevails without reopening the decision. Do not label compatible, explicitly selected requirements as unauthorized assumptions. Use one short sentence per bullet; if nothing material needs attention, say so in one short sentence. Keep this feedback out of the prompt.",
    metadata: { kind: "result", activation: "manual", description: "Before sending, review up to three unresolved choices, assumptions, or conflicts that could change the outcome." },
  },
  {
    scope: "builtin", id: "verify-results", version: 1, name: "Verify Results",
    body: "For implementation or other authorized execution tasks, verify the requested outcome with relevant checks proportionate to the change and its risks. Prefer existing tests or direct evidence; add tests only for changed behavior or a concrete uncovered risk. Report what was actually checked, the result, and any specific blocker. Once the necessary checks are sufficient, finish. For analysis-only tasks, perform relevant read-only evidence checks and describe validation that would require changes or experiments; preserve the task's authorization boundaries.",
    metadata: { kind: "task", activation: "manual", description: "Check the outcome in proportion to the task and distinguish completed checks from those still needed." },
  },
  {
    scope: "builtin", id: "plan-only", version: 1, name: "Plan Only",
    body: "Analyze the requested work and provide a concrete implementation plan. Use available read-only inspection where useful. Cover the affected areas, meaningful trade-offs, and suitable validation. Keep this round to analysis and planning without modifying files or applying changes, subject to the current draft and explicit editing corrections.",
    metadata: { kind: "task", activation: "manual", description: "Request read-only analysis and a plan when compatible with your current instructions. Pi tool permissions stay the same." },
  },
  {
    scope: "builtin", id: "long-running-task", version: 1, name: "Long-Running Task",
    body: "Work independently toward the requested outcome. Continue past intermediate findings and setbacks while a useful next step remains within the authorized scope and the user's limits. Take that step rather than merely suggesting it. Finish when the outcome is achieved or further work is unlikely to improve it materially. If progress requires a user decision or additional authorization, stop and explain what is needed.",
    metadata: { kind: "task", activation: "manual", description: "Continue through intermediate steps without pausing for confirmation. Stop when further work would not help or needs your input." },
  },
  {
    scope: "builtin", id: "evidence-based", version: 1, name: "Evidence-based",
    body: "Support material conclusions with identifiable evidence already supplied or obtainable within the task's existing authorization. Cite the relevant file, section, log excerpt, or source when it helps the user verify a claim. Distinguish observations, inferences, and unresolved assumptions. Do not invent sources, measurements, or completed checks, add redundant verification, or expand the task into browsing, tool use, experiments, or implementation. Omit unnecessary citations for translation, formatting, or strictly specified answer formats.",
    metadata: { kind: "task", activation: "manual", description: "Ground material conclusions in identifiable evidence and distinguish observations from inferences." },
  },
  {
    scope: "builtin", id: "what-changed", version: 1, name: "What Changed",
    body: "In the user's conversational language, describe up to three substantive changes visible in the prompt. Compare the draft with the candidate on initial Refine and the previous candidate with the final prompt on Revise. Report only changes relevant to the request. Do not restate the task, certify correctness or completeness, invent requirements, or suggest future work. If this revision only requests notes or there is no substantive change, say so in one short sentence. Keep this note out of the prompt.",
    metadata: { kind: "result", activation: "manual", description: "Review substantive wording or scope changes made by this refinement." },
  },
];

export const PREFERENCE_MAX_BYTES = 1024 * 1024;
export const PREFERENCE_MAX_ENTRIES = 500;
const scopes: PreferenceScope[] = ["project", "global"];
const starterIds = ["translate-prompt-to-english"];
const code = (error: unknown): string | undefined => (error as NodeJS.ErrnoException)?.code;
const message = (error: unknown): string => error instanceof Error ? error.message : "Unknown storage error";
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function decode(content: string, scope: PreferenceScope): RevisionPreference[] {
  const data: unknown = JSON.parse(content);
  if (!object(data) || (data.version !== 1 && data.version !== 2) || !Array.isArray(data.entries) || data.entries.length > PREFERENCE_MAX_ENTRIES) {
    throw new Error("Invalid or unsupported preference library; original file kept.");
  }
  const ids = new Set<string>();
  return data.entries.map((entry: unknown) => {
    if (!object(entry) || typeof entry.id !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(entry.id) || ids.has(entry.id) ||
      !Number.isSafeInteger(entry.version) || (entry.version as number) < 1 || typeof entry.name !== "string" || typeof entry.body !== "string" ||
      preferenceValidation({ name: entry.name, body: entry.body }) ||
      entry.metadata !== undefined && metadataValidation(entry.metadata, true)) throw new Error("Invalid preference entry; original file kept.");
    ids.add(entry.id);
    const metadata = entry.metadata as PreferenceMetadata | undefined;
    // Read old auto/match fields for compatibility, but never expose or execute them.
    // Loading does not rewrite the file; the next explicit mutation writes manual metadata.
    return { id: entry.id, version: entry.version as number, scope, name: entry.name, body: entry.body,
      ...(metadata ? { metadata: { description: metadata.description, kind: metadata.kind, activation: "manual" as const } } : {}) };
  });
}

/** Libraries are independent of sessions. All cooperating writers lock and re-read. */
export class PreferenceStore implements PreferenceRepository {
  private projectRoot?: Promise<string>;
  private catalog: PreferenceLibrary = { entries: [], errors: {} };
  private pendingUsage = new Set<Promise<void>>();
  constructor(private readonly agentDir: string, private readonly cwd: string,
    private readonly builtins: readonly RevisionPreference[] = []) {}

  private async path(scope: PreferenceScope, file = "prompt-refine-preferences.json"): Promise<string> {
    const root = scope === "project" ? join(await (this.projectRoot ??= realpath(this.cwd)), ".pi") : resolve(this.agentDir);
    return join(root, file);
  }

  private usageFile(): PreferenceUsageFile {
    return new PreferenceUsageFile(join(resolve(this.agentDir), "prompt-refine-preference-usage.json"));
  }

  private async usageKey(entry: Pick<RevisionPreference, "scope" | "id">): Promise<string> {
    if (entry.scope !== "project") return preferenceKey(entry);
    const root = await (this.projectRoot ??= realpath(this.cwd));
    return `project-${createHash("sha256").update(root).digest("hex")}:${entry.id}`;
  }

  recordSelection(entry: RevisionPreference): Promise<void> {
    const write = this.usageKey(entry).then((key) => this.usageFile().increment(key));
    this.pendingUsage.add(write);
    void write.then(() => this.pendingUsage.delete(write), () => this.pendingUsage.delete(write));
    return write;
  }

  async flushUsage(): Promise<void> {
    await Promise.allSettled(this.pendingUsage);
  }

  private async defaultsFile(scope: PreferenceScope): Promise<PreferenceDefaultsFile> {
    const name = scope === "project" ? "prompt-refine-preference-defaults.json" : "prompt-refine-global-preference-defaults.json";
    return new PreferenceDefaultsFile(await this.path(scope, name), scope);
  }

  private async read(path: string, scope: PreferenceScope): Promise<RevisionPreference[] | undefined> {
    let file;
    try { file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); }
    catch (error) { if (code(error) === "ENOENT") return undefined; throw error; }
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > PREFERENCE_MAX_BYTES) throw new Error("Preference library is not a regular file or exceeds 1 MiB.");
      const buffer = Buffer.alloc(PREFERENCE_MAX_BYTES + 1);
      let size = 0;
      while (size < buffer.length) {
        const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size > PREFERENCE_MAX_BYTES) throw new Error("Preference library exceeds 1 MiB.");
      return decode(buffer.toString("utf8", 0, size), scope);
    } finally { await file.close(); }
  }

  async load({ initializeStarters = false } = {}): Promise<PreferenceLibrary> {
    await this.flushUsage();
    const result: PreferenceLibrary = { entries: [], errors: {} };
    for (const scope of scopes) {
      try {
        const path = await this.path(scope);
        const entries = await this.read(path, scope);
        result.entries.push(...(entries ?? (scope === "global" && initializeStarters ? await this.initializeGlobal(path) : [])));
      } catch (error) { result.errors[scope] = `${scope}: ${message(error)}`; }
    }
    result.entries.push(...this.builtins.map(entry => structuredClone(entry)));
    for (const scope of scopes) {
      const field = scope === "project" ? "projectDefaults" : "globalDefaults";
      try {
        const defaults = await (await this.defaultsFile(scope)).load();
        if (!defaults.size) continue;
        if (scope === "project") result.projectOverrides = [...defaults].map(([key, enabled]) => ({ key, enabled }));
        else result.globalDefaults = [...defaults.keys()];
        const missing = [...defaults.keys()].filter((key) => !result.entries.some((entry) => preferenceKey(entry) === key));
        if (missing.length) result.errors[field] = `${missing.length} ${scope} default(s) unavailable or deleted; skipped. Remove in Preferences → Defaults.`;
      } catch (error) { result.errors[field] = `${scope} defaults: ${message(error)}`; }
    }
    try {
      const counts = await this.usageFile().load();
      const usage: Record<string, number> = {};
      for (const entry of result.entries) {
        const count = counts[await this.usageKey(entry)];
        if (count) usage[preferenceKey(entry)] = count;
      }
      if (Object.keys(usage).length) result.usage = usage;
    } catch (error) { result.errors.usage = `usage: ${message(error)}`; }
    this.catalog = structuredClone(result);
    return result;
  }

  /** Loaded on session start and library refresh; callers receive detached snapshots. */
  getDefaultPreferences(overrides?: ReadonlyMap<string, boolean>): SelectedPreference[] {
    return resolvePreferenceSelection(this.catalog, overrides);
  }

  async setProjectDefault(entry: RevisionPreference, enabled: boolean | undefined, { explicit = false } = {}): Promise<PreferenceLibrary> {
    const key = preferenceKey(entry);
    const library = await this.load();
    const available = library.entries.some((source) => preferenceKey(source) === key);
    if (enabled && !available) throw new Error("Library entry unavailable or deleted; default not enabled.");
    const globalEnabled = library.globalDefaults?.includes(key) ?? false;
    const globalKnown = entry.scope === "project" || !library.errors.globalDefaults || library.globalDefaults !== undefined;
    const inherit = !available || (!explicit && globalKnown && enabled === globalEnabled);
    await (await this.defaultsFile("project")).set(key, inherit ? undefined : enabled);
    return this.load();
  }

  async setGlobalDefault(entry: RevisionPreference, enabled: boolean): Promise<PreferenceLibrary> {
    if (entry.scope === "project") throw new Error("A project preference cannot be a global default.");
    const key = preferenceKey(entry);
    if (enabled && !(await this.load()).entries.some((source) => preferenceKey(source) === key)) {
      throw new Error("Library entry unavailable or deleted; default not enabled.");
    }
    await (await this.defaultsFile("global")).set(key, enabled);
    return this.load();
  }

  private async initializeGlobal(path: string): Promise<RevisionPreference[]> {
    const readCurrent = async () => await this.read(path, "global") ?? [];
    return this.withLock(path, async (temp) => {
      const existing = await this.read(path, "global");
      if (existing) return existing; // An existing empty library is intentional too.
      const catalog = decode(await readFile(new URL("../examples/prompt-refine-preferences.json", import.meta.url), "utf8"), "global");
      const entries = starterIds.map((id) => {
        const entry = catalog.find((item) => item.id === id);
        if (!entry?.metadata) throw new Error(`Missing bundled starter preference: ${id}`);
        // Fresh local identity; a project cannot pre-select a well-known starter ID.
        return { ...entry, id: randomUUID(), version: 1 };
      });
      await this.writeTemp(temp, entries);
      // Publish a complete file atomically, without replacing even a writer that bypassed the lock.
      try { await link(temp, path); }
      catch (error) { if (code(error) === "EEXIST") return readCurrent(); throw error; }
      return entries;
    }, readCurrent);
  }

  private async withLock<T>(path: string, action: (temp: string) => Promise<T>, onBusy?: () => Promise<T>): Promise<T> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const lockPath = `${path}.lock`;
    let lock;
    try { lock = await open(lockPath, "wx", 0o600); }
    catch (error) {
      if (code(error) === "EEXIST") {
        if (onBusy) return onBusy();
        throw new Error(`Library busy. Retry; if a writer crashed, remove ${lockPath} only after confirming no writer is active.`);
      }
      throw error;
    }
    const temp = `${path}.${randomUUID()}.tmp`;
    try { return await action(temp); }
    finally {
      await rm(temp, { force: true }).catch(() => undefined);
      await lock.close();
      await rm(lockPath, { force: true });
    }
  }

  private async writeTemp(path: string, entries: RevisionPreference[]): Promise<void> {
    if (entries.length > PREFERENCE_MAX_ENTRIES) throw new Error(`Library limit: ${PREFERENCE_MAX_ENTRIES} entries.`);
    const content = JSON.stringify({ version: entries.some((entry) => entry.metadata) ? 2 : 1,
      entries: entries.map(({ scope: _, ...entry }) => entry) }, null, 2) + "\n";
    if (Buffer.byteLength(content) > PREFERENCE_MAX_BYTES) throw new Error("Preference library exceeds 1 MiB.");
    await writeFile(path, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
  }

  private async mutate<T>(scope: PreferenceScope, change: (entries: RevisionPreference[]) => T): Promise<T> {
    const path = await this.path(scope);
    return this.withLock(path, async (temp) => {
      const entries = await this.read(path, scope) ?? [];
      const result = change(entries);
      await this.writeTemp(temp, entries);
      await rename(temp, path);
      return result;
    });
  }

  private current(entries: RevisionPreference[], expected: RevisionPreference): number {
    const index = entries.findIndex((entry) => entry.id === expected.id);
    const entry = entries[index];
    if (!entry || entry.version !== expected.version || entry.name !== expected.name || entry.body !== expected.body ||
      entry.metadata?.kind !== expected.metadata?.kind || entry.metadata?.description !== expected.metadata?.description ||
      entry.metadata?.activation !== expected.metadata?.activation) {
      throw new Error("Library entry changed or was deleted. Cancel this form, refresh, and edit again; your text is still here.");
    }
    return index;
  }

  async save(scope: PreferenceScope, value: PreferenceValue, expected?: RevisionPreference): Promise<RevisionPreference> {
    // Freeze before awaiting IO: callers cannot change the pending operation.
    value = structuredClone(value); expected = expected && structuredClone(expected);
    if (value.metadata === undefined && expected?.metadata) value.metadata = structuredClone(expected.metadata);
    const error = preferenceValidation(value);
    if (error) throw new Error(error);
    if (expected && expected.scope !== scope) throw new Error("Use Add and copy the text into a new entry in the other scope; Edit keeps the source scope.");
    return this.mutate(scope, (entries) => {
      const index = expected ? this.current(entries, expected) : entries.length;
      if (expected?.version === Number.MAX_SAFE_INTEGER) throw new Error("Use Add and copy the text into a new entry; this entry's version limit was reached.");
      const entry = { ...value, scope, id: expected?.id ?? randomUUID(), version: (expected?.version ?? 0) + 1 };
      entries[index] = entry;
      return { ...entry };
    });
  }

  async remove(expected: RevisionPreference): Promise<void> {
    // Match save(): nested metadata is part of the call-time conflict expectation.
    if (expected.scope === "builtin") throw new Error("Built-in preferences are read-only.");
    const scope = expected.scope;
    expected = structuredClone(expected);
    await this.mutate(scope, (entries) => { entries.splice(this.current(entries, expected), 1); });
  }
}
