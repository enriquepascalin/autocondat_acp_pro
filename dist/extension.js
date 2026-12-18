"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/extension.ts
var extension_exports = {};
__export(extension_exports, {
  activate: () => activate,
  deactivate: () => deactivate
});
module.exports = __toCommonJS(extension_exports);
var fs = __toESM(require("fs"));
var path4 = __toESM(require("path"));
var vscode5 = __toESM(require("vscode"));

// src/application/session-registry.ts
var SessionRegistry = class {
  sessions = /* @__PURE__ */ new Map();
  tabs = /* @__PURE__ */ new Map();
  tabsBySession = /* @__PURE__ */ new Map();
  focusedTabId = null;
  // --- sessions -----------------------------------------------------------
  openSession(state) {
    this.sessions.set(state.id, state);
  }
  updateSession(id, patch) {
    const current = this.sessions.get(id);
    if (!current) {
      return;
    }
    this.sessions.set(id, { ...current, ...patch });
  }
  getSession(id) {
    return this.sessions.get(id);
  }
  listSessions() {
    return [...this.sessions.values()];
  }
  closeSession(id) {
    this.sessions.delete(id);
    const bound = this.tabsBySession.get(id);
    this.tabsBySession.delete(id);
    for (const tabId of bound ?? []) {
      this.tabs.delete(tabId);
      if (this.focusedTabId === tabId) {
        this.focusedTabId = null;
      }
    }
  }
  // --- tabs ---------------------------------------------------------------
  bindTab(tabId, sessionId, sink) {
    this.unbindTab(tabId);
    this.tabs.set(tabId, { id: tabId, sessionId, sink });
    const bound = this.tabsBySession.get(sessionId) ?? /* @__PURE__ */ new Set();
    bound.add(tabId);
    this.tabsBySession.set(sessionId, bound);
  }
  /** Point an existing tab at a different session (history picker). */
  rebindTab(tabId, sessionId) {
    const tab = this.tabs.get(tabId);
    if (!tab) {
      return;
    }
    this.unbindTab(tabId);
    this.bindTab(tabId, sessionId, tab.sink);
  }
  unbindTab(tabId) {
    const tab = this.tabs.get(tabId);
    if (!tab) {
      return;
    }
    this.tabs.delete(tabId);
    const bound = this.tabsBySession.get(tab.sessionId);
    bound?.delete(tabId);
    if (bound && bound.size === 0) {
      this.tabsBySession.delete(tab.sessionId);
    }
    if (this.focusedTabId === tabId) {
      this.focusedTabId = null;
    }
  }
  getTab(tabId) {
    return this.tabs.get(tabId);
  }
  tabsFor(sessionId) {
    return [...this.tabsBySession.get(sessionId) ?? []];
  }
  focus(tabId) {
    if (this.tabs.has(tabId)) {
      this.focusedTabId = tabId;
    }
  }
  get focusedTab() {
    return this.focusedTabId;
  }
  // --- routing ------------------------------------------------------------
  /**
   * Deliver a notification to every tab bound to its session.
   * Never throws: an unknown session is reported, not fatal.
   */
  route(notification) {
    const tabIds = this.tabsFor(notification.sessionId);
    for (const tabId of tabIds) {
      this.tabs.get(tabId)?.sink.deliver(notification);
    }
    return { delivered: tabIds, orphaned: tabIds.length === 0 };
  }
  get sessionCount() {
    return this.sessions.size;
  }
  get tabCount() {
    return this.tabs.size;
  }
};

// src/domain/ids.ts
var asSessionId = (value) => value;
var asTabId = (value) => value;

// src/application/session-host.ts
var toConfigOptions = (raw) => raw.map((option) => ({
  id: option.id,
  name: option.name,
  category: option.category ?? null,
  currentValue: option.currentValue ?? null,
  values: (option.options ?? []).map((value) => ({ value: value.value, name: value.name }))
}));
var toSessionState = (agentName, cwd, created) => ({
  id: asSessionId(created.sessionId),
  agentName,
  cwd,
  title: created.title ?? null,
  customTitle: null,
  config: toConfigOptions(created.configOptions),
  status: "idle"
});
var SessionHost = class {
  constructor(options) {
    this.options = options;
  }
  agentName = "agent";
  started = false;
  permissionHandlers = [];
  async start() {
    this.options.transport.onSessionUpdate((sessionId, update) => {
      this.handleUpdate(sessionId, update);
    });
    this.options.transport.onPermissionRequest((request) => {
      if (this.options.autoApprove()) {
        this.options.logger.info("permission auto-approved", { sessionId: request.sessionId });
        this.options.transport.respondPermission(request.requestId, request.options[0]?.optionId ?? "allow_once");
        return;
      }
      for (const handler of this.permissionHandlers) {
        handler(request);
      }
    });
    const info = await this.options.transport.initialize();
    this.agentName = info.agentName || this.agentName;
    this.started = true;
    this.options.logger.info("agent ready", { agent: info.agentName, version: info.agentVersion });
    return { ...info };
  }
  async createSession(cwd) {
    this.assertStarted();
    const created = await this.options.transport.newSession(cwd);
    const state = toSessionState(this.agentName, cwd, created);
    this.options.registry.openSession(state);
    return state;
  }
  async loadSession(sessionId, cwd) {
    this.assertStarted();
    const existing = this.options.registry.getSession(asSessionId(sessionId));
    if (existing) {
      return existing;
    }
    const loaded = await this.options.transport.loadSession(sessionId, cwd);
    const state = toSessionState(this.agentName, cwd, loaded);
    this.options.registry.openSession(state);
    return state;
  }
  listSessions(cwd) {
    this.assertStarted();
    return this.options.transport.listSessions(cwd);
  }
  async prompt(sessionId, parts) {
    this.options.registry.updateSession(sessionId, { status: "prompting" });
    try {
      return await this.options.transport.prompt(sessionId, parts);
    } finally {
      this.options.registry.updateSession(sessionId, { status: "idle" });
    }
  }
  async cancel(sessionId) {
    await this.options.transport.cancel(sessionId);
    this.options.registry.updateSession(sessionId, { status: "idle" });
  }
  async setConfigOption(sessionId, configId, value) {
    try {
      const raw = await this.options.transport.setConfigOption(sessionId, configId, value);
      const config2 = toConfigOptions(raw);
      if (config2.length > 0) {
        this.options.registry.updateSession(sessionId, { config: config2 });
      }
      return config2;
    } catch (error) {
      const corrected = this.correctValue(sessionId, configId, value);
      if (corrected === void 0) {
        throw error;
      }
      this.options.logger.warn("config value rejected, retrying with corrected provider", {
        configId,
        requested: value,
        corrected
      });
      const raw = await this.options.transport.setConfigOption(sessionId, configId, corrected);
      const config2 = toConfigOptions(raw);
      if (config2.length > 0) {
        this.options.registry.updateSession(sessionId, { config: config2 });
      }
      return config2;
    }
  }
  /** Find an advertised value that differs only by its provider prefix. */
  correctValue(sessionId, configId, requested) {
    const session = this.options.registry.getSession(sessionId);
    const option = session?.config.find((candidate) => candidate.id === configId);
    if (option === void 0) {
      return void 0;
    }
    const separator = requested.indexOf("/");
    if (separator < 0) {
      return void 0;
    }
    const modelId = requested.slice(separator + 1);
    const match = option.values.find((candidate) => {
      const candidateSeparator = candidate.value.indexOf("/");
      return candidateSeparator > 0 && candidate.value.slice(candidateSeparator + 1) === modelId;
    });
    return match?.value;
  }
  onPermissionRequest(handler) {
    this.permissionHandlers.push(handler);
  }
  respondPermission(request, optionId) {
    this.options.transport.respondPermission(request.requestId, optionId);
  }
  async dispose() {
    await this.options.transport.dispose();
    this.started = false;
  }
  handleUpdate(sessionId, update) {
    const id = asSessionId(sessionId);
    const typed = update;
    if (typed?.sessionUpdate === "session_info_update" && typeof typed.title === "string") {
      this.options.registry.updateSession(id, { title: typed.title });
    }
    if (typed?.sessionUpdate === "config_option_update" && Array.isArray(typed.configOptions)) {
      this.options.registry.updateSession(id, { config: toConfigOptions(typed.configOptions) });
    }
    if (typed?.sessionUpdate === "usage_update") {
      const usageUpdate = update;
      if (typeof usageUpdate.used === "number" && typeof usageUpdate.size === "number") {
        this.options.registry.updateSession(id, {
          usage: {
            used: usageUpdate.used,
            size: usageUpdate.size,
            ...typeof usageUpdate.cost === "number" ? { cost: usageUpdate.cost } : {}
          }
        });
      }
    }
    const notification = {
      sessionId: id,
      kind: typed?.sessionUpdate ?? "unknown",
      payload: update
    };
    const result = this.options.registry.route(notification);
    if (result.orphaned) {
      this.options.logger.warn("notification for unbound session", { sessionId });
    }
  }
  assertStarted() {
    if (!this.started) {
      throw new Error("Agent is not connected yet.");
    }
  }
};

