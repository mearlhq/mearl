import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type {
  AgentChatImageInput,
  AgentChatModelInfo,
  AgentChatProviderDescriptor,
} from '@mearl/browser-core/agentChat';
import type {
  AgentProvider,
  AgentProviderEvent,
  AgentProviderListSessionsOptions,
  AgentProviderListSessionsResult,
  AgentProviderResumeResult,
  AgentProviderSessionOptions,
} from './provider.js';
import {
  AgentExecutableResolver,
  agentExecutableCandidatePaths,
  executableFileCandidates,
  probeAgentExecutable,
  type AgentExecutableResolution,
} from './executable-resolver.js';
import { agentSpawnCommand, createAgentChildEnv } from './process-env.js';

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

interface PendingRpcRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingPermission {
  providerSessionId: string;
  rpcId: string | number;
}

interface ActiveTurn {
  id: string;
  assistantItemId: string;
  assistantText: string;
  reasoningItemId: string;
  reasoningText: string;
  reasoningStarted: boolean;
  planItemId: string;
  toolTitles: Map<string, string>;
}

interface AntigravitySessionState extends AgentProviderSessionOptions {
  cwd: string;
  instructionsSent: boolean;
  model?: AgentChatModelInfo;
  activeTurn?: ActiveTurn;
}

interface AntigravityHistoryCapture {
  providerSessionId: string;
  events: AgentProviderEvent[];
  messageEvents: Map<string, AgentProviderEvent>;
  toolEvents: Map<string, AgentProviderEvent>;
  lastAnonymousMessage?: { role: string; key: string };
  nextId: number;
  planEvent?: AgentProviderEvent;
}

const PROBE_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 30_000;
const ANTIGRAVITY_NOT_FOUND_ERROR =
  'Antigravity CLI (agy) was not found. Install agy or set MEARL_ANTIGRAVITY_PATH.';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function contentText(content: Record<string, unknown> | undefined): string | null {
  return content?.type === 'text' && typeof content.text === 'string' ? content.text : null;
}

function planText(entries: Array<{ status?: string; content?: string }>): string {
  return entries
    .map(entry => {
      const marker =
        entry.status === 'completed' ? '✓' : entry.status === 'in_progress' ? '→' : '•';
      return `${marker} ${entry.content || ''}`;
    })
    .join('\n');
}

function parseModelInfo(configOptions: unknown): AgentChatModelInfo | undefined {
  if (!Array.isArray(configOptions)) return undefined;
  const modelOption = configOptions.find(
    (opt: any) =>
      opt?.type === 'select' &&
      (opt.category === 'model' || String(opt.id || '').toLowerCase() === 'model'),
  );
  if (!modelOption || typeof modelOption.currentValue !== 'string' || !modelOption.currentValue) {
    return undefined;
  }
  const id = modelOption.currentValue.trim();
  if (!id) return undefined;
  const flatOptions = Array.isArray(modelOption.options)
    ? modelOption.options.flatMap((entry: any) =>
        Array.isArray(entry?.options) ? entry.options : [entry],
      )
    : [];
  const matched = flatOptions.find((entry: any) => entry?.value === id);
  const displayName =
    typeof matched?.name === 'string' && matched.name.trim() ? matched.name.trim() : undefined;
  return { id, ...(displayName ? { displayName } : {}) };
}

function parsedTimestamp(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  const ts = Date.parse(value);
  return Number.isNaN(ts) ? undefined : ts;
}

function isPermissionResponse(
  value: unknown,
): value is { outcome: { outcome: string; optionId?: string } } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as any).outcome === 'object' &&
    (value as any).outcome !== null &&
    typeof (value as any).outcome.outcome === 'string'
  );
}

export function antigravityExecutableCandidatePaths(): string[] {
  const executableNames = process.platform === 'win32' ? ['agy.exe', 'agy.cmd', 'agy'] : ['agy'];
  return agentExecutableCandidatePaths({
    executableNames,
    configuredPath: process.env.MEARL_ANTIGRAVITY_PATH,
    home: os.homedir(),
  });
}

/**
 * Antigravity CLI (`agy acp`) AgentProvider speaking ACP JSON-RPC 2.0 over stdio NDJSON.
 */
