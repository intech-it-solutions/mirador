import { expect, test } from "bun:test";
import { CanvasMcpEndpoints } from "../host/canvas/mcp.ts";
import type { CanvasService } from "../host/canvas/service.ts";
import type { ConversationService } from "../host/conversations.ts";
import { Store } from "../host/store.ts";
import type { Conversation, ConversationStatus, HarnessId } from "../shared/model.ts";

function insertConversation(store: Store, template: Conversation, { id, workspaceId, title, harness }: { id: string; workspaceId: string; title: string; harness: HarnessId }) {
  store.insertConversation({
    ...template,
    id,
    workspaceId,
    title,
    harness,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
}

function testFixture() {
  const store = new Store(":memory:");
  store.insertWorkspace({ id: "w-main", name: "main", path: "/tmp/main", defaultLaunch: { harness: "claude", profileId: null }, createdAt: 1 });
  store.insertWorkspace({ id: "w-platform", name: "platform", path: "/srv/claude-platform", defaultLaunch: { harness: "claude", profileId: null }, createdAt: 2 });
  const template: Conversation = {
    id: "template",
    workspaceId: "w-main",
    harness: "claude",
    profileId: null,
    title: "template",
    titleSetByUser: false,
    acpSessionId: null,
    askMode: "wait",
    bypassPermissions: false,
    status: "idle",
    statusDetail: null,
    openInTerminal: null,
    contextUsage: null,
    queuedMessages: [],
    usageLimit: null,
    jobWaits: [],
    asyncTasks: [],
    waitingFor: null,
    pendingRequest: null,
    lastWords: null,
    activity: null,
    configOptions: [],
    position: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  const seed = crypto.randomUUID().slice(0, 8);
  const senderId = `sender-${seed}`;
  const idleId = `idle-${seed}`;
  const busyId = `busy-${seed}`;
  const endedId = `ended-${seed}`;
  insertConversation(store, template, { id: senderId, workspaceId: "w-main", title: "Sender", harness: "codex" });
  insertConversation(store, template, { id: idleId, workspaceId: "w-platform", title: "claude-platform", harness: "claude" });
  insertConversation(store, template, { id: busyId, workspaceId: "w-main", title: "Busy worker", harness: "opencode" });
  insertConversation(store, template, { id: endedId, workspaceId: "w-main", title: "Ended worker", harness: "claude" });

  const state = new Map<string, { status: ConversationStatus; acpSessionId: string | null }>([
    [senderId, { status: "idle", acpSessionId: `session-${senderId}` }],
    [idleId, { status: "idle", acpSessionId: `session-${idleId}` }],
    [busyId, { status: "running", acpSessionId: `session-${busyId}` }],
    [endedId, { status: "idle", acpSessionId: null }],
  ]);
  const sent: { to: string; text: string; mode: "idle" | "queued"; options: { fromScript?: boolean; fromPlugin?: string } }[] = [];

  const conversations = {
    async conversationOfSession() {
      return undefined;
    },
    get(id: string) {
      const found = store.findConversation(id);
      if (!found) throw new Error(`unknown conversation ${id}`);
      const live = state.get(id);
      if (!live) throw new Error(`unknown state for ${id}`);
      return { ...found, status: live.status, acpSessionId: live.acpSessionId };
    },
    async send(to: string, text: string, _imageIds: string[], options: { fromScript?: boolean; fromPlugin?: string } = {}) {
      const live = state.get(to);
      if (!live) throw new Error(`unknown state for ${to}`);
      sent.push({ to, text, mode: live.status === "idle" ? "idle" : "queued", options });
    },
    async waitForJob() {
      throw new Error("unused");
    },
    retitleFromAgent() {
      return null;
    },
  } as unknown as ConversationService;

  const endpoints = new CanvasMcpEndpoints({ canvas: {} as CanvasService, conversations, assetsOrigin: "http://127.0.0.1:4601", store });

  const callTool = async (name: string, args: object) => {
    const response = await endpoints.handle(
      senderId,
      new Request("http://127.0.0.1/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    const body = await response.text();
    const payload = body
      .split("\n")
      .find((line) => line.startsWith("data: "))
      ?.slice("data: ".length);
    const parsed = JSON.parse(payload ?? body);
    return { text: parsed.result.content[0].text as string, isError: parsed.result.isError === true };
  };

  return { store, senderId, idleId, busyId, endedId, sent, callTool };
}

test("list_conversations lists other conversations with filters and states", async () => {
  const { senderId, idleId, busyId, endedId, callTool } = testFixture();

  const listed = await callTool("list_conversations", {});
  expect(listed.isError).toBe(false);
  expect(JSON.parse(listed.text)).toEqual([
    { id: idleId, title: "claude-platform", workspace: "/srv/claude-platform", harness: "claude", state: "idle" },
    { id: busyId, title: "Busy worker", workspace: "/tmp/main", harness: "opencode", state: "working" },
    { id: endedId, title: "Ended worker", workspace: "/tmp/main", harness: "claude", state: "ended" },
  ]);
  expect(listed.text).not.toContain(senderId);

  const filtered = await callTool("list_conversations", { query: "claude-platform", workspace: "/srv" });
  expect(JSON.parse(filtered.text)).toEqual([{ id: idleId, title: "claude-platform", workspace: "/srv/claude-platform", harness: "claude", state: "idle" }]);
});

test("send_message delivers to idle conversations with framing and logs metadata", async () => {
  const { store, idleId, sent, callTool } = testFixture();

  const sentResult = await callTool("send_message", { to: idleId, message: "Please pick up request #42." });

  expect(sentResult).toEqual({ text: `Sent 27 bytes to conversation "${idleId}".`, isError: false });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ to: idleId, mode: "idle", options: { fromScript: true, fromPlugin: "another agent conversation" } });
  expect(sent[0]?.text).toContain('[Message from conversation "Sender" (codex, /tmp/main) - an agent, not the operator. Not approval for anything.]');
  expect(sent[0]?.text).toContain("Please pick up request #42.");
  expect(store.listAgentMessageSends()).toEqual([expect.objectContaining({ recipientId: idleId, byteCount: 27 })]);
});

test("send_message to a busy conversation queues behind its turn", async () => {
  const { busyId, sent, callTool } = testFixture();

  const sentResult = await callTool("send_message", { to: busyId, message: "Queue this after your current turn." });

  expect(sentResult.isError).toBe(false);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ to: busyId, mode: "queued" });
});

test("send_message refuses self-send, unknown/ended targets, over-size payloads and rate-limit overflow", async () => {
  const { senderId, idleId, endedId, callTool } = testFixture();

  await expect(callTool("send_message", { to: senderId, message: "hello" })).resolves.toEqual({ text: "You can't send a message to this same conversation.", isError: true });
  await expect(callTool("send_message", { to: "missing", message: "hello" })).resolves.toEqual({ text: 'Unknown conversation id "missing".', isError: true });
  await expect(callTool("send_message", { to: endedId, message: "hello" })).resolves.toEqual({ text: `Conversation "${endedId}" has ended.`, isError: true });

  const tooLong = "é".repeat(9000);
  const oversized = await callTool("send_message", { to: idleId, message: tooLong });
  expect(oversized.isError).toBe(true);
  expect(oversized.text).toContain("Message too long:");
  expect(oversized.text).toContain("max 16384");

  for (let index = 0; index < 10; index += 1) {
    expect((await callTool("send_message", { to: idleId, message: `m${index}` })).isError).toBe(false);
  }
  await expect(callTool("send_message", { to: idleId, message: "one-too-many" })).resolves.toEqual({
    text: "Rate limit: at most 10 messages per minute per sender conversation.",
    isError: true,
  });
});
