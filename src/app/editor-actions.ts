import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { formatBindingKey } from "../key-hints.js";
import type { ConfigReader } from "../config.js";
import type { RefineController } from "../controller.js";
import type { CandidateToken } from "../request-types.js";
import type { Notify, NotifyIfSameSession } from "./contracts.js";
import { prepareSkillWrite, type NativeSkill, type createSkillSelections } from "./skills.js";

export function acceptanceNotice(undoKey?: string, noteIndex?: number): string {
  const target = noteIndex === undefined ? "Result" : "Result and selected note";
  return `${target} in editor, not sent. ${undoKey ? formatBindingKey(undoKey) : "/refine restore"} to undo.`;
}

interface EditorActionsDependencies {
  controller: Pick<RefineController,
    "acceptCandidate" | "getCandidate" | "getRestore" | "getRestoreToken" |
    "getRecord" | "isCandidateCurrent" | "isRestoreCurrent" | "restoreDraft" | "updateCandidate">;
  skills: Pick<ReturnType<typeof createSkillSelections>, "selected" | "check" | "recordAcceptance">;
  readConfig: ConfigReader<"maxDraftChars" | "maxOutputTokens">;
  useContext(ctx: ExtensionContext): void;
  notify: Notify;
  notifyIfSameSession: NotifyIfSameSession;
}