export class AntigravityAgentProvider implements AgentProvider {
  readonly id = 'antigravity';
  private readonly log: (...args: unknown[]) => void;
  private readonly version: string;
  private readonly executableResolver: AgentExecutableResolver;
  private readonly listeners = new Set<(event: AgentProviderEvent) => void>();
  private readonly sessions = new Map<string, AntigravitySessionState>();
  private readonly historyCaptures = new Map<string, AntigravityHistoryCapture>();
  private readonly pendingRpc = new Map<number, PendingRpcRequest>();
  private readonly pendingPermissions = new Map<string, PendingPermission>();
  private process: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = '';
  private initializeResult: Record<string, any> | null = null;
  private startPromise: Promise<void> | null = null;
  private lifecycle = 0;
  private nextRpcId = 1;
  private nextTurnId = 1;
  private nextPermissionId = 1;

  constructor(log: (...args: unknown[]) => void = () => {}, version = '1.0.0') {
    this.log = log;
    this.version = version;
    this.executableResolver = new AgentExecutableResolver({
      candidates: () => executableFileCandidates(antigravityExecutableCandidatePaths()),
      probe: executable =>
        probeAgentExecutable(executable, {
          args: ['--version'],
          timeoutMs: PROBE_TIMEOUT_MS,
          timeoutError: 'Antigravity CLI (--version) timed out',
          startError: error => `Failed to run Antigravity CLI: ${error.message}`,
          exitError: code => `Antigravity CLI exited with code ${String(code)}`,
        }),
      notFoundError: ANTIGRAVITY_NOT_FOUND_ERROR,
      unusableError: 'Antigravity CLI could not be executed.',
      onFailure: (executable, error) => this.log('[Antigravity] probe failed:', executable, error),
    });
  }

  private async resolveExecutable(): Promise<AgentExecutableResolution> {
    return this.executableResolver.resolve();
  }

  async getDescriptor(): Promise<AgentChatProviderDescriptor> {
    const resolution = await this.resolveExecutable();
    const available = resolution.executable !== null;
    const caps = this.initializeResult?.agentCapabilities;
    return {
      id: this.id,
      name: 'Antigravity',
      available,
      capabilities: {
        streaming: true,
        resume: true,
        listSessions: caps ? Boolean(caps.sessionCapabilities?.list) : 'runtime',
        refreshHistory: true,
        imageInput: caps ? Boolean(caps.promptCapabilities?.image) : 'runtime',
        interrupt: true,
        requests: true,
      },
      ...(available ? {} : { error: resolution.error }),
      setup: {
        docsUrl: 'https://antigravity.google',
      },
    };
  }

  async prepare(): Promise<void> {
    await this.ensureStarted();
  }

