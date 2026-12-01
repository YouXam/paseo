import { afterEach, describe, expect, it, vi } from "vitest";
import type { IdeLspPoll, IdePlugin } from "@/ide/plugin";
import { LspConnection, fileUri, normalizeUri, type LspDiagnostic } from "./connection";

interface Message {
  jsonrpc: "2.0";
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
}

/**
 * A language server behind the `paseo-ide` plugin's send/poll RPCs: answers `initialize` and
 * hovers, and can be made to exit, like a crashed server.
 */
function fakePlugin() {
  const sessions: { id: string; received: Message[]; outbox: unknown[]; alive: boolean }[] = [];
  let wake: (() => void) | null = null;
  const current = () => sessions.at(-1)!;
  const push = (message: unknown) => {
    current().outbox.push(message);
    wake?.();
  };
  const plugin: IdePlugin = {
    format: vi.fn(),
    lint: vi.fn(),
    problems: vi.fn(),
    search: vi.fn(),
    replace: vi.fn(),
    gitStatus: vi.fn(),
    gitStage: vi.fn(),
    gitLog: vi.fn(),
    gitBlame: vi.fn(),
    diffSides: vi.fn(),
    fileAtRev: vi.fn(async () => ({ status: "text" as const, content: "x = 1\n" })),
    lspOpen: vi.fn(async () => {
      sessions.push({ id: `s${sessions.length + 1}`, received: [], outbox: [], alive: true });
      return {
        status: "started" as const,
        sessionId: current().id,
        root: "/repo",
        server: "pyright-langserver",
        pythonPath: "/repo/.venv/bin/python",
      };
    }),
    lspSend: vi.fn(async ({ sessionId, messages }) => {
      const session = sessions.find((entry) => entry.id === sessionId)!;
      for (const message of messages as Message[]) {
        session.received.push(message);
        if (message.method === "initialize")
          push({
            jsonrpc: "2.0",
            id: message.id,
            result: { capabilities: { hoverProvider: true } },
          });
        if (message.method === "textDocument/hover")
          push({
            jsonrpc: "2.0",
            id: message.id,
            result: { contents: { kind: "markdown", value: "x: int" } },
          });
      }
      return { alive: session.alive };
    }),
    lspPoll: vi.fn(async ({ sessionId, cursor }): Promise<IdeLspPoll> => {
      const session = sessions.find((entry) => entry.id === sessionId)!;
      if (session.outbox.length === 0 && session.alive)
        await new Promise<void>((resolve) => (wake = resolve));
      const messages = session.outbox.splice(0);
      return {
        messages,
        cursor: cursor + messages.length,
        alive: session.alive || messages.length > 0,
        exit: null,
      };
    }),
    lspClose: vi.fn(async () => ({ ok: true as const })),
  };
  return {
    plugin,
    sessions,
    push,
    crash() {
      current().alive = false;
      wake?.();
    },
  };
}

const methodOf = (message: Message) => message.method;

async function settle() {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("LspConnection", () => {
  const connections: LspConnection[] = [];
  afterEach(() => {
    for (const connection of connections.splice(0)) connection.dispose();
    vi.useRealTimers();
  });

  function connect(plugin: IdePlugin) {
    const connection = new LspConnection(plugin, "/repo/sub", "python");
    connections.push(connection);
    connection.start();
    return connection;
  }

  it("initializes in the project root, then opens documents and answers requests", async () => {
    const server = fakePlugin();
    const connection = connect(server.plugin);
    const uri = fileUri("/repo/a.py");
    connection.openDocument(uri, "python", "x = 1\n");
    expect(await connection.whenReady()).toBe(true);
    await settle();
    const methods = server.sessions[0]!.received.map((message) => message.method);
    expect(methods.slice(0, 4)).toEqual([
      "initialize",
      "initialized",
      "workspace/didChangeConfiguration",
      "textDocument/didOpen",
    ]);
    const initialize = server.sessions[0]!.received[0]!.params as { rootUri: string };
    expect(initialize.rootUri).toBe("file:///repo");
    const hover = await connection.request<{ contents: { value: string } }>("textDocument/hover", {
      textDocument: { uri },
      position: { line: 0, character: 0 },
    });
    expect(hover.contents.value).toBe("x: int");
  });

  it("batches typing into one change and tells the server the project's interpreter", async () => {
    const server = fakePlugin();
    const connection = connect(server.plugin);
    const uri = fileUri("/repo/a.py");
    connection.openDocument(uri, "python", "x = 1\n");
    await connection.whenReady();
    connection.updateDocument(uri, "x = 12\n");
    connection.updateDocument(uri, "x = 123\n");
    await new Promise((resolve) => setTimeout(resolve, 200));
    await settle();
    const changes = server.sessions[0]!.received.filter(
      (message) => message.method === "textDocument/didChange",
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]!.params).toEqual({
      textDocument: { uri, version: 2 },
      contentChanges: [{ text: "x = 123\n" }],
    });

    server.push({
      jsonrpc: "2.0",
      id: 99,
      method: "workspace/configuration",
      params: { items: [{ section: "python" }] },
    });
    await settle();
    const answer = server.sessions[0]!.received.find(
      (message) => message.id === 99 && !message.method,
    );
    expect(answer?.result).toEqual([
      expect.objectContaining({ pythonPath: "/repo/.venv/bin/python" }),
    ]);
  });

  it("routes diagnostics to the document whatever the URI encoding", async () => {
    const server = fakePlugin();
    const connection = connect(server.plugin);
    const uri = fileUri("/repo/my file.py");
    const received: LspDiagnostic[][] = [];
    connection.onDiagnostics(uri, (diagnostics) => received.push(diagnostics));
    await connection.whenReady();
    const diagnostic = {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      message: "undefined",
      severity: 1,
    };
    server.push({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: { uri: "file:///repo/my%20file.py", diagnostics: [diagnostic] },
    });
    await settle();
    expect(received).toEqual([[diagnostic]]);
    expect(normalizeUri("file:///repo/my file.py")).toBe(uri);
  });

  it("restarts a server that exits and reopens its documents", async () => {
    const server = fakePlugin();
    const connection = connect(server.plugin);
    const uri = fileUri("/repo/a.py");
    connection.openDocument(uri, "python", "x = 1\n");
    await connection.whenReady();
    server.crash();
    await vi.waitFor(() => expect(server.sessions).toHaveLength(2), { timeout: 5000 });
    const methods = () => server.sessions[1]!.received.map(methodOf);
    await vi.waitFor(() => expect(methods()).toContain("textDocument/didOpen"));
    expect(connection.getState()).toEqual({ status: "ready", server: "pyright-langserver" });
  });

  it("reports a host without a language server", async () => {
    const server = fakePlugin();
    vi.mocked(server.plugin.lspOpen).mockResolvedValueOnce({
      status: "unavailable",
      reason: "install pyright",
    });
    const connection = connect(server.plugin);
    expect(await connection.whenReady()).toBe(false);
    expect(connection.getState()).toEqual({ status: "unavailable", reason: "install pyright" });
  });
});
