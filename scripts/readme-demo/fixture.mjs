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
  context: {
    user: "Are both fixes on GitHub yet?",
    assistant: "Both fixes are merged into local main. We haven't pushed those commits to origin/main on GitHub yet.",
    draft: "push to GitHub",
    prompt: "Push the commits already merged into local main to origin/main on GitHub.",
  },
  revise: {
    user: "The latest diff changes the scheduler's queue and dispatch loop. I want a second pair of eyes before merging.",
    assistant: "The review can focus on the queue and dispatch loop in the current diff.",
    draft: "review my code",
    prompt: "Review the scheduler diff for correctness and performance.",
    feedback: "Focus on performance. Don't modify any files.",
    revision: "Review the scheduler diff for performance regressions in the queue and dispatch loop. Report each finding with its impact and file and line number. Don't modify any files.",
  },
  structured: {
    user: "The scheduler slowed down after the queue change. Investigate before editing code. Keep the public API unchanged.",
    assistant: "We can compare the same benchmark on the baseline and current code.\n\nA CPU profile for each run will show where the extra time goes.",
    draft: "figure out why the scheduler got slower",
    prompt: `## Task
Find out why the scheduler slowed down after the queue change.

## Requirements
Benchmark and profile the same workload on the baseline and current code.

## Constraints
Keep the public API unchanged. Leave the code untouched during investigation.

## Deliverables
Report the timing difference and the bottleneck shown by the profiles.`,
  },
};

const scene = scenes[process.env.REFINE_DEMO_SCENE];
const model = {
  id: "demo-writer",
  name: "Demo Writer",
  input: ["text"],
  reasoning: false,
  contextWindow: 32000,
  maxTokens: 2048,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const provider = "demo";
const api = "local-demo";

function reply(text) {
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
    models: [model],
    streamSimple(_model, ctx) {
      const content = ctx.messages.at(-1)?.content;
      const text = typeof content === "string" ? content : content?.find(block => block.type === "text")?.text;
      const request = text?.startsWith("{") ? JSON.parse(text) : undefined;
      const history = request?.conversation?.items;
      const hasSceneHistory = history?.some(item => item.role === "user" && item.text === scene.user)
        && history.some(item => item.role === "assistant" && item.text === scene.assistant);
      const stream = createAssistantMessageEventStream();
      let message = reply("This offline demo only answers the scripted input.");
      if (hasSceneHistory && request.operation === "refine" && request.draft === scene.draft) {
        message = reply(JSON.stringify({ prompt: scene.prompt }));
      } else if (hasSceneHistory && request.operation === "revise" && request.original_draft === scene.draft
        && scene.revision && (request.revision_instruction ?? "").includes(scene.feedback)) {
        message = reply(JSON.stringify({ prompt: scene.revision }));
      }
      setTimeout(() => {
        stream.push({ type: "done", reason: "stop", message });
        stream.end();
      }, scene.delay ?? 1200);
      return stream;
    },
  });
}