  onEvent(listener: (event: AgentProviderEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async listSessions(
    options: AgentProviderListSessionsOptions,
  ): Promise<AgentProviderListSessionsResult> {
    await this.ensureStarted();
    const result = (await this.sendRpc('session/list', {
      cursor: options.cursor ?? null,
      ...(options.cwd ? { cwd: options.cwd } : {}),
    })) as { sessions?: Array<Record<string, unknown>>; nextCursor?: string };
    return {
      sessions: (result?.sessions || []).map(s => {
        const updatedAt = parsedTimestamp(s.updatedAt);
        return {
          providerSessionId: String(s.sessionId || ''),
          ...(typeof s.title === 'string' && s.title ? { title: s.title } : {}),
          ...(typeof s.cwd === 'string' && s.cwd ? { cwd: s.cwd } : {}),
          ...(updatedAt !== undefined ? { updatedAt } : {}),
        };
      }),
      ...(result?.nextCursor ? { nextCursor: result.nextCursor } : {}),
    };
  }

  async startSession(options: AgentProviderSessionOptions): Promise<string> {
    const session: AntigravitySessionState = {
      ...options,
      cwd: path.resolve(options.cwd || os.homedir()),
      instructionsSent: false,
    };
    await this.ensureStarted();
    const result = (await this.sendRpc('session/new', {
      cwd: session.cwd,
      mcpServers: [],
    })) as { sessionId?: string; configOptions?: unknown };
    if (!result?.sessionId) throw new Error('Antigravity did not return a session id');
    const model = parseModelInfo(result.configOptions);
    if (model) session.model = model;
    this.sessions.set(result.sessionId, session);
    return result.sessionId;
  }

  async resumeSession(
    providerSessionId: string,
    options: AgentProviderSessionOptions,
  ): Promise<AgentProviderResumeResult> {
    const session: AntigravitySessionState = {
      ...options,
      cwd: path.resolve(options.cwd || os.homedir()),
      instructionsSent: false,
    };
    await this.ensureStarted();
    const caps = this.initializeResult?.agentCapabilities;
    const historyCapture: AntigravityHistoryCapture | null = caps?.loadSession
      ? {
          providerSessionId,
          events: [],
          messageEvents: new Map(),
          toolEvents: new Map(),
          nextId: 1,
        }
      : null;
    if (historyCapture) this.historyCaptures.set(providerSessionId, historyCapture);
    let configOptions: unknown;
    try {
      if (historyCapture) {
        const result = (await this.sendRpc('session/load', {
          sessionId: providerSessionId,
          cwd: session.cwd,
          mcpServers: [],
        })) as { configOptions?: unknown };
        configOptions = result?.configOptions;
      } else {
        const result = (await this.sendRpc('session/resume', {
          sessionId: providerSessionId,
          cwd: session.cwd,
          mcpServers: [],
        })) as { configOptions?: unknown };
        configOptions = result?.configOptions;
      }
    } finally {
      this.historyCaptures.delete(providerSessionId);
    }
    const model = parseModelInfo(configOptions);
    if (model) session.model = model;
    this.sessions.set(providerSessionId, session);
    return {
      providerSessionId,
      ...(historyCapture ? { history: historyCapture.events, historyComplete: true } : {}),
    };
  }

  getSessionModel(providerSessionId: string): AgentChatModelInfo | undefined {
    const model = this.sessions.get(providerSessionId)?.model;
    return model ? { ...model } : undefined;
  }

  async sendMessage(
    providerSessionId: string,
    message: string,
    images: AgentChatImageInput[] = [],
  ): Promise<{ turnId: string }> {
    await this.ensureStarted();
    const session = this.sessions.get(providerSessionId);
    if (!session) throw new Error(`Unknown Antigravity session: ${providerSessionId}`);
    if (session.activeTurn) {
      // Auto-cancel active turn on barge-in if caller didn't await completion
      await this.interrupt(providerSessionId, session.activeTurn.id).catch(() => {});
    }

    const turnId = `agy_turn_${Date.now()}_${this.nextTurnId++}`;
    const turn: ActiveTurn = {
      id: turnId,
      assistantItemId: `${turnId}_message`,
      assistantText: '',
      reasoningItemId: `${turnId}_reasoning`,
      reasoningText: '',
      reasoningStarted: false,
      planItemId: `${turnId}_plan`,
      toolTitles: new Map(),
    };
    session.activeTurn = turn;

    const promptText =
      !session.instructionsSent && session.developerInstructions
        ? `${session.developerInstructions}\n\nUser request:\n${message}`
        : message;
    session.instructionsSent = true;

    const promptContent: Array<Record<string, unknown>> = [
      ...(promptText ? [{ type: 'text', text: promptText }] : []),
      ...images.map(image => ({
        type: 'image',
        data: image.data,
        mimeType: image.mimeType,
      })),
    ];

    this.emit({
      providerSessionId,
      kind: 'notification',
      method: 'turn/started',
      params: { turn: { id: turnId, status: 'inProgress' } },
    });

    void this.runPrompt(providerSessionId, session, turn, promptContent);
    return { turnId };
  }

  async interrupt(providerSessionId: string, _turnId: string): Promise<void> {
    await this.ensureStarted();
    this.sendNotification('session/cancel', { sessionId: providerSessionId });
    this.cancelPermissions(providerSessionId);
  }

  async closeSession(providerSessionId: string): Promise<void> {
    const session = this.sessions.get(providerSessionId);
    if (session?.activeTurn && this.process && !this.process.killed) {
      this.sendNotification('session/cancel', { sessionId: providerSessionId });
    }
    this.cancelPermissions(providerSessionId);
    this.sessions.delete(providerSessionId);
  }

  respondToRequest(requestId: string | number, result: unknown): void {
    const key = String(requestId);
    const pending = this.pendingPermissions.get(key);
    if (!pending) throw new Error(`Unknown Antigravity permission request: ${key}`);
    if (!isPermissionResponse(result)) {
      throw new Error('Invalid Antigravity permission response');
    }
    this.pendingPermissions.delete(key);
    this.writeMessage({ jsonrpc: '2.0', id: pending.rpcId, result });
    this.emit({
      providerSessionId: pending.providerSessionId,
      kind: 'notification',
      method: 'serverRequest/resolved',
      params: { requestId },
    });
  }

  dispose(): void {
    this.lifecycle += 1;
    for (const [key, pending] of this.pendingPermissions.entries()) {
      this.writeMessage({
        jsonrpc: '2.0',
        id: pending.rpcId,
        result: { outcome: { outcome: 'cancelled' } },
      });
      this.pendingPermissions.delete(key);
    }
    for (const pending of this.pendingRpc.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Antigravity provider disposed'));
    }
    this.pendingRpc.clear();
    this.historyCaptures.clear();
    this.sessions.clear();
    const child = this.process;
    this.process = null;
    this.stdoutBuffer = '';
    this.initializeResult = null;
    this.startPromise = null;
    this.executableResolver.reset();
    if (child && !child.killed) child.kill('SIGTERM');
  }

  private async ensureStarted(): Promise<void> {
    if (this.process && !this.process.killed && this.initializeResult) return;
    if (this.startPromise) return this.startPromise;
    const pending = this.start();
    this.startPromise = pending;
    try {
      await pending;
    } catch (error) {
      if (this.startPromise === pending) this.startPromise = null;
      throw error;
    }
  }

  private async start(): Promise<void> {
    const lifecycle = this.lifecycle;
    const resolution = await this.resolveExecutable();
    if (lifecycle !== this.lifecycle) throw new Error('Antigravity provider disposed');
    if (resolution.executable === null) throw new Error(resolution.error);

    const launch = agentSpawnCommand(resolution.executable, ['acp']);
    const child = spawn(launch.command, launch.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      windowsVerbatimArguments: launch.windowsVerbatimArguments,
      env: createAgentChildEnv(),
    });
    this.process = child;
    this.stdoutBuffer = '';

    child.stdout.on('data', chunk => this.handleStdout(chunk.toString('utf8')));
    child.stderr.on('data', chunk => {
      const msg = chunk.toString('utf8').trim();
      if (msg) this.log('[Antigravity]', msg);
    });
    child.once('error', error => this.handleExit(child, error));
    child.once('exit', (code, signal) => {
      this.handleExit(
        child,
        new Error(`Antigravity ACP exited (code=${String(code)}, signal=${String(signal)})`),
      );
    });

    const init = (await this.sendRpc('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'mearl', version: this.version },
    })) as Record<string, any>;
    this.initializeResult = init || {};
  }

