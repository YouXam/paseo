import type { IdePlugin } from "@/ide/plugin";
import { WORKTREE } from "@/ide/plugin";

/** The JSON-RPC messages of the language server protocol, as far as this client reads them. */
interface LspMessage {
  jsonrpc: "2.0";
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface LspPosition {
  line: number;
  character: number;
}

export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

export interface LspDiagnostic {
  range: LspRange;
  severity?: 1 | 2 | 3 | 4;
  code?: string | number;
  source?: string;
  message: string;
  tags?: (1 | 2)[];
}

export type LspState =
  | { status: "starting" }
  | { status: "ready"; server: string }
  | { status: "unavailable"; reason: string }
  | { status: "failed"; reason: string };

const REQUEST_TIMEOUT_MS = 15_000;
/** Typing changes are sent this long after the last keystroke, together. */
const SYNC_DELAY_MS = 120;
const MAX_RESTARTS = 3;

/** The subset of client capabilities this client implements; servers only use what it declares. */
const CLIENT_CAPABILITIES = {
  general: { positionEncodings: ["utf-16"] },
  workspace: {
    configuration: true,
    workspaceFolders: true,
    didChangeConfiguration: { dynamicRegistration: true },
  },
  textDocument: {
    synchronization: { didSave: false, willSave: false, dynamicRegistration: false },
    hover: { contentFormat: ["markdown", "plaintext"] },
    definition: { linkSupport: false },
    declaration: { linkSupport: false },
    typeDefinition: { linkSupport: false },
    references: {},
    documentHighlight: {},
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    completion: {
      completionItem: {
        snippetSupport: true,
        documentationFormat: ["markdown", "plaintext"],
        deprecatedSupport: true,
        tagSupport: { valueSet: [1] },
        resolveSupport: { properties: ["documentation", "detail"] },
        labelDetailsSupport: true,
      },
      contextSupport: true,
    },
    signatureHelp: {
      signatureInformation: {
        documentationFormat: ["markdown", "plaintext"],
        parameterInformation: { labelOffsetSupport: true },
        activeParameterSupport: true,
      },
      contextSupport: true,
    },
    rename: { prepareSupport: true },
    codeAction: {
      codeActionLiteralSupport: {
        codeActionKind: { valueSet: ["quickfix", "refactor", "source", "source.organizeImports"] },
      },
      isPreferredSupport: true,
    },
    publishDiagnostics: { relatedInformation: false, tagSupport: { valueSet: [1, 2] } },
  },
  window: { workDoneProgress: false, showMessage: {} },
};

interface PendingRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

interface OpenDocument {
  languageId: string;
  version: number;
  text: string;
  references: number;
  /** Text not yet sent to the server. */
  pending: string | null;
}

export class LspRequestError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
  ) {
    super(message);
  }
}

/**
 * One language server session in a project, spoken to through the `paseo-ide` plugin: messages go
 * out in `send` batches and come back through a long poll. Restarts a crashed server and reopens
 * its documents.
 */
export class LspConnection {
  private state: LspState = { status: "starting" };
  private readonly stateListeners = new Set<() => void>();
  private readonly diagnosticListeners = new Map<
    string,
    Set<(diagnostics: LspDiagnostic[]) => void>
  >();
  private readonly diagnostics = new Map<string, LspDiagnostic[]>();
  private readonly pending = new Map<number, PendingRequest>();
  private readonly documents = new Map<string, OpenDocument>();
  private outbox: LspMessage[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private nextId = 1;
  private sessionId: string | null = null;
  private generation = 0;
  private restarts = 0;
  private disposed = false;
  private readyWaiters: (() => void)[] = [];
  root: string | null = null;
  pythonPath: string | null = null;
  serverCapabilities: Record<string, unknown> = {};

  constructor(
    private readonly plugin: IdePlugin,
    readonly cwd: string,
    readonly language: "python",
  ) {}

  getState = (): LspState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  };

  /** Resolves once the server answered `initialize`, or false when it never will. */
  whenReady(): Promise<boolean> {
    if (this.state.status === "ready") return Promise.resolve(true);
    if (this.state.status !== "starting") return Promise.resolve(false);
    return new Promise((resolve) =>
      this.readyWaiters.push(() => resolve(this.state.status === "ready")),
    );
  }