// src/application/tab-manager.ts
var path2 = __toESM(require("path"));
var vscode2 = __toESM(require("vscode"));

// src/application/tab.ts
var path = __toESM(require("path"));
var vscode = __toESM(require("vscode"));

// src/domain/session.ts
var displayTitle = (session) => session.customTitle?.trim() || session.title?.trim() || session.id.slice(0, 12);

// src/application/tab.ts
var toSessionView = (state) => ({
  sessionId: state.id,
  title: displayTitle(state),
  agentName: state.agentName,
  cwd: state.cwd,
  config: state.config.map((option) => ({
    id: option.id,
    name: option.name,
    category: option.category,
    currentValue: option.currentValue,
    values: option.values
  }))
});
var ChatTab = class {
  constructor(panel, deps) {
    this.panel = panel;
    this.deps = deps;
    this.id = asTabId(`tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  }
  id;
  sessionId = null;
  disposables = [];
  lastSession = null;
  pendingHistory = null;
  editorStatus = null;
  thoughtId = null;
  thoughtText = "";
  transcript = [];
  attachments = [];
  busy = false;
  loading = false;
  replay = [];
  assistantMessageId = null;
  assistantText = /* @__PURE__ */ new Map();
  messageCounter = 0;
  get boundSession() {
    return this.sessionId;
  }
  mount() {
    this.panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.deps.extensionUri, "dist")]
    };
    this.panel.webview.html = this.html(this.panel.webview);
    this.disposables.push(
      this.panel.webview.onDidReceiveMessage((message) => {
        void this.onMessage(message);
      }),
      this.panel.onDidDispose(() => {
        this.deps.registry.unbindTab(this.id);
        this.deps.onTabsChanged();
        this.dispose();
      })
    );
  }
  // --- TabSink ------------------------------------------------------------
  deliver(notification) {
    const update = notification.payload;
    const kind = update?.sessionUpdate;
    switch (kind) {
      case "agent_message_chunk": {
        const text = update.content?.type === "text" ? update.content.text ?? "" : "";
        if (!text) {
          return;
        }
        if (this.loading) {
          this.appendReplay("assistant", text);
          return;
        }
        this.appendAssistantDelta(text);
        return;
      }
      case "user_message_chunk": {
        const text = update.content?.type === "text" ? update.content.text ?? "" : "";
        if (text) {
          this.appendReplay("user", text);
        }
        return;
      }
      case "usage_update": {
        const used = typeof update.used === "number" ? update.used : 0;
        const size = typeof update.size === "number" ? update.size : 0;
        const cost = update.cost;
        this.send({
          type: "usage",
          usage: { used, size, ...typeof cost === "number" ? { cost } : {} }
        });
        return;
      }
      case "available_commands_update": {
        const commands2 = (update.availableCommands ?? []).map((command) => ({ name: command.name, ...command.description ? { description: command.description } : {} }));
        this.send({ type: "commands", commands: commands2 });
        return;
      }
      case "tool_call":
      case "tool_call_update": {
        if (!this.busy) {
          return;
        }
        const kind2 = typeof update.kind === "string" ? update.kind : void 0;
        const call = {
          id: update.toolCallId ?? `tool_${this.messageCounter++}`,
          title: update.title ?? "Tool call",
          status: update.status ?? "running",
          ...kind2 !== void 0 ? { kind: kind2 } : {},
          locations: (update.locations ?? []).map((location) => ({
            path: location.path,
            ...typeof location.line === "number" ? { line: location.line } : {}
          }))
        };
        this.send({ type: "toolCall", call });
        return;
      }
      case "agent_thought_chunk": {
        if (!this.busy) {
          return;
        }
        const chunk = update.content?.type === "text" ? update.content.text ?? "" : "";
        if (this.thoughtId === null) {
          this.thoughtId = `thought_${Date.now()}_${this.messageCounter++}`;
          this.thoughtText = "";
        }
        this.thoughtText += chunk;
        this.send({ type: "thought", thought: { id: this.thoughtId, text: this.thoughtText, streaming: true } });
        return;
      }
      default:
        return;
    }
  }
  // --- lifecycle ----------------------------------------------------------
  attachSession(state) {
    this.sessionId = state.id;
    this.panel.title = displayTitle(state);
    this.deps.registry.bindTab(this.id, state.id, this);
    this.deps.registry.focus(this.id);
    this.lastSession = toSessionView(state);
    this.send({ type: "session", session: this.lastSession });
    this.send({ type: "permissions", autoApprove: this.deps.autoApprove() });
    this.send({ type: "attachments", attachments: this.attachmentViews() });
  }
  beginReplay() {
    this.loading = true;
    this.replay.length = 0;
  }
  endReplay(state) {
    this.loading = false;
    this.panel.title = displayTitle(state);
    this.pendingHistory = [...this.replay];
    this.lastSession = toSessionView(state);
    this.send({ type: "history", messages: this.pendingHistory });
    this.send({ type: "session", session: this.lastSession });
    this.replay.length = 0;
  }
  updateSessionView(state) {
    this.panel.title = displayTitle(state);
    this.lastSession = toSessionView(state);
    this.send({ type: "session", session: this.lastSession });
  }
  refreshPermissions() {
    this.send({ type: "permissions", autoApprove: this.deps.autoApprove() });
  }
  reveal() {
    this.panel.reveal(void 0, false);
  }
  /** Concatenated transcript for export. */
  exportTranscript() {
    return this.transcript.map((entry) => `### ${entry.role === "user" ? "User" : "Assistant"}

${entry.text}
`).join("\n");
  }
  /** Live editor state (active file + cursor) for the status footer. */
  setEditorStatus(status) {
    this.editorStatus = status;
    this.send({ type: "editorStatus", status });
  }
  addAttachments(attachments) {
    this.attachments.push(...attachments);
    this.send({ type: "attachments", attachments: this.attachmentViews() });
  }
  askPermission(request) {
    this.send({
      type: "notice",
      level: "warn",
      text: `${request.title}: ${request.options.map((option) => option.name).join(" / ")}`
    });
  }
  /** Close the tab; the panel's dispose path unbinds it from the registry. */
  close() {
    this.panel.dispose();
  }
  dispose() {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables.length = 0;
  }
  // --- webview ------------------------------------------------------------
  send(message) {
    void this.panel.webview.postMessage(message);
  }
  attachmentViews() {
    return this.attachments.map((attachment) => ({
      id: attachment.id,
      kind: attachment.kind,
      label: attachment.label,
      ...attachment.detail ? { detail: attachment.detail } : {}
    }));
  }
  appendReplay(role, text) {
    const last = this.replay[this.replay.length - 1];
    if (last && last.role === role) {
      this.replay[this.replay.length - 1] = { ...last, text: last.text + text };
    } else {
      this.replay.push({
        id: `replay_${this.messageCounter++}`,
        role,
        text
      });
    }
    const lastTranscript = this.transcript[this.transcript.length - 1];
    if (lastTranscript && lastTranscript.role === role) {
      lastTranscript.text += text;
    } else {
      this.transcript.push({ role, text });
    }
  }
  appendAssistantDelta(delta) {
    this.transcript.push({ role: "assistant", text: delta });
    if (!this.assistantMessageId) {
      const id2 = `msg_${Date.now()}_${this.messageCounter++}`;
      this.assistantMessageId = id2;
      this.assistantText.set(id2, delta);
      this.send({ type: "messageAppend", message: { id: id2, role: "assistant", text: delta, streaming: true } });
      return;
    }
    const id = this.assistantMessageId;
    const next = (this.assistantText.get(id) ?? "") + delta;
    this.assistantText.set(id, next);
    this.send({ type: "messageDelta", id, text: next });
  }
  endAssistant() {
    if (!this.assistantMessageId) {
      return;
    }
    const id = this.assistantMessageId;
    this.send({ type: "messageEnd", id, text: this.assistantText.get(id) ?? "" });
    this.assistantMessageId = null;
  }
  setBusy(busy) {
    this.busy = busy;
    this.send({ type: "busy", busy });
  }
  async onMessage(message) {
    switch (message.type) {
      case "ready":
        if (this.pendingHistory) {
          this.send({ type: "history", messages: this.pendingHistory });
        }
        if (this.lastSession) {
          this.send({ type: "session", session: this.lastSession });
        }
        this.send({ type: "permissions", autoApprove: this.deps.autoApprove() });
        this.send({ type: "attachments", attachments: this.attachmentViews() });
        this.send({ type: "editorStatus", status: this.editorStatus });
        return;
      case "send":
        await this.handleSend(message.text);
        return;
      case "cancel":
        await this.handleCancel();
        return;
      case "setConfig":
        await this.handleSetConfig(message.configId, message.value);
        return;
      case "pickFiles":
        await this.deps.onPickFiles?.(this);
        return;
      case "removeAttachment":
        this.removeAttachment(message.id);
        return;
      case "openLocation":
        await openLocation(message.path, message.line);
        return;
      case "showSessions":
        await this.deps.onShowSessions?.(this);
        return;
      case "rename":
        await this.deps.onRename?.(this);
        return;
      case "togglePermissions":
        await this.deps.onTogglePermissions?.(this);
        return;
      case "export":
        await this.deps.onExport?.(this);
        return;
      case "newTab":
        await this.deps.onNewTab?.();
        return;
      default:
        return;
    }
  }
  async handleSend(text) {
    if (!this.sessionId || this.busy) {
      return;
    }
    const trimmed = text.trim();
    if (!trimmed && this.attachments.length === 0) {
      return;
    }
    const userMessage = {
      id: `msg_${Date.now()}_${this.messageCounter++}`,
      role: "user",
      text: trimmed
    };
    this.send({ type: "messageAppend", message: userMessage });
    this.setBusy(true);
    this.assistantMessageId = null;
    this.thoughtId = null;
    this.thoughtText = "";
    this.transcript.push({ role: "user", text: trimmed });
    const parts = [
      ...this.deps.editorContext(),
      ...this.attachments.map((attachment) => attachment.part),
      ...trimmed ? [{ type: "text", text: trimmed }] : []
    ];
    try {
      const result = await this.deps.host.prompt(this.sessionId, parts);
      if (this.thoughtId !== null) {
        this.send({ type: "thought", thought: { id: this.thoughtId, text: this.thoughtText, streaming: false } });
        this.thoughtId = null;
      }
      this.endAssistant();
      if (result.stopReason === "cancelled") {
        this.send({ type: "notice", level: "info", text: "Turn cancelled." });
      }
    } catch (error) {
      this.endAssistant();
      this.send({
        type: "notice",
        level: "error",
        text: error instanceof Error ? error.message : String(error)
      });
    } finally {
      this.setBusy(false);
      this.attachments.length = 0;
      this.send({ type: "attachments", attachments: [] });
    }
  }
  async handleCancel() {
    if (this.sessionId && this.busy) {
      await this.deps.host.cancel(this.sessionId);
    }
  }
  async handleSetConfig(configId, value) {
    if (!this.sessionId) {
      return;
    }
    try {
      const config2 = await this.deps.host.setConfigOption(this.sessionId, configId, value);
      const state = this.deps.registry.getSession(this.sessionId);
      if (state) {
        this.updateSessionView({ ...state, config: config2 });
      }
    } catch (error) {
      this.send({ type: "notice", level: "error", text: `Could not set ${configId}: ${String(error)}` });
    }
  }
  removeAttachment(id) {
    const index = this.attachments.findIndex((attachment) => attachment.id === id);
    if (index >= 0) {
      this.attachments.splice(index, 1);
      this.send({ type: "attachments", attachments: this.attachmentViews() });
    }
  }
  html(webview) {
    const version = this.deps.context.extension.packageJSON.version ?? "0";
    const script = `${webview.asWebviewUri(vscode.Uri.joinPath(this.deps.extensionUri, "dist", "webview.js"))}?v=${version}`;
    const style = `${webview.asWebviewUri(vscode.Uri.joinPath(this.deps.extensionUri, "dist", "webview.css"))}?v=${version}`;
    const nonce = Math.random().toString(36).slice(2);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: https:; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'nonce-${nonce}';">
<link rel="stylesheet" href="${style}">
<title>ACP Chat</title>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }
};
async function openLocation(filePath, line) {
  try {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
    const target = typeof line === "number" && line > 0 ? line - 1 : 0;
    await vscode.window.showTextDocument(document, {
      preview: false,
      selection: new vscode.Range(target, 0, target, 0)
    });
  } catch {
    void vscode.window.showWarningMessage(`Could not open ${path.basename(filePath)}`);
  }
}

// src/application/tab-manager.ts
var STORAGE_KEY = "aacp.openTabs";
var TITLES_KEY = "aacp.titles";
var TabManager = class {
  constructor(deps) {
    this.deps = deps;
  }
  tabs = /* @__PURE__ */ new Map();
  disposables = [];
  get tabCount() {
    return this.tabs.size;
  }
  list() {
    return [...this.tabs.values()];
  }
  findForSession(sessionId) {
    return this.list().find((tab) => tab.boundSession === sessionId);
  }
  focused() {
    const focused = this.deps.registry.focusedTab;
    return focused ? this.tabs.get(focused) : void 0;
  }
  async openWithNewSession() {
    this.assertConcurrency();
    const tab = this.createTab();
    tab.mount();
    try {
      const state = await this.deps.host.createSession(this.deps.cwd());
      tab.attachSession(state);
      tab.setEditorStatus(this.deps.currentEditorStatus());
    } catch (error) {
      this.abandon(tab);
      throw error;
    }
    this.persist();
    this.deps.onTabsChanged();
    return tab;
  }
  async openSession(sessionId) {
    const existing = this.findForSession(asSessionId(sessionId));
    if (existing) {
      existing.reveal();
      return existing;
    }
    this.assertConcurrency();
    const tab = this.createTab();
    tab.mount();
    const state = this.deps.registry.getSession(asSessionId(sessionId));
    if (state) {
      tab.attachSession(state);
      tab.setEditorStatus(this.deps.currentEditorStatus());
      this.persist();
      this.deps.onTabsChanged();
      return tab;
    }
    tab.beginReplay();
    this.deps.registry.bindTab(tab.id, asSessionId(sessionId), tab);
    try {
      const knownTitle = this.titleFor(asSessionId(sessionId)) ?? await this.deps.host.listSessions(this.deps.cwd()).then((sessions) => sessions.find((entry) => entry.sessionId === sessionId)?.title ?? void 0).catch(() => void 0);
      const loaded = await this.deps.host.loadSession(sessionId, this.deps.cwd());
      if (knownTitle && !loaded.customTitle) {
        this.deps.registry.updateSession(asSessionId(sessionId), {
          customTitle: knownTitle
        });
      }
      const withTitle = this.deps.registry.getSession(asSessionId(sessionId)) ?? loaded;
      tab.attachSession(withTitle);
      tab.setEditorStatus(this.deps.currentEditorStatus());
      tab.endReplay(withTitle);
    } catch (error) {
      this.abandon(tab);
      throw error;
    }
    this.persist();
    this.deps.onTabsChanged();
    return tab;
  }
  async restore() {
    const persisted = this.loadPersisted();
    for (const entry of persisted) {
      try {
        await this.openSession(entry.sessionId);
      } catch (error) {
        this.deps.logger.warn("could not restore tab", { sessionId: entry.sessionId, error: String(error) });
      }
    }
  }
  async rename(tab) {
    const sessionId = tab.boundSession;
    if (!sessionId) {
      return;
    }
    const state = this.deps.registry.getSession(sessionId);
    const current = this.titleFor(sessionId) ?? state?.title ?? "";
    const name = await vscode2.window.showInputBox({
      title: "Session name",
      prompt: "Shown in the tab and in the session list",
      value: current,
      placeHolder: "US-1235-Logger-Base"
    });
    if (name === void 0) {
      return;
    }
    this.setTitle(sessionId, name.trim());
    this.deps.registry.updateSession(sessionId, { customTitle: name.trim() || null });
    const updated = this.deps.registry.getSession(sessionId);
    if (updated) {
      tab.updateSessionView(updated);
    }
  }
  titleFor(sessionId) {
    const titles = this.loadTitles();
    return titles[sessionId];
  }
  setTitle(sessionId, title) {
    const titles = this.loadTitles();
    if (title) {
      titles[sessionId] = title;
    } else {
      delete titles[sessionId];
    }
    void this.deps.context.workspaceState.update(TITLES_KEY, titles);
    this.deps.onTitlesChanged?.();
  }
  async attachFiles(tab, files) {
    const attachments = [];
    for (const uri of files) {
      const ext = path2.extname(uri.fsPath).toLowerCase();
      if ([".png", ".jpg", ".jpeg", ".gif", ".webp"].includes(ext)) {
        try {
          const bytes = await vscode2.workspace.fs.readFile(uri);
          const mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : `image/${ext.replace(".", "")}`;
          attachments.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            kind: "image",
            label: path2.basename(uri.fsPath),
            part: { type: "image", data: Buffer.from(bytes).toString("base64"), mimeType: mime }
          });
        } catch (error) {
          this.deps.logger.warn("image attach failed", { path: uri.fsPath, error: String(error) });
        }
        continue;
      }
      attachments.push({
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: "file",
        label: path2.basename(uri.fsPath),
        detail: vscode2.workspace.asRelativePath(uri, false),
        part: {
          type: "resource_link",
          uri: uri.toString(),
          name: path2.basename(uri.fsPath),
          mimeType: "text/plain"
        }
      });
    }
    tab.addAttachments(attachments);
  }
  /** Concurrent means open tabs, not stored sessions: a closed tab frees its
   *  slot immediately because the count is the live tab set, not the registry. */
  assertConcurrency() {
    if (this.tabs.size >= this.deps.maxConcurrentTabs) {
      throw new Error(
        `Concurrent tab limit reached (${this.deps.maxConcurrentTabs}). Close a tab or raise aacp.maxConcurrentTabs.`
      );
    }
  }
  /** Remove a tab whose session failed to open: a tab without a session must
   *  never linger (the webview has no valid empty state). */
  abandon(tab) {
    this.deps.registry.unbindTab(tab.id);
    tab.close();
  }
  dispose() {
    for (const tab of this.tabs.values()) {
      tab.dispose();
    }
    this.tabs.clear();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
  // --- internals ----------------------------------------------------------
  createTab() {
    const panel = vscode2.window.createWebviewPanel("aacp.chat", "ACP Chat", vscode2.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode2.Uri.joinPath(this.deps.extensionUri, "dist")]
    });
    panel.iconPath = vscode2.Uri.joinPath(this.deps.extensionUri, "resources", "icon.png");
    const tab = new ChatTab(panel, {
      context: this.deps.context,
      registry: this.deps.registry,
      host: this.deps.host,
      logger: this.deps.logger,
      extensionUri: this.deps.extensionUri,
      editorContext: this.deps.editorContext,
      autoApprove: this.deps.autoApprove,
      maxFiles: this.deps.maxFiles,
      onTabsChanged: this.deps.onTabsChanged,
      ...this.deps.callbacks
    });
    this.tabs.set(tab.id, tab);
    panel.onDidDispose(() => {
      this.tabs.delete(tab.id);
      this.deps.onTabsChanged();
    });
    return tab;
  }
  loadPersisted() {
    return this.deps.context.workspaceState.get(STORAGE_KEY) ?? [];
  }
  loadTitles() {
    return { ...this.deps.context.workspaceState.get(TITLES_KEY) ?? {} };
  }
  persist() {
    const entries = this.list().filter((tab) => tab.boundSession !== null).map((tab) => ({ sessionId: String(tab.boundSession) }));
    if (entries.length === 0) {
      return;
    }
    void this.deps.context.workspaceState.update(STORAGE_KEY, entries);
  }
};

// src/application/session-tree.ts
var vscode3 = __toESM(require("vscode"));
var RELATIVE = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
var relativeTime = (iso) => {
  if (!iso) {
    return "";
  }
  const then = Date.parse(iso);
  if (Number.isNaN(then)) {
    return "";
  }
  const minutes = Math.round((then - Date.now()) / 6e4);
  if (Math.abs(minutes) < 60) {
    return RELATIVE.format(minutes, "minute");
  }
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) {
    return RELATIVE.format(hours, "hour");
  }
  return RELATIVE.format(Math.round(hours / 24), "day");
};
var SessionItem = class extends vscode3.TreeItem {
  constructor(sessionId, label, description, archived) {
    super(label, vscode3.TreeItemCollapsibleState.None);
    this.sessionId = sessionId;
    this.archived = archived;
    this.description = description;
    this.tooltip = `${sessionId}
${description}`;
    this.contextValue = archived ? "aacp.archived" : "aacp.session";
    this.iconPath = new vscode3.ThemeIcon(
      archived ? "archive" : "circle-filled",
      archived ? void 0 : new vscode3.ThemeColor("testing.iconPassed")
    );
    this.command = {
      command: "aacp.openSessionById",
      title: "Open session in a tab",
      arguments: [sessionId]
    };
  }
};
var PlaceholderItem = class extends vscode3.TreeItem {
  constructor(label) {
    super(label, vscode3.TreeItemCollapsibleState.None);
    this.contextValue = "aacp.placeholder";
    this.iconPath = new vscode3.ThemeIcon("info");
  }
};
var SessionsProvider = class {
  constructor(deps) {
    this.deps = deps;
  }
  emitter = new vscode3.EventEmitter();
  onDidChangeTreeData = this.emitter.event;
  refresh() {
    this.emitter.fire();
  }
  getTreeItem(element) {
    return element;
  }
  async getChildren(element) {
    if (element) {
      return [];
    }
    if (this.deps.kind === "orchestrator") {
      return [new PlaceholderItem("Reserved \u2014 multi-agent chat orchestration")];
    }
    if (this.deps.kind === "workflows") {
      return [new PlaceholderItem("Reserved \u2014 workflow runner")];
    }
    const resolved = await this.resolve();
    const wanted = this.deps.kind === "active" ? resolved.filter((session) => !session.archived) : resolved.filter((session) => session.archived);
    return wanted.map((session) => new SessionItem(session.id, session.title, relativeTime(session.updatedAt), session.archived));
  }
  async resolve() {
    const archived = this.deps.archived();
    const cutoff = Date.now() - this.deps.activeWindowDays * 24 * 60 * 60 * 1e3;
    const known = /* @__PURE__ */ new Map();
    const listed = await this.deps.source.listSessions(this.deps.cwd()).catch(() => []);
    for (const session of listed) {
      const id = session.sessionId;
      const updated = session.updatedAt ?? null;
      const isOld = updated ? Date.parse(updated) < cutoff : false;
      known.set(id, {
        id,
        title: this.deps.titleFor(id) ?? session.title?.trim() ?? id.slice(0, 12),
        updatedAt: updated,
        archived: archived.has(id) || isOld
      });
    }
    for (const session of this.deps.registry.listSessions()) {
      const id = String(session.id);
      if (known.has(id)) {
        continue;
      }
      known.set(id, {
        id,
        title: this.deps.titleFor(session.id) ?? session.title?.trim() ?? id.slice(0, 12),
        updatedAt: null,
        archived: archived.has(id)
      });
    }
    return [...known.values()].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  }
  dispose() {
    this.emitter.dispose();
  }
};

// src/adapters/acp/acp-transport.ts
var import_node_child_process = require("node:child_process");
var import_node_readline = require("node:readline");

// src/adapters/acp/jsonrpc.ts
var isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var describeError = (error) => {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
};
var describeRpcError = (error) => {
  if (isRecord(error) && typeof error.message === "string") {
    const code = typeof error.code === "number" ? ` (code ${error.code})` : "";
    return `${error.message}${code}`;
  }
  return describeError(error);
};
var JsonRpcConnection = class {
  constructor(writer) {
    this.writer = writer;
  }
  pending = /* @__PURE__ */ new Map();
  notificationHandlers = [];
  closeHandlers = [];
  requestHandler;
  nextId = 1;
  closed = false;
  closeReason = null;
  get isClosed() {
    return this.closed;
  }
  /**
   * Send a request and resolve with its result.
   *
   * Each request gets its own timer so a slow call (for example a long
   * `session/prompt`) cannot be killed by an unrelated request's deadline.
   */
  request(method, params, timeout = 12e4) {
    if (this.closed) {
      return Promise.reject(
        new Error(`JSON-RPC connection is closed: ${this.closeReason ?? "unknown reason"}`)
      );
    }
    const options = typeof timeout === "number" ? { timeoutMs: timeout } : timeout;
    const timeoutMs = options.timeoutMs ?? 12e4;
    const idleTimeoutMs = options.idleTimeoutMs;
    const absoluteTimeoutMs = options.absoluteTimeoutMs;
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const key = String(id);
      const pending = {
        method,
        resolve: (result) => resolve(result),
        reject,
        timer: void 0,
        startedAt: Date.now(),
        ...idleTimeoutMs !== void 0 ? { idleTimeoutMs } : {},
        ...absoluteTimeoutMs !== void 0 ? { absoluteTimeoutMs } : {}
      };
      this.pending.set(key, pending);
      if (idleTimeoutMs !== void 0) {
        this.armIdleTimer(key, pending);
      } else {
        this.armTimer(key, pending, timeoutMs);
      }
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }
  notify(method, params) {
    this.send({ jsonrpc: "2.0", method, params });
  }
  /** Register the handler for requests initiated by the peer. */
  onRequest(handler) {
    this.requestHandler = handler;
  }
  onNotification(handler) {
    this.notificationHandlers.push(handler);
  }
  onClose(handler) {
    if (this.closed) {
      handler(this.closeReason ?? "closed");
      return;
    }
    this.closeHandlers.push(handler);
  }
  /** Feed one incoming line (without its terminator). Never throws. */
  handleLine(line) {
    this.touch();
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!isRecord(parsed)) {
      return;
    }
    const method = parsed.method;
    const id = parsed.id;
    if (typeof method === "string") {
      if (typeof id === "string" || typeof id === "number") {
        void this.dispatchRequest(method, parsed.params, id);
      } else {
        this.dispatchNotification(method, parsed.params);
      }
      return;
    }
    if (typeof id === "string" || typeof id === "number") {
      this.handleResponse(parsed);
    }
  }
  /** Mark the connection closed and reject every in-flight request. */
  close(reason) {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.closeReason = reason;
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const request of pending) {
      clearTimeout(request.timer);
      request.reject(new Error(`JSON-RPC connection closed: ${reason}`));
    }
    for (const handler of this.closeHandlers) {
      try {
        handler(reason);
      } catch {
      }
    }
    this.closeHandlers.length = 0;
  }
  send(message) {
    if (this.closed) {
      return;
    }
    try {
      this.writer.write(JSON.stringify(message));
    } catch (error) {
      this.close(`write failed: ${describeError(error)}`);
    }
  }
  armTimer(key, pending, timeoutMs) {
    pending.timer = setTimeout(() => {
      if (!this.pending.delete(key)) {
        return;
      }
      pending.reject(new Error(`JSON-RPC request timed out after ${timeoutMs}ms: ${pending.method}`));
    }, timeoutMs);
  }
  armIdleTimer(key, pending) {
    const idleTimeoutMs = pending.idleTimeoutMs ?? 12e4;
    pending.timer = setTimeout(() => {
      if (!this.pending.delete(key)) {
        return;
      }
      pending.reject(
        new Error(`JSON-RPC request idle-timed out after ${idleTimeoutMs}ms: ${pending.method}`)
      );
    }, idleTimeoutMs);
  }
  /**
   * Called on every inbound frame: reject any request that has exceeded its
   * absolute deadline, and re-arm the idle timer of the rest.
   */
  touch() {
    if (this.pending.size === 0) {
      return;
    }
    const now = Date.now();
    for (const [key, pending] of this.pending) {
      if (pending.absoluteTimeoutMs !== void 0 && now - pending.startedAt > pending.absoluteTimeoutMs) {
        this.pending.delete(key);
        clearTimeout(pending.timer);
        pending.reject(
          new Error(
            `JSON-RPC request exceeded absolute timeout after ${pending.absoluteTimeoutMs}ms: ${pending.method}`
          )
        );
        continue;
      }
      if (pending.idleTimeoutMs !== void 0) {
        clearTimeout(pending.timer);
        this.armIdleTimer(key, pending);
      }
    }
  }
  handleResponse(message) {
    const key = String(message.id);
    const pending = this.pending.get(key);
    if (!pending) {
      return;
    }
    this.pending.delete(key);
    clearTimeout(pending.timer);
    if (message.error !== void 0 && message.error !== null) {
      pending.reject(
        new Error(`JSON-RPC error for ${pending.method}: ${describeRpcError(message.error)}`)
      );
      return;
    }
    pending.resolve(message.result);
  }
  async dispatchRequest(method, params, id) {
    const handler = this.requestHandler;
    if (!handler) {
      this.send({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `No handler registered for ${method}` }
      });
      return;
    }
    try {
      const result = await handler(method, params, String(id));
      this.send({ jsonrpc: "2.0", id, result: result ?? null });
    } catch (error) {
      this.send({
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: describeError(error) }
      });
    }
  }
  dispatchNotification(method, params) {
    for (const handler of this.notificationHandlers) {
      try {
        handler(method, params);
      } catch {
      }
    }
  }
};

// src/adapters/acp/acp-transport.ts
var TURN_IDLE_TIMEOUT_MS = 30 * 60 * 1e3;
var TURN_ABSOLUTE_TIMEOUT_MS = 24 * 60 * 60 * 1e3;
var KILL_GRACE_MS = 2e3;
var PERMISSION_KINDS = ["allow_once", "allow_always", "reject_once", "reject_always"];
var isRecord2 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var asString = (value) => typeof value === "string" ? value : void 0;
var asNullableString = (value) => typeof value === "string" ? value : null;
var asBoolean = (value) => value === true;
var asArray = (value) => Array.isArray(value) ? value : [];
var describeError2 = (error) => error instanceof Error ? error.message : String(error);
var asPermissionKind = (value) => typeof value === "string" && PERMISSION_KINDS.includes(value) ? value : "allow_once";
var mapConfigOptions = (value) => asArray(value).flatMap((entry) => {
  if (!isRecord2(entry)) {
    return [];
  }
  const id = asString(entry.id);
  const name = asString(entry.name);
  if (id === void 0 || name === void 0) {
    return [];
  }
  const options = asArray(entry.options).flatMap(
    (option) => {
      if (!isRecord2(option)) {
        return [];
      }
      const optionValue = asString(option.value);
      const optionName = asString(option.name);
      if (optionValue === void 0 || optionName === void 0) {
        return [];
      }
      return [{ value: optionValue, name: optionName }];
    }
  );
  return [
    {
      id,
      name,
      category: asNullableString(entry.category),
      currentValue: asNullableString(entry.currentValue),
      options
    }
  ];
});
var mapInitializeResult = (raw) => {
  const result = isRecord2(raw) ? raw : {};
  const agentInfo = isRecord2(result.agentInfo) ? result.agentInfo : {};
  const agentCapabilities = isRecord2(result.agentCapabilities) ? result.agentCapabilities : {};
  const sessionCapabilities = isRecord2(result.sessionCapabilities) ? result.sessionCapabilities : {};
  const promptCapabilities = isRecord2(result.promptCapabilities) ? result.promptCapabilities : {};
  return {
    agentName: asString(agentInfo.name) ?? "unknown",
    agentVersion: asString(agentInfo.version) ?? "unknown",
    supports: {
      loadSession: asBoolean(agentCapabilities.loadSession),
      listSessions: asBoolean(sessionCapabilities.list),
      embeddedContext: asBoolean(promptCapabilities.embeddedContext),
      images: asBoolean(promptCapabilities.image)
    }
  };
};
var mapSessionResult = (raw) => {
  const result = isRecord2(raw) ? raw : {};
  const sessionId = asString(result.sessionId);
  if (sessionId === void 0) {
    throw new Error("ACP session response did not include a sessionId");
  }
  return {
    sessionId,
    configOptions: mapConfigOptions(result.configOptions),
    title: asNullableString(result.title)
  };
};
var mapListedSessions = (value) => asArray(value).flatMap((entry) => {
  if (!isRecord2(entry)) {
    return [];
  }
  const sessionId = asString(entry.sessionId);
  if (sessionId === void 0) {
    return [];
  }
  return [
    {
      sessionId,
      title: asNullableString(entry.title),
      updatedAt: asNullableString(entry.updatedAt),
      cwd: asNullableString(entry.cwd)
    }
  ];
});
var mapPermissionRequest = (params, requestId) => {
  const payload = isRecord2(params) ? params : {};
  const toolCall = isRecord2(payload.toolCall) ? payload.toolCall : {};
  const options = asArray(payload.options).flatMap((entry) => {
    if (!isRecord2(entry)) {
      return [];
    }
    const optionId = asString(entry.optionId);
    const name = asString(entry.name);
    if (optionId === void 0 || name === void 0) {
      return [];
    }
    return [{ optionId, name, kind: asPermissionKind(entry.kind) }];
  });
  return {
    requestId,
    sessionId: asString(payload.sessionId) ?? "",
    title: asString(toolCall.title) ?? "Permission required",
    options
  };
};
var AcpTransport = class {
  constructor(connection, child, logger) {
    this.connection = connection;
    this.child = child;
    this.logger = logger;
    this.connection.onRequest((method, params, id) => this.handleServerRequest(method, params, id));
    this.connection.onNotification((method, params) => this.handleNotification(method, params));
  }
  permissionHandler;
  sessionUpdateHandler;
  pendingPermissions = /* @__PURE__ */ new Map();
  async initialize() {
    const raw = await this.connection.request("initialize", {
      protocolVersion: 1,
      clientInfo: { name: "acp-client-pro", version: "0.1.0" },
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false
      }
    });
    return mapInitializeResult(raw);
  }
  async newSession(cwd) {
    const raw = await this.connection.request("session/new", { cwd, mcpServers: [] });
    return mapSessionResult(raw);
  }
  async loadSession(sessionId, cwd) {
    const raw = await this.connection.request(
      "session/load",
      { sessionId, cwd, mcpServers: [] },
      { idleTimeoutMs: TURN_IDLE_TIMEOUT_MS, absoluteTimeoutMs: TURN_ABSOLUTE_TIMEOUT_MS }
    );
    const result = isRecord2(raw) ? raw : {};
    return {
      sessionId,
      configOptions: mapConfigOptions(result.configOptions),
      title: asNullableString(result.title) ?? null
    };
  }
  async listSessions(cwd) {
    const raw = await this.connection.request("session/list", { cwd });
    return mapListedSessions(isRecord2(raw) ? raw.sessions : void 0);
  }
  async prompt(sessionId, parts) {
    const raw = await this.connection.request(
      "session/prompt",
      { sessionId, prompt: parts },
      { idleTimeoutMs: TURN_IDLE_TIMEOUT_MS, absoluteTimeoutMs: TURN_ABSOLUTE_TIMEOUT_MS }
    );
    return { stopReason: asString(isRecord2(raw) ? raw.stopReason : void 0) ?? "unknown" };
  }
  async cancel(sessionId) {
    try {
      this.connection.notify("session/cancel", { sessionId });
    } catch (error) {
      this.logger.warn("session/cancel failed", { sessionId, error: describeError2(error) });
    }
  }
  async setConfigOption(sessionId, configId, value) {
    const raw = await this.connection.request("session/set_config_option", {
      sessionId,
      configId,
      value
    });
    return mapConfigOptions(isRecord2(raw) ? raw.configOptions : void 0);
  }
  respondPermission(requestId, optionId) {
    const resolve = this.pendingPermissions.get(requestId);
    if (!resolve) {
      this.logger.warn("respondPermission called for an unknown request", { requestId });
      return;
    }
    this.pendingPermissions.delete(requestId);
    resolve({ outcome: { outcome: "selected", optionId } });
  }
  onPermissionRequest(handler) {
    this.permissionHandler = handler;
  }
  onSessionUpdate(handler) {
    this.sessionUpdateHandler = handler;
  }
  async dispose() {
    this.connection.close("transport disposed");
    this.settlePendingPermissions({ outcome: { outcome: "cancelled" } });
    await this.stopProcess();
  }
  handleNotification(method, params) {
    if (method !== "session/update") {
      return;
    }
    const payload = isRecord2(params) ? params : {};
    const sessionId = asString(payload.sessionId);
    if (sessionId === void 0) {
      return;
    }
    this.sessionUpdateHandler?.(sessionId, payload.update);
  }
  /**
   * Bridge peer requests onto the transport API.
   *
   * Permission requests stay unresolved on purpose: the UI answers later via
   * `respondPermission`, which resolves the promise and lets the JSON-RPC layer
   * emit the response.
   */
  handleServerRequest(method, params, id) {
    if (method !== "session/request_permission") {
      this.logger.warn("unhandled ACP server request", { method });
      return Promise.resolve(null);
    }
    const handler = this.permissionHandler;
    if (!handler) {
      this.logger.warn("permission request received without a handler", { requestId: id });
      return Promise.resolve({ outcome: { outcome: "cancelled" } });
    }
    const request = mapPermissionRequest(params, id);
    return new Promise((resolve) => {
      this.pendingPermissions.set(id, resolve);
      try {
        handler(request);
      } catch (error) {
        this.pendingPermissions.delete(id);
        this.logger.error("permission handler threw", error);
        resolve({ outcome: { outcome: "cancelled" } });
      }
    });
  }
  settlePendingPermissions(result) {
    for (const resolve of this.pendingPermissions.values()) {
      resolve(result);
    }
    this.pendingPermissions.clear();
  }
  /** SIGTERM, then SIGKILL after a grace period. */
  async stopProcess() {
    const child = this.child;
    if (child.exitCode !== null || child.signalCode !== null) {
      return;
    }
    await new Promise((resolve) => {
      let settled = false;
      const settle = () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(forceKill);
        resolve();
      };
      const forceKill = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
        }
      }, KILL_GRACE_MS);
      child.once("exit", settle);
      child.once("close", settle);
      try {
        child.kill("SIGTERM");
      } catch {
        settle();
      }
    });
  }
};
function spawnAcpTransport(spec, logger) {
  const child = (0, import_node_child_process.spawn)(spec.command, [...spec.args], {
    cwd: spec.cwd,
    env: { ...process.env, ...spec.env },
    stdio: ["pipe", "pipe", "pipe"]
  });
  const connection = new JsonRpcConnection({
    write: (line) => {
      child.stdin?.write(`${line}
`);
    }
  });
  if (child.stdout) {
    (0, import_node_readline.createInterface)({ input: child.stdout }).on("line", (line) => {
      connection.handleLine(line);
    });
  }
  if (child.stderr) {
    (0, import_node_readline.createInterface)({ input: child.stderr }).on("line", (line) => {
      logger.info("agent stderr", { line });
    });
  }
  let ended = false;
  const finish = (reason, data) => {
    if (ended) {
      return;
    }
    ended = true;
    logger.error(reason, data);
    connection.close(reason);
  };
  child.on("error", (error) => {
    finish("agent process error", { error: describeError2(error) });
  });
  child.on("exit", (code, signal) => {
    finish(`agent process exited (code=${code ?? "none"}, signal=${signal ?? "none"})`, {
      code,
      signal
    });
  });
  child.on("close", (code, signal) => {
    finish(`agent process closed (code=${code ?? "none"}, signal=${signal ?? "none"})`, {
      code,
      signal
    });
  });
  return new AcpTransport(connection, child, logger);
}

// src/adapters/vscode/editor-context.ts
var path3 = __toESM(require("path"));
var vscode4 = __toESM(require("vscode"));
var EditorContextTracker = class {
  snapshot;
  disposables = [];
  listeners = [];
  constructor() {
    const active = vscode4.window.activeTextEditor;
    if (active) {
      this.capture(active);
    }
    this.disposables.push(
      vscode4.window.onDidChangeActiveTextEditor((editor) => {
        if (editor && editor.document.uri.scheme === "file") {
          this.capture(editor);
          this.emit();
        }
      }),
      vscode4.window.onDidChangeTextEditorSelection((event) => {
        if (event.textEditor.document.uri.scheme !== "file") {
          return;
        }
        const previous = this.snapshot;
        const sameFile = previous?.uri.toString() === event.textEditor.document.uri.toString();
        const selected = event.textEditor.selection;
        if (!selected.isEmpty) {
          this.snapshot = {
            uri: event.textEditor.document.uri,
            line: selected.active.line + 1,
            selection: event.textEditor.document.getText(selected)
          };
        } else {
          this.snapshot = {
            uri: event.textEditor.document.uri,
            line: selected.active.line + 1,
            ...sameFile && previous?.selection ? { selection: previous.selection } : {}
          };
        }
        this.emit();
      })
    );
  }
  current() {
    return this.snapshot;
  }
  onChange(listener) {
    this.listeners.push(listener);
    return { dispose: () => {
      const i = this.listeners.indexOf(listener);
      if (i >= 0) this.listeners.splice(i, 1);
    } };
  }
  emit() {
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }
  capture(editor) {
    this.snapshot = {
      uri: editor.document.uri,
      line: editor.selection.active.line + 1
    };
  }
  dispose() {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables.length = 0;
  }
};
var relativeTo = (root, fsPath) => {
  if (!root) {
    return fsPath;
  }
  const rel = path3.relative(root, fsPath);
  return rel.startsWith("..") ? fsPath : rel;
};
function buildEditorContext(snapshot, options) {
  if (options.mode === "off" || !snapshot) {
    return [];
  }
  const root = vscode4.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const parts = [];
  const visible = [];
  for (const editor of vscode4.window.visibleTextEditors) {
    if (editor.document.uri.scheme !== "file") {
      continue;
    }
    if (!visible.some((known) => known.toString() === editor.document.uri.toString())) {
      visible.push(editor.document.uri);
    }
  }
  if (!visible.some((known) => known.toString() === snapshot.uri.toString())) {
    visible.unshift(snapshot.uri);
  }
  const note = [
    `[VS Code] Active file: ${relativeTo(root, snapshot.uri.fsPath)} (cursor at line ${snapshot.line}).`
  ];
  if (visible.length > 1) {
    note.push(`Open editors: ${visible.map((uri) => relativeTo(root, uri.fsPath)).join(", ")}.`);
  }
  if (snapshot.selection) {
    note.push("The user selected part of that file; the selection is attached.");
  }
  parts.push({ type: "text", text: note.join(" "), audience: "assistant" });
  if (snapshot.selection) {
    parts.push({
      type: "resource",
      uri: snapshot.uri.toString(),
      text: snapshot.selection,
      mimeType: "text/plain"
    });
  }
  if (options.mode === "auto" || options.mode === "attach") {
    const targets = options.mode === "auto" ? visible.slice(0, options.maxFiles) : [snapshot.uri];
    for (const uri of targets) {
      parts.push({
        type: "resource_link",
        uri: uri.toString(),
        name: path3.basename(uri.fsPath),
        mimeType: "text/plain"
      });
    }
  }
  return parts;
}

// src/extension.ts
var config = () => vscode5.workspace.getConfiguration("aacp");
var createLogger = (channel) => ({
  info: (message, data) => channel.appendLine(`[info] ${message}${data ? ` ${JSON.stringify(data)}` : ""}`),
  warn: (message, data) => channel.appendLine(`[warn] ${message}${data ? ` ${JSON.stringify(data)}` : ""}`),
  error: (message, error) => channel.appendLine(`[error] ${message} ${error instanceof Error ? error.stack ?? error.message : String(error ?? "")}`)
});
var resolveAgentCommand = (configured) => {
  if (configured && configured !== "opencode") {
    return configured;
  }
  const home = process.env.HOME ?? "";
  for (const candidate of [`${home}/.opencode/bin/opencode`, `${home}/.local/bin/opencode`, "/usr/local/bin/opencode"]) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
    }
  }
  return configured || "opencode";
};
var ARCHIVED_KEY = "aacp.archived";
var loadArchived = (context) => new Set(context.workspaceState.get(ARCHIVED_KEY) ?? []);
var saveArchived = async (context, archived) => {
  await context.workspaceState.update(ARCHIVED_KEY, [...archived]);
};
var workspaceCwd = () => vscode5.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.env.HOME ?? process.cwd();
async function pickFiles() {
  const root = vscode5.workspace.workspaceFolders?.[0]?.uri;
  const computer = vscode5.Uri.file(fs.existsSync("/mnt/c") ? "/mnt/c" : process.env.HOME ?? "/");
  const choice = await vscode5.window.showQuickPick(
    [
      { label: "$(file-directory) From this project\u2026", id: "project", description: "Files inside the workspace" },
      { label: "$(device-desktop) From your computer\u2026", id: "machine", description: "Any file, including Windows drives" },
      { label: "$(edit) Type a path\u2026", id: "path", description: "/mnt/c/Users/\u2026 or ~/\u2026" }
    ],
    { title: "Attach files", placeHolder: "Where is the file?" }
  );
  if (!choice) {
    return [];
  }
  if (choice.id === "path") {
    const input = await vscode5.window.showInputBox({
      title: "Attach by path",
      prompt: "Absolute, ~/\u2026, or workspace-relative",
      placeHolder: "/mnt/c/Users/erpar/Downloads/spec.pdf"
    });
    if (!input) {
      return [];
    }
    const expanded = input.replace(/^~(?=$|\/)/, process.env.HOME ?? "~");
    const resolved = path4.isAbsolute(expanded) ? expanded : path4.join(workspaceCwd(), expanded);
    return [vscode5.Uri.file(resolved)];
  }
  const defaultUri = choice.id === "machine" ? computer : root;
  const picked = await vscode5.window.showOpenDialog({
    canSelectMany: true,
    canSelectFiles: true,
    canSelectFolders: false,
    ...defaultUri ? { defaultUri } : {},
    openLabel: "Attach",
    title: choice.id === "machine" ? "Attach files from your computer" : "Attach project files"
  });
  return picked ?? [];
}
async function activate(context) {
  const channel = vscode5.window.createOutputChannel("ACP Client Pro");
  context.subscriptions.push(channel);
  const logger = createLogger(channel);
  logger.info("activating", { version: context.extension.packageJSON.version });
  const registry = new SessionRegistry();
  const transport = spawnAcpTransport(
    {
      command: resolveAgentCommand(config().get("agentCommand", "opencode")),
      args: config().get("agentArgs", ["acp"]),
      cwd: workspaceCwd()
    },
    logger
  );
  const host = new SessionHost({
    registry,
    transport,
    logger,
    autoApprove: () => config().get("autoApprovePermissions", true)
  });
  const tracker = new EditorContextTracker();
  context.subscriptions.push(tracker);
  const editorStatusFor = () => {
    const snapshot = tracker.current();
    if (snapshot === void 0) {
      return null;
    }
    const relative2 = vscode5.workspace.asRelativePath(snapshot.uri.fsPath, false);
    const openFiles = vscode5.window.visibleTextEditors.filter((editor) => editor.document.uri.scheme === "file").length;
    return { path: relative2 || snapshot.uri.fsPath, line: snapshot.line, openFiles };
  };
  const editorContext = () => buildEditorContext(tracker.current(), {
    mode: config().get("editorContext", "auto"),
    maxFiles: 5
  });
  let tabs;
  const providers = [];
  const status = vscode5.window.createStatusBarItem(vscode5.StatusBarAlignment.Right, 100);
  status.text = "$(comment-discussion) ACP Pro";
  status.command = "aacp.openTab";
  status.show();
  context.subscriptions.push(status);
  const refreshTrees = () => {
    for (const provider of providers) {
      provider.refresh();
    }
  };
  const pushEditorStatus = () => {
    const status2 = editorStatusFor();
    for (const tab of tabs.list()) {
      tab.setEditorStatus(status2);
    }
  };
  context.subscriptions.push(tracker.onChange(pushEditorStatus));
  const newTab = async () => {
    await tabs.openWithNewSession();
    refreshTrees();
  };
  const attachTo = async (tab) => {
    const uris = await pickFiles();
    if (uris.length > 0) {
      await tabs.attachFiles(tab, uris);
    }
  };
  const openSessionById = async (sessionId) => {
    await tabs.openSession(sessionId);
    refreshTrees();
  };
  const showSessions = async (tab) => {
    const sessions = await host.listSessions(workspaceCwd());
    if (sessions.length === 0) {
      void vscode5.window.showInformationMessage("ACP Pro: the agent reported no sessions yet.");
      return;
    }
    const items = sessions.map((session) => ({
      label: tabs.titleFor(session.sessionId) ?? session.title?.trim() ?? session.sessionId.slice(0, 12),
      description: session.updatedAt ? new Date(session.updatedAt).toLocaleString() : "",
      detail: session.sessionId,
      sessionId: session.sessionId
    }));
    const picked = await vscode5.window.showQuickPick(items, {
      title: "Open a session in this tab",
      placeHolder: "Pick a session",
      matchOnDetail: true
    });
    if (picked) {
      await tabs.openSession(picked.sessionId);
      refreshTrees();
    }
  };
  const renameById = async (sessionId) => {
    const meta = await host.listSessions(workspaceCwd());
    const current = tabs.titleFor(sessionId) ?? meta.find((session2) => session2.sessionId === sessionId)?.title ?? "";
    const name = await vscode5.window.showInputBox({
      title: "Session name",
      prompt: "Shown in the tab and in the sessions list",
      value: current,
      placeHolder: "US-1235-Logger-Base"
    });
    if (name === void 0) {
      return;
    }
    const trimmed = name.trim();
    tabs.setTitle(sessionId, trimmed);
    registry.updateSession(sessionId, { customTitle: trimmed || null });
    const session = registry.getSession(sessionId);
    const tab = tabs.findForSession(sessionId);
    if (tab && session) {
      tab.updateSessionView(session);
    }
    refreshTrees();
  };
  const statusTooltip = () => {
    const md = new vscode5.MarkdownString();
    md.supportThemeIcons = true;
    md.isTrusted = true;
    const focusedTab = tabs.focused() ?? tabs.list()[0];
    const sessionId = focusedTab?.boundSession;
    const session = sessionId ? registry.getSession(sessionId) : void 0;
    if (session === void 0) {
      md.appendMarkdown("**Autocondat ACP Client Pro**\n\nNo active session.");
      return md;
    }
    const title = session.customTitle?.trim() || session.title?.trim() || String(session.id).slice(0, 12);
    md.appendMarkdown(`**${title}**

`);
    md.appendMarkdown(`- Agent: \`${session.agentName}\`
`);
    md.appendMarkdown(`- Session: \`${session.id}\`
`);
    md.appendMarkdown(`- Workspace: \`${session.cwd}\`
`);
    if (session.usage !== void 0) {
      const used = session.usage.used >= 1e3 ? `${(session.usage.used / 1e3).toFixed(1)}K` : String(session.usage.used);
      const size = session.usage.size >= 1e3 ? `${(session.usage.size / 1e3).toFixed(1)}K` : String(session.usage.size);
      const pct = session.usage.size > 0 ? Math.round(session.usage.used / session.usage.size * 100) : 0;
      md.appendMarkdown(`- Context: ${used} / ${size} (${pct}%)`);
      if (typeof session.usage.cost === "number") {
        md.appendMarkdown(` \xB7 $${session.usage.cost.toFixed(3)}`);
      }
      md.appendMarkdown("\n");
    }
    const model = session.config.find((option) => option.category === "model")?.currentValue;
    if (model) {
      md.appendMarkdown(`- Model: \`${model}\`
`);
    }
    md.appendMarkdown(`- Tabs open: ${tabs.tabCount}`);
    return md;
  };
  const exportTab = async (tab) => {
    const title = tab.boundSession ? String(tab.boundSession).slice(0, 12) : "session";
    const uri = await vscode5.window.showSaveDialog({
      defaultUri: vscode5.Uri.file(`${workspaceCwd()}/aacp-transcript-${title}.md`),
      filters: { "Markdown": ["md"], "JSON Lines": ["jsonl"] }
    });
    if (!uri) {
      return;
    }
    try {
      await vscode5.workspace.fs.writeFile(uri, Buffer.from(tab.exportTranscript(), "utf8"));
      void vscode5.window.showInformationMessage(`AACP: transcript exported to ${uri.fsPath}`);
    } catch (error) {
      void vscode5.window.showErrorMessage(`AACP: export failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const callbacks = {
    onPickFiles: attachTo,
    onShowSessions: showSessions,
    onRename: async (tab) => {
      const sessionId = tab.boundSession;
      if (sessionId) {
        await renameById(String(sessionId));
      }
    },
    onTogglePermissions: async () => {
      const current = config().get("autoApprovePermissions", true);
      await config().update("autoApprovePermissions", !current, vscode5.ConfigurationTarget.Global);
      for (const each of tabs.list()) {
        each.refreshPermissions();
      }
    },
    onNewTab: newTab,
    onExport: exportTab
  };
  tabs = new TabManager({
    context,
    registry,
    host,
    logger,
    extensionUri: context.extensionUri,
    editorContext,
    autoApprove: () => config().get("autoApprovePermissions", true),
    maxFiles: 5,
    maxConcurrentTabs: config().get("maxConcurrentTabs", 5),
    cwd: workspaceCwd,
    currentEditorStatus: editorStatusFor,
    callbacks,
    onTabsChanged: () => {
      status.text = tabs.tabCount > 0 ? `$(comment-discussion) AACP (${tabs.tabCount})` : "$(comment-discussion) AACP";
      status.tooltip = statusTooltip();
      refreshTrees();
    },
    onTitlesChanged: () => refreshTrees()
  });
  const treeDeps = {
    source: host,
    registry,
    titleFor: (sessionId) => tabs.titleFor(sessionId),
    cwd: workspaceCwd,
    archived: () => loadArchived(context),
    activeWindowDays: config().get("activeSessionWindowDays", 7)
  };
  const viewIds = [
    ["active", "aacp.sessions"],
    ["historic", "aacp.historic"],
    ["orchestrator", "aacp.orchestrator"],
    ["workflows", "aacp.workflows"]
  ];
  context.subscriptions.push(
    ...viewIds.map(([kind, viewId]) => {
      const provider = new SessionsProvider({ ...treeDeps, kind });
      providers.push(provider);
      return vscode5.window.createTreeView(viewId, { treeDataProvider: provider });
    }),
    { dispose: () => void host.dispose() },
    { dispose: () => tabs.dispose() },
    ...providers,
    vscode5.commands.registerCommand("aacp.openTab", async () => {
      const existing = tabs.list()[0];
      if (existing) {
        existing.reveal();
      } else {
        await newTab();
      }
    }),
    vscode5.commands.registerCommand("aacp.newTab", newTab),
    vscode5.commands.registerCommand("aacp.openSession", async () => {
      const focused = tabs.focused() ?? tabs.list()[0];
      if (focused) {
        await showSessions(focused);
      } else {
        await newTab();
      }
    }),
    vscode5.commands.registerCommand("aacp.openSessionById", openSessionById),
    vscode5.commands.registerCommand("aacp.renameSession", async () => {
      const tab = tabs.focused() ?? tabs.list()[0];
      const sessionId = tab?.boundSession;
      if (sessionId) {
        await renameById(String(sessionId));
      }
    }),
    vscode5.commands.registerCommand("aacp.renameTreeSession", async (arg) => {
      const sessionId = typeof arg === "string" ? arg : arg?.sessionId;
      if (sessionId) {
        await renameById(sessionId);
      }
    }),
    vscode5.commands.registerCommand("aacp.refreshSessions", refreshTrees),
    vscode5.commands.registerCommand("aacp.archiveSession", async (arg) => {
      const sessionId = typeof arg === "string" ? arg : arg?.sessionId;
      if (!sessionId) {
        return;
      }
      const archived = loadArchived(context);
      archived.add(sessionId);
      await saveArchived(context, archived);
      refreshTrees();
    }),
    vscode5.commands.registerCommand("aacp.unarchiveSession", async (arg) => {
      const sessionId = typeof arg === "string" ? arg : arg?.sessionId;
      if (!sessionId) {
        return;
      }
      const archived = loadArchived(context);
      archived.delete(sessionId);
      await saveArchived(context, archived);
      refreshTrees();
    }),
    vscode5.commands.registerCommand("aacp.attachFiles", async () => {
      const tab = tabs.focused() ?? tabs.list()[0];
      if (tab) {
        await attachTo(tab);
      }
    }),
    vscode5.commands.registerCommand("aacp.togglePermissions", async () => {
      const current = config().get("autoApprovePermissions", true);
      await config().update("autoApprovePermissions", !current, vscode5.ConfigurationTarget.Global);
      for (const tab of tabs.list()) {
        tab.refreshPermissions();
      }
    }),
    vscode5.commands.registerCommand("aacp.showTraffic", () => channel.show()),
    vscode5.commands.registerCommand("aacp.exportTranscript", async () => {
      const tab = tabs.focused() ?? tabs.list()[0];
      if (!tab) {
        void vscode5.window.showWarningMessage("AACP: no chat tab to export.");
        return;
      }
      await exportTab(tab);
    })
  );
  try {
    const started = await host.start();
    logger.info("started", { agent: started.agentName, version: started.agentVersion });
  } catch (error) {
    logger.error("agent start failed", error);
    void vscode5.window.showErrorMessage(
      `ACP Pro could not start the agent: ${error instanceof Error ? error.message : String(error)}`
    );
    return;
  }
  if (config().get("openOnStartup", true)) {
    try {
      await tabs.restore();
    } catch (error) {
      logger.error("restore failed", error);
      void vscode5.window.showWarningMessage("ACP Pro: could not reopen previous tabs.");
    }
    refreshTrees();
    pushEditorStatus();
  }
}
function deactivate() {
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  activate,
  deactivate
});
//# sourceMappingURL=extension.js.map
