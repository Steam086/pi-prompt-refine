import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { fileURLToPath } from "node:url";

const scenes = {
  workflow: {
    user: "Why does the Refine overlay jump when I switch tabs?",
    assistant: "Each tab sizes the overlay to its content. Keep the layout compact and preserve the existing keybindings.",
    draft: "fix it and test it",
    prompt: "Keep the Refine overlay the same height across tabs. Preserve the compact layout and keybindings. Add a regression test for tab switching.",
    delay: 1600,
  },
  revise: {
    user: "The latest diff changes the scheduler's queue and dispatch loop. I want a second pair of eyes before merging.",
    assistant: "The review can focus on the queue and dispatch loop in the current diff.",
    draft: "review my code",
    prompt: "Review the scheduler diff for correctness and performance.",
    feedback: "Focus on performance.\nDon't modify any files.",
    revision: "Review the scheduler diff for performance regressions in the queue and dispatch loop. Report each finding with its impact and file and line number. Don't modify any files.",
  },
  compare: {
    user: "The scheduler slowed down after the queue change. Investigate before editing code. Keep the public API unchanged.",
    assistant: "We can compare the same benchmark on the baseline and current code.\n\nA CPU profile for each run will show where the extra time goes.",
    draft: "figure out why the scheduler got slower",
    prompt: `Investigate the scheduler slowdown after the queue change.

1. Benchmark the same workload before and after the change.
2. Capture CPU profiles for both runs.
3. Report the slowdown and name the bottleneck.

Keep the code and API intact.`,
    alternative: `Find what caused the scheduler slowdown. Keep the code and public API unchanged.

- Reproduce the slowdown against the baseline with the same benchmark settings.
- Compare CPU profiles for the queue and dispatch loop.
- Report the timing difference.
- Cite the profile evidence.`,
    delay: 2200,
  },
};

const scene = scenes[process.env.REFINE_DEMO_SCENE];
const writer = {
  id: "demo-writer",
  name: "Demo Writer",
  input: ["text"],
  reasoning: true,
  contextWindow: 32000,
  maxTokens: 2048,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const reviewer = { ...writer, id: "demo-reviewer", name: "Demo Reviewer", reasoning: false };
const provider = "demo";
const api = "local-demo";

function reply(text, model = writer) {
  return {
    role: "assistant", provider, model: model.id, api,
    content: [{ type: "text", text }], stopReason: "stop", timestamp: Date.now(),
    usage: { input: 0, output: 0, totalTokens: 0, cacheRead: 0, cacheWrite: 0,
      cost: { ...model.cost, total: 0 } },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const session = SessionManager.create(process.cwd(), process.argv[2]);
  session.appendMessage({ role: "user", content: scene.user, timestamp: Date.now() });
  session.appendMessage(reply(scene.assistant));
  process.stdout.write(session.getSessionFile());
}

export default function fixture(pi) {
  pi.registerProvider(provider, {
    baseUrl: "http://127.0.0.1:1",
    apiKey: "offline-demo",
    api,
    models: [writer, reviewer],
    streamSimple(model, ctx) {
      const content = ctx.messages.at(-1)?.content;
      const text = typeof content === "string" ? content : content?.find(block => block.type === "text")?.text;
      const request = text?.startsWith("{") ? JSON.parse(text) : undefined;
      const history = request?.conversation?.items;
      const hasSceneHistory = history?.some(item => item.role === "user" && item.text === scene.user)
        && history.some(item => item.role === "assistant" && item.text === scene.assistant);
      const stream = createAssistantMessageEventStream();
      let textResponse = "This offline demo only answers the scripted input.";
      if (hasSceneHistory && request.operation === "refine" && request.draft === scene.draft) {
        const prompt = model.id === reviewer.id ? scene.alternative ?? scene.prompt : scene.prompt;
        textResponse = JSON.stringify({ prompt });
      } else if (hasSceneHistory && request.operation === "revise" && request.original_draft === scene.draft
        && scene.revision && (request.revision_instruction ?? "").includes(scene.feedback)) {
        textResponse = JSON.stringify({ prompt: scene.revision });
      }
      setTimeout(() => {
        stream.push({ type: "done", reason: "stop", message: reply(textResponse, model) });
        stream.end();
      }, model.id === reviewer.id ? 1200 : scene.delay ?? 1200);
      return stream;
    },
  });
}