  start(): void {
    void this.open();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    const sessionId = this.sessionId;
    if (sessionId) {
      // Ask the server to exit; the plugin kills it if it does not.
      void this.plugin
        .lspSend({
          sessionId,
          messages: [
            { jsonrpc: "2.0", id: this.nextId++, method: "shutdown" },
            { jsonrpc: "2.0", method: "exit" },
          ],
        })
        .catch(() => undefined)
        .finally(() => void this.plugin.lspClose({ sessionId }).catch(() => undefined));
    }
    this.rejectPending("The language server connection closed");
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.stateListeners.clear();
    this.diagnosticListeners.clear();
  }

  request<T>(method: string, params: unknown, signal?: AbortSignal): Promise<T> {
    if (this.state.status !== "ready")
      return Promise.reject(new LspRequestError("Not ready", null));
    this.flushDocuments();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new LspRequestError(`${method} timed out`, null));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      signal?.addEventListener(
        "abort",
        () => {
          if (!this.pending.has(id)) return;
          clearTimeout(timer);
          this.pending.delete(id);
          this.enqueue({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id } });
          reject(new LspRequestError("Canceled", -32800));
        },
        { once: true },
      );
      this.enqueue({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    this.enqueue({ jsonrpc: "2.0", method, params });
  }

  /** Opens `uri` on the server, or adds a reference to an open document. */
  openDocument(documentUri: string, languageId: string, text: string): void {
    const uri = normalizeUri(documentUri);
    const existing = this.documents.get(uri);
    if (existing) {
      existing.references += 1;
      this.updateDocument(uri, text);
      return;
    }
    this.documents.set(uri, { languageId, version: 1, text, references: 1, pending: null });
    if (this.state.status === "ready") this.sendOpen(uri);
  }

  updateDocument(documentUri: string, text: string): void {
    const document = this.documents.get(normalizeUri(documentUri));
    if (!document || (document.pending ?? document.text) === text) return;
    document.pending = text;
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      this.flushDocuments();
    }, SYNC_DELAY_MS);
  }

  closeDocument(documentUri: string): void {
    const uri = normalizeUri(documentUri);
    const document = this.documents.get(uri);
    if (!document) return;
    document.references -= 1;
    if (document.references > 0) return;
    this.documents.delete(uri);
    this.diagnostics.delete(uri);
    if (this.state.status === "ready")
      this.notify("textDocument/didClose", { textDocument: { uri } });
  }

  onDiagnostics(documentUri: string, listener: (diagnostics: LspDiagnostic[]) => void): () => void {
    const uri = normalizeUri(documentUri);
    let listeners = this.diagnosticListeners.get(uri);
    if (!listeners) {
      listeners = new Set();
      this.diagnosticListeners.set(uri, listeners);
    }
    listeners.add(listener);
    const current = this.diagnostics.get(uri);
    if (current) listener(current);
    return () => listeners!.delete(listener);
  }

  /** A file under the project root, read from disk through the plugin. */
  async readWorktreeFile(uri: string): Promise<string | null> {
    if (!this.root || !uri.startsWith("file://")) return null;
    const path = decodeURIComponent(new URL(uri).pathname);
    const root = this.root.endsWith("/") ? this.root : `${this.root}/`;
    if (!path.startsWith(root)) return null;
    const side = await this.plugin.fileAtRev({
      cwd: this.root,
      rev: WORKTREE,
      path: path.slice(root.length),
    });
    return side.status === "text" ? side.content : null;
  }

  private setState(state: LspState): void {
    this.state = state;
    if (state.status !== "starting") {
      const waiters = this.readyWaiters;
      this.readyWaiters = [];
      for (const waiter of waiters) waiter();
    }
    for (const listener of this.stateListeners) listener();
  }

  private async open(): Promise<void> {
    const generation = ++this.generation;
    // Whatever was queued belonged to the previous server.
    this.outbox = [];
    this.setState({ status: "starting" });
    let opened;
    try {
      opened = await this.plugin.lspOpen({ cwd: this.cwd, language: this.language });
    } catch (error) {
      if (generation === this.generation)
        this.setState({ status: "failed", reason: errorText(error) });
      return;
    }
    if (generation !== this.generation) {
      if (opened.status === "started") void this.plugin.lspClose({ sessionId: opened.sessionId });
      return;
    }
    if (opened.status === "unavailable") {
      this.setState({ status: "unavailable", reason: opened.reason });
      return;
    }
    this.sessionId = opened.sessionId;
    this.root = opened.root;
    this.pythonPath = opened.pythonPath;
    void this.pollLoop(generation, opened.sessionId);
    const rootUri = fileUri(opened.root);
    const id = this.nextId++;
    const initialized = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("The language server did not start")),
        60_000,
      );
      this.pending.set(id, { resolve, reject, timer });
    });
    this.outbox.push({
      jsonrpc: "2.0",
      id,
      method: "initialize",
      params: {
        processId: null,
        clientInfo: { name: "Paseo" },
        rootUri,
        rootPath: opened.root,
        workspaceFolders: [{ uri: rootUri, name: opened.root.split("/").pop() ?? opened.root }],
        capabilities: CLIENT_CAPABILITIES,
        initializationOptions: {},
      },
    });
    this.flush();
    let result: { capabilities?: Record<string, unknown> };
    try {
      result = (await initialized) as { capabilities?: Record<string, unknown> };
    } catch (error) {
      if (generation === this.generation)
        this.setState({ status: "failed", reason: errorText(error) });
      return;
    }
    if (generation !== this.generation) return;
    this.serverCapabilities = result?.capabilities ?? {};
    this.outbox.push({ jsonrpc: "2.0", method: "initialized", params: {} });
    this.outbox.push({
      jsonrpc: "2.0",
      method: "workspace/didChangeConfiguration",
      params: { settings: this.settings() },
    });
    this.setState({ status: "ready", server: opened.server });
    for (const uri of this.documents.keys()) this.sendOpen(uri);
    this.flush();
  }

  private async pollLoop(generation: number, sessionId: string): Promise<void> {
    let cursor = 0;
    let failures = 0;
    while (generation === this.generation && !this.disposed) {
      let result;
      try {
        result = await this.plugin.lspPoll({ sessionId, cursor });
        failures = 0;
      } catch {
        // The connection to the host dropped; the session outlives a short outage.
        failures += 1;
        await delay(Math.min(10_000, 500 * failures));
        continue;
      }
      if (generation !== this.generation) return;
      cursor = result.cursor;
      for (const message of result.messages) this.receive(message as LspMessage);
      if (!result.alive) {
        this.serverExited(result.exit?.stderr ?? "");
        return;
      }
    }
  }

  private serverExited(stderr: string): void {
    if (this.disposed) return;
    this.sessionId = null;
    this.rejectPending("The language server stopped");
    for (const uri of this.diagnostics.keys()) this.publishDiagnostics(uri, []);
    if (this.restarts >= MAX_RESTARTS) {
      const detail = stderr.trim().split("\n").slice(-3).join("\n");
      this.setState({ status: "failed", reason: detail || "The language server stopped" });
      return;
    }
    this.restarts += 1;
    // Documents reopen once the new server is initialized.
    for (const document of this.documents.values()) {
      document.version = 1;
      if (document.pending !== null) {
        document.text = document.pending;
        document.pending = null;
      }
    }
    void delay(1_000 * this.restarts).then(() => this.open());
  }

  private receive(message: LspMessage): void {
    if (message.method && message.id !== undefined && message.id !== null) {
      this.enqueue({
        jsonrpc: "2.0",
        id: message.id,
        ...this.answer(message.method, message.params),
      });
      return;
    }
    if (message.method) {
      if (message.method === "textDocument/publishDiagnostics") {
        const params = message.params as { uri: string; diagnostics: LspDiagnostic[] };
        this.publishDiagnostics(params.uri, params.diagnostics);
      }
      return;
    }
    if (typeof message.id !== "number") return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error)
      pending.reject(new LspRequestError(message.error.message, message.error.code));
    else pending.resolve(message.result ?? null);
  }

  /** Answers the requests servers send clients. */
  private answer(
    method: string,
    params: unknown,
  ): { result: unknown } | { error: { code: number; message: string } } {
    switch (method) {
      case "workspace/configuration": {
        const items = (params as { items?: { section?: string }[] })?.items ?? [];
        return { result: items.map((item) => this.configurationSection(item.section)) };
      }
      case "workspace/workspaceFolders":
        return {
          result: this.root
            ? [{ uri: fileUri(this.root), name: this.root.split("/").pop() ?? this.root }]
            : null,
        };
      case "client/registerCapability":
      case "client/unregisterCapability":
      case "window/workDoneProgress/create":
      case "window/showMessageRequest":
        return { result: null };
      default:
        return { error: { code: -32601, message: `Unhandled method ${method}` } };
    }
  }

  private settings() {
    return {
      python: {
        ...(this.pythonPath ? { pythonPath: this.pythonPath } : {}),
        analysis: {
          autoSearchPaths: true,
          useLibraryCodeForTypes: true,
          diagnosticMode: "openFilesOnly",
        },
      },
      basedpyright: { analysis: { diagnosticMode: "openFilesOnly" } },
    };
  }

  private configurationSection(section: string | undefined): unknown {
    let value: unknown = this.settings();
    for (const key of section ? section.split(".") : []) {
      value =
        value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
    }
    return value ?? null;
  }

  private publishDiagnostics(uri: string, diagnostics: LspDiagnostic[]): void {
    const key = normalizeUri(uri);
    if (diagnostics.length) this.diagnostics.set(key, diagnostics);
    else this.diagnostics.delete(key);
    for (const listener of this.diagnosticListeners.get(key) ?? []) listener(diagnostics);
  }

  private sendOpen(uri: string): void {
    const document = this.documents.get(uri);
    if (!document) return;
    if (document.pending !== null) {
      document.text = document.pending;
      document.pending = null;
    }
    this.notify("textDocument/didOpen", {
      textDocument: {
        uri,
        languageId: document.languageId,
        version: document.version,
        text: document.text,
      },
    });
  }

  private flushDocuments(): void {
    if (this.state.status !== "ready") return;
    for (const [uri, document] of this.documents) {
      if (document.pending === null) continue;
      document.text = document.pending;
      document.pending = null;
      document.version += 1;
      this.outbox.push({
        jsonrpc: "2.0",
        method: "textDocument/didChange",
        params: {
          textDocument: { uri, version: document.version },
          contentChanges: [{ text: document.text }],
        },
      });
    }
    this.scheduleFlush();
  }

  private enqueue(message: LspMessage): void {
    this.outbox.push(message);
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushTimer || !this.outbox.length) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flush();
    }, 0);
  }

  private flush(): void {
    const sessionId = this.sessionId;
    if (!sessionId || !this.outbox.length) return;
    const messages = this.outbox;
    this.outbox = [];
    void this.plugin.lspSend({ sessionId, messages }).catch(() => {
      // The host is unreachable; the poll loop notices and the server restarts if it died.
    });
  }

  private rejectPending(reason: string): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new LspRequestError(reason, null));
      this.pending.delete(id);
    }
  }
}

