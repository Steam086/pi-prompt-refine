import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { fileURLToPath } from "node:url";

const scene = {
  user: "Why does the Refine panel jump when I switch tabs?",
  assistant: "Each tab sets its own height. Keep the panel compact and the shortcuts unchanged.",
  draft: "fix it and test it",
  prompt: "Keep the Refine panel at a fixed height across tabs. Preserve the compact layout and keyboard shortcuts. Add a regression test for tab switching.",
};

const writer = {
  id: "demo-writer",
  name: "Demo Writer",
  input: ["text"],
  reasoning: true,
  contextWindow: 32000,
  maxTokens: 2048,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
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
    models: [writer],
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
        const note = request.result_note_requests?.[0];
        const additional = note && [{ id: note.id, text: "Replaced “it” with the panel height issue and named the test to add." }];
        textResponse = JSON.stringify({ prompt: scene.prompt, additional });
      }
      setTimeout(() => {
        stream.push({ type: "done", reason: "stop", message: reply(textResponse, model) });
        stream.end();
      }, 1000);
      return stream;
    },
  });
}