export function createEditorActions({ controller, skills, readConfig, useContext, notify, notifyIfSameSession }: EditorActionsDependencies) {
  function acceptIntoEditor(ctx: ExtensionContext, token: CandidateToken, currentDraft: string, confirmed: boolean, noteIndex?: number): boolean {
    if (!controller.isCandidateCurrent(token) || ctx.sessionManager.getSessionId() !== token.sessionId || ctx.ui.getEditorText() !== currentDraft) return false;
    const candidate = controller.getCandidate()!;
    const record = candidate.recordId === undefined ? undefined : controller.getRecord(candidate.recordId);
    const skill = record && skills.selected(record);
    let format = (text: string) => text;
    if (skill) {
      const unavailable = skills.check(skill);
      if (unavailable) { notify(ctx, unavailable + " Editor unchanged.", "warning"); return false; }
      const prepared = prepareSkillWrite(skill, candidate.draft, currentDraft, candidate.text);
      if ("error" in prepared) { notify(ctx, prepared.error, "warning"); return false; }
      format = prepared.format;
    }
    const accepted = controller.acceptCandidate(token, currentDraft, confirmed, text => ctx.ui.setEditorText(format(text)),
      { noteIndex, readEditor: () => ctx.ui.getEditorText() });
    if (accepted && skill) void skills.recordAcceptance(skill).catch(() => {
      notifyIfSameSession(token.sessionId, "Prompt accepted, but the skill acceptance count could not be saved.");
    });
    return accepted;
  }

  function applySkillToEditor(ctx: ExtensionContext, skill: NativeSkill, draft: string, current: () => boolean): string | undefined {
    const sessionId = ctx.sessionManager.getSessionId();
    if (!current() || ctx.ui.getEditorText() !== draft) return "The editor or conversation changed. Reopen Refine. Editor unchanged.";
    const unavailable = skills.check(skill);
    if (unavailable) return unavailable + " Editor unchanged.";
    const prepared = prepareSkillWrite(skill, draft, draft, draft);
    if ("error" in prepared) return prepared.error;
    try { ctx.ui.setEditorText(prepared.format(draft)); }
    catch { return "Could not write the skill command to the Pi editor."; }
    void skills.recordAcceptance(skill).catch(() => {
      notifyIfSameSession(sessionId, "Skill added, but the skill acceptance count could not be saved.");
    });
    return undefined;
  }

  async function confirmCurrentDraft(ctx: ExtensionContext, currentDraft: string, purpose: string): Promise<boolean> {
    return ctx.ui.confirm(
      purpose,
      `Replace the main editor? Current draft:\n---\n${currentDraft}\n---\n\nCancelled if the draft or session changes during confirmation.`,
    );
  }

  function acceptCandidate(ctx: ExtensionContext, token: CandidateToken, undoKey?: string): void {
    useContext(ctx);
    if (!controller.isCandidateCurrent(token)) return;
    const candidate = controller.getCandidate();
    if (!candidate) return;
    const currentDraft = ctx.ui.getEditorText();
    if (currentDraft !== candidate.draft) {
      const record = candidate.recordId === undefined ? undefined : controller.getRecord(candidate.recordId);
      const skill = record && skills.selected(record);
      void confirmCurrentDraft(ctx, currentDraft, skill ? "Draft changed · " + skill.command : "Draft changed").then((confirmed) => {
        if (!confirmed) return;
        if (!controller.isCandidateCurrent(token) || ctx.ui.getEditorText() !== currentDraft) {
          notifyIfSameSession(token.sessionId, "Draft, candidate or session changed. Editor unchanged.");
          return;
        }
        const applied = acceptIntoEditor(ctx, token, currentDraft, true);
        if (applied) {
          notify(ctx, acceptanceNotice(undoKey), "info");
        }
      }).catch(() => notifyIfSameSession(token.sessionId, "Confirmation incomplete. Editor unchanged."));
      return;
    }
    if (!controller.isCandidateCurrent(token) || ctx.ui.getEditorText() !== currentDraft) return;
    const applied = acceptIntoEditor(ctx, token, currentDraft, true);
    if (applied) {
      notify(ctx, acceptanceNotice(undoKey), "info");
    }
  }

  async function editCandidate(ctx: ExtensionContext, token: CandidateToken): Promise<void> {
    if (!controller.isCandidateCurrent(token)) return;
    const candidate = controller.getCandidate();
    if (!candidate) return;
    const edited = await ctx.ui.editor("Edit candidate (cancel keeps original)", candidate.text);
    if (edited === undefined) return;
    if (!controller.isCandidateCurrent(token)) {
      notifyIfSameSession(token.sessionId, "Candidate or session changed. Edits not applied.");
      return;
    }
    const { maxDraftChars, maxOutputTokens } = readConfig();
    if (edited.length > Math.max(maxDraftChars, maxOutputTokens * 32)) {
      notify(ctx, "Edit too long. Candidate unchanged.", "warning");
      return;
    }
    if (!controller.updateCandidate(token, edited)) {
      notify(ctx, "Empty edit or stale candidate. Candidate unchanged.", "warning");
      return;
    }
    notify(ctx, "Candidate updated. Editor unchanged.", "info");
  }

  async function restoreDraft(ctx: ExtensionContext): Promise<void> {
    useContext(ctx);
    if (ctx.mode !== "tui") {
      notify(ctx, "Restore requires TUI mode.", "warning");
      return;
    }
    const token = controller.getRestoreToken();
    const snapshot = controller.getRestore();
    if (!token || !snapshot) {
      notify(ctx, "Nothing to restore.", "info");
      return;
    }
    const currentDraft = ctx.ui.getEditorText();
    let confirmedOverwrite = false;
    if (currentDraft !== snapshot.applied) {
      const confirmed = await confirmCurrentDraft(ctx, currentDraft, "Editor changed since acceptance");
      if (!confirmed) return;
      if (!controller.isRestoreCurrent(token) || ctx.ui.getEditorText() !== currentDraft) {
        notifyIfSameSession(token.sessionId, "Draft or session changed. Restore cancelled.");
        return;
      }
      confirmedOverwrite = true;
    }
    if (!controller.isRestoreCurrent(token) || ctx.ui.getEditorText() !== currentDraft) return;
    if (controller.restoreDraft(token, currentDraft, confirmedOverwrite, (text) => ctx.ui.setEditorText(text))) {
      notify(ctx, "Draft restored, not sent.", "info");
    }
  }

  return { acceptCandidate, acceptIntoEditor, applySkillToEditor, editCandidate, restoreDraft };
}