export function fileUri(path: string): string {
  return `file://${path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")}`;
}

/** Servers and editors encode URIs differently (`%3A` or `:`); compare them decoded. */
export function normalizeUri(uri: string): string {
  if (!uri.startsWith("file://")) return uri;
  return fileUri(decodeURIComponent(uri.slice("file://".length)));
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface SharedConnection {
  connection: LspConnection;
  references: number;
  closeTimer: ReturnType<typeof setTimeout> | null;
}

const shared = new Map<string, SharedConnection>();
/** A released connection lingers this long, so switching tabs does not restart the server. */
const LINGER_MS = 60_000;

/** One language server per host, project and language, shared by every editor showing its files. */
export function acquireLspConnection(input: {
  serverId: string;
  cwd: string;
  language: "python";
  plugin: IdePlugin;
}): { connection: LspConnection; release(): void } {
  const key = `${input.serverId}\0${input.cwd}\0${input.language}`;
  let entry = shared.get(key);
  if (!entry || entry.connection.getState().status === "failed") {
    entry?.connection.dispose();
    entry = {
      connection: new LspConnection(input.plugin, input.cwd, input.language),
      references: 0,
      closeTimer: null,
    };
    shared.set(key, entry);
    entry.connection.start();
  }
  const current = entry;
  if (current.closeTimer) {
    clearTimeout(current.closeTimer);
    current.closeTimer = null;
  }
  current.references += 1;
  let released = false;
  return {
    connection: current.connection,
    release() {
      if (released) return;
      released = true;
      current.references -= 1;
      if (current.references > 0) return;
      current.closeTimer = setTimeout(() => {
        if (current.references > 0) return;
        if (shared.get(key) === current) shared.delete(key);
        current.connection.dispose();
      }, LINGER_MS);
    },
  };
}