  private handleStdout(chunk: string): void {
    this.stdoutBuffer += chunk;
    const lines = this.stdoutBuffer.split('\n');
    this.stdoutBuffer = lines.pop() || '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      let msg: JsonRpcMessage;
      try {
        msg = JSON.parse(line) as JsonRpcMessage;
      } catch {
        continue;
      }
      this.handleJsonRpcMessage(msg);
    }
  }

  private handleJsonRpcMessage(msg: JsonRpcMessage): void {
    // Response to our request
    if (msg.id !== undefined && msg.method === undefined) {
      const idNum = Number(msg.id);
      const pending = this.pendingRpc.get(idNum);
      if (!pending) return;
      this.pendingRpc.delete(idNum);
      clearTimeout(pending.timer);
      if (msg.error) {
        pending.reject(new Error(msg.error.message || `ACP error ${String(msg.error.code)}`));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    // Server notification
    if (msg.method === 'session/update' && msg.params) {
      this.handleSessionUpdate(msg.params as Record<string, any>);
      return;
    }

    // Server -> Client permission request
    if (msg.method === 'session/request_permission' && msg.id !== undefined && msg.params) {
      const params = msg.params as Record<string, any>;
      const providerSessionId = String(params.sessionId || '');
      const requestId = `agy_perm_${this.nextPermissionId++}`;
      this.pendingPermissions.set(requestId, { providerSessionId, rpcId: msg.id });
      this.emit({
        providerSessionId,
        kind: 'request',
        method: 'session/request_permission',
        params,
        requestId,
      });
    }
  }

  private async runPrompt(
    providerSessionId: string,
    session: AntigravitySessionState,
    turn: ActiveTurn,
    promptContent: Array<Record<string, unknown>>,
  ): Promise<void> {
    try {
      const result = (await this.sendRpc(
        'session/prompt',
        { sessionId: providerSessionId, prompt: promptContent },
        0, // no fixed timeout for streaming agent turns
      )) as { stopReason?: string };
      if (session.activeTurn?.id !== turn.id) return;
      this.finishTurn(
        providerSessionId,
        session,
        turn,
        result?.stopReason === 'cancelled' ? 'interrupted' : 'completed',
      );
    } catch (error) {
      if (session.activeTurn?.id !== turn.id) return;
      this.finishTurn(providerSessionId, session, turn, 'failed', errorMessage(error));
    }
  }

  private finishTurn(
    providerSessionId: string,
    session: AntigravitySessionState,
    turn: ActiveTurn,
    status: 'completed' | 'interrupted' | 'failed',
    errorText?: string,
  ): void {
    if (turn.reasoningStarted) {
      this.emit({
        providerSessionId,
        kind: 'notification',
        method: 'item/completed',
        params: {
          item: {
            id: turn.reasoningItemId,
            type: 'reasoning',
            summary: [turn.reasoningText],
          },
        },
      });
    }
    if (turn.assistantText) {
      this.emit({
        providerSessionId,
        kind: 'notification',
        method: 'item/completed',
        params: {
          item: {
            id: turn.assistantItemId,
            type: 'agentMessage',
            text: turn.assistantText,
          },
        },
      });
    }
    session.activeTurn = undefined;
    this.emit({
      providerSessionId,
      kind: 'notification',
      method: 'turn/completed',
      params: {
        turn: {
          id: turn.id,
          status,
          ...(errorText ? { error: { message: errorText } } : {}),
        },
      },
    });
  }

  private handleSessionUpdate(params: Record<string, any>): void {
    const providerSessionId = String(params.sessionId || '');
    const update = params.update as Record<string, any> | undefined;
    if (!providerSessionId || !update) return;

    const historyCapture = this.historyCaptures.get(providerSessionId);
    if (historyCapture) {
      this.captureHistoryUpdate(historyCapture, update);
      return;
    }

    const session = this.sessions.get(providerSessionId);
    const turn = session?.activeTurn;
    if (!turn) return;

    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const text = contentText(update.content);
        if (!text) return;
        turn.assistantText += text;
        this.emit({
          providerSessionId,
          kind: 'notification',
          method: 'item/agentMessage/delta',
          params: { itemId: turn.assistantItemId, delta: text },
        });
        return;
      }
      case 'agent_thought_chunk': {
        const text = contentText(update.content);
        if (!text) return;
        if (!turn.reasoningStarted) {
          turn.reasoningStarted = true;
          this.emit({
            providerSessionId,
            kind: 'notification',
            method: 'item/started',
            params: { item: { id: turn.reasoningItemId, type: 'reasoning', summary: [] } },
          });
        }
        turn.reasoningText += text;
        this.emit({
          providerSessionId,
          kind: 'notification',
          method: 'item/reasoning/summaryTextDelta',
          params: { itemId: turn.reasoningItemId, delta: text },
        });
        return;
      }
      case 'tool_call':
      case 'tool_call_update': {
        const toolCallId = String(update.toolCallId || '');
        if (!toolCallId) return;
        const title =
          (typeof update.title === 'string' && update.title) ||
          turn.toolTitles.get(toolCallId) ||
          toolCallId;
        turn.toolTitles.set(toolCallId, title);
        const completed = update.status === 'completed' || update.status === 'failed';
        this.emit({
          providerSessionId,
          kind: 'notification',
          method: completed ? 'item/completed' : 'item/started',
          params: {
            item: {
              id: `${turn.id}_tool_${toolCallId}`,
              type: 'dynamicToolCall',
              namespace: 'antigravity',
              tool: title,
              status: update.status || (completed ? 'completed' : 'inProgress'),
              ...(update.kind ? { kind: update.kind } : {}),
            },
          },
        });
        return;
      }
      case 'plan': {
        const entries = Array.isArray(update.entries) ? update.entries : [];
        const text = planText(entries);
        if (!text) return;
        this.emit({
          providerSessionId,
          kind: 'notification',
          method: 'item/completed',
          params: {
            item: { id: turn.planItemId, type: 'plan', text },
          },
        });
        return;
      }
      default:
        return;
    }
  }

  private captureHistoryUpdate(
    capture: AntigravityHistoryCapture,
    update: Record<string, any>,
  ): void {
    const kind = update.sessionUpdate;
    if (
      kind === 'user_message_chunk' ||
      kind === 'agent_message_chunk' ||
      kind === 'agent_thought_chunk'
    ) {
      const role =
        kind === 'user_message_chunk'
          ? 'user'
          : kind === 'agent_message_chunk'
            ? 'agent'
            : 'reasoning';
      const text = contentText(update.content);
      if (!text) return;
      const msgId = typeof update.messageId === 'string' ? update.messageId : null;
      let key: string;
      if (msgId) {
        capture.lastAnonymousMessage = undefined;
        key = `${role}:${msgId}`;
      } else if (capture.lastAnonymousMessage?.role === role) {
        key = capture.lastAnonymousMessage.key;
      } else {
        key = `${role}:anon:${capture.nextId++}`;
        capture.lastAnonymousMessage = { role, key };
      }
      const existing = capture.messageEvents.get(key);
      if (existing) {
        if (role === 'user') (existing.params as any).text += text;
        else if (role === 'agent') (existing.params as any).item.text += text;
        else (existing.params as any).item.summary[0] += text;
        return;
      }
      const itemId = `agy_hist_${role}_${capture.nextId++}`;
      const event: AgentProviderEvent =
        role === 'user'
          ? {
              providerSessionId: capture.providerSessionId,
              kind: 'lifecycle',
              method: 'chat/userMessage',
              params: { text },
            }
          : {
              providerSessionId: capture.providerSessionId,
              kind: 'notification',
              method: 'item/completed',
              params: {
                item: {
                  id: itemId,
                  type: role === 'agent' ? 'agentMessage' : 'reasoning',
                  ...(role === 'agent' ? { text } : { summary: [text] }),
                },
              },
            };
      capture.messageEvents.set(key, event);
      capture.events.push(event);
    }
  }

  private sendRpc(
    method: string,
    params: unknown,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<unknown> {
    if (!this.process || this.process.killed) {
      return Promise.reject(new Error('Antigravity ACP process is not running'));
    }
    const id = this.nextRpcId++;
    return new Promise((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pendingRpc.delete(id);
              reject(new Error(`Antigravity ACP request "${method}" timed out`));
            }, timeoutMs)
          : (0 as unknown as ReturnType<typeof setTimeout>);
      this.pendingRpc.set(id, { resolve, reject, timer });
      this.writeMessage({ jsonrpc: '2.0', id, method, params });
    });
  }

  private sendNotification(method: string, params: unknown): void {
    this.writeMessage({ jsonrpc: '2.0', method, params });
  }

  private writeMessage(message: JsonRpcMessage): void {
    if (!this.process || this.process.killed || !this.process.stdin.writable) return;
    this.process.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private cancelPermissions(providerSessionId: string): void {
    for (const [key, pending] of this.pendingPermissions.entries()) {
      if (pending.providerSessionId !== providerSessionId) continue;
      this.pendingPermissions.delete(key);
      this.writeMessage({
        jsonrpc: '2.0',
        id: pending.rpcId,
        result: { outcome: { outcome: 'cancelled' } },
      });
      this.emit({
        providerSessionId,
        kind: 'notification',
        method: 'serverRequest/resolved',
        params: { requestId: key },
      });
    }
  }

  private handleExit(child: ChildProcessWithoutNullStreams, error: Error): void {
    if (this.process !== child) return;
    this.process = null;
    this.initializeResult = null;
    this.startPromise = null;
    for (const pending of this.pendingRpc.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pendingRpc.clear();
    for (const [sessionId, session] of this.sessions.entries()) {
      if (session.activeTurn) {
        this.finishTurn(sessionId, session, session.activeTurn, 'failed', error.message);
      }
    }
  }

  private emit(event: AgentProviderEvent): void {
    const stamped = { ...event, timestamp: event.timestamp ?? Date.now() };
    for (const listener of this.listeners) {
      listener(stamped);
    }
  }
}
