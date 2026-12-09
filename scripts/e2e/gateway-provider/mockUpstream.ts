import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { isDeepStrictEqual } from 'node:util';

import type { IncomingMessage, Server, ServerResponse } from 'node:http';

const MODELS = ['claude-sonnet-4-5', 'gpt-5-codex', 'gpt-5.1'];
const BOOTSTRAP_MARKER = '<agent_teams_native_app_managed_bootstrap_check>';
export const nativeManagedRestartMarker = 'NATIVE_GETTOK_MANAGED_RESTART_HOLD';
export const nativeManagedRestartRefusal = Object.freeze({
  code: 'hold',
  reason: 'native-managed-model-admission-unavailable',
});

export interface MockUpstreamCall {
  readonly requestId: string;
  readonly at: string;
  readonly path: string;
  readonly model: string;
  readonly authFingerprint: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly requestBytes: number;
  readonly requestedMaxOutputTokens: number | null;
  readonly outputTokenControls: readonly (
    | 'max_tokens'
    | 'max_completion_tokens'
    | 'max_output_tokens'
  )[];
  readonly expectedResponse?: string;
  readonly bootstrapProof: boolean;
}

export interface MockUpstream {
  server: Server;
  baseUrl: string;
  dockerBaseUrl: string;
  /** All HTTP arrivals, including rejected paths and malformed bodies. */
  readonly arrivalCount: number;
  readonly calls: readonly MockUpstreamCall[];
  readonly events: readonly {
    kind: 'tool_call' | 'tool_result' | 'hold_started' | 'cancelled';
    at: string;
    requestId: string;
    toolCallId?: string;
    nativeCommandId?: string;
    refusal?: typeof nativeManagedRestartRefusal;
  }[];
  readonly heldRequestIds: readonly string[];
  close(): Promise<void>;
}

type JsonRecord = Record<string, unknown>;
interface Usage {
  input: number;
  output: number;
}

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function contentText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(contentText).join('\n');
  if (value === null || typeof value !== 'object') return '';
  const part = record(value);
  return typeof part.text === 'string' ? part.text : contentText(part.content);
}

function currentUserPrompt(body: JsonRecord): string {
  if (typeof body.input === 'string') return body.input;
  const messages = Array.isArray(body.messages) ? body.messages : body.input;
  if (!Array.isArray(messages)) return '';
  const user = [...messages]
    .reverse()
    .map(record)
    .find((item) => item.role === 'user');
  return contentText(user?.content);
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += bytes.length;
    if (size > 16 * 1024 * 1024) throw new Error('Mock request too large');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

function json(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(payload));
}

function beginStream(response: ServerResponse): void {
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
}

function event(response: ServerResponse, type: string, payload: JsonRecord): void {
  response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`);
}

function anthropicMessage(model: string, text: string, usage: Usage): JsonRecord {
  return {
    id: `msg_${randomUUID()}`,
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: usage.input,
      output_tokens: usage.output,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
  };
}

function messages(
  response: ServerResponse,
  model: string,
  text: string,
  usage: Usage,
  stream: boolean
): void {
  const message = anthropicMessage(model, text, usage);
  if (!stream) return json(response, 200, message);
  beginStream(response);
  event(response, 'message_start', {
    message: {
      ...message,
      content: [],
      stop_reason: null,
      usage: {
        input_tokens: usage.input,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    },
  });
  event(response, 'content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
  event(response, 'content_block_delta', { index: 0, delta: { type: 'text_delta', text } });
  event(response, 'content_block_stop', { index: 0 });
  event(response, 'message_delta', {
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: usage.output },
  });
  event(response, 'message_stop', {});
  response.end();
}

function responses(
  response: ServerResponse,
  model: string,
  text: string,
  usage: Usage,
  stream: boolean
): void {
  const responseId = `resp_${randomUUID()}`;
  const itemId = `msg_${randomUUID()}`;
  const part = { type: 'output_text', text, annotations: [], logprobs: [] };
  const item = {
    id: itemId,
    type: 'message',
    role: 'assistant',
    status: 'completed',
    content: [part],
  };
  const shell = {
    id: responseId,
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    model,
    status: 'in_progress',
    output: [] as unknown[],
    error: null,
    incomplete_details: null,
    parallel_tool_calls: true,
    tool_choice: 'auto',
    tools: [],
  };
  const completed = {
    ...shell,
    status: 'completed',
    output: [item],
    output_text: text,
    usage: {
      input_tokens: usage.input,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: usage.output,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: usage.input + usage.output,
    },
  };
  if (!stream) return json(response, 200, completed);
  beginStream(response);
  let sequence = 0;
  const emit = (type: string, payload: JsonRecord): void =>
    event(response, type, { sequence_number: sequence++, ...payload });
  const indices = { item_id: itemId, output_index: 0, content_index: 0 };
  emit('response.created', { response: { ...shell, usage: null } });
  emit('response.in_progress', { response: { ...shell, usage: null } });
  emit('response.output_item.added', {
    output_index: 0,
    item: { ...item, status: 'in_progress', content: [] },
  });
  emit('response.content_part.added', { ...indices, part: { ...part, text: '' } });
  emit('response.output_text.delta', { ...indices, delta: text, logprobs: [] });
  emit('response.output_text.done', { ...indices, text, logprobs: [] });
  emit('response.content_part.done', { ...indices, part });
  emit('response.output_item.done', { output_index: 0, item });
  emit('response.completed', { response: completed });
  response.end();
}

function chat(
  response: ServerResponse,
  model: string,
  text: string,
  usage: Usage,
  stream: boolean
): void {
  const base = { id: `chatcmpl_${randomUUID()}`, created: Math.floor(Date.now() / 1000), model };
  const tokens = {
    prompt_tokens: usage.input,
    completion_tokens: usage.output,
    total_tokens: usage.input + usage.output,
    prompt_tokens_details: { cached_tokens: 0 },
  };
  if (!stream)
    return json(response, 200, {
      ...base,
      object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      usage: tokens,
    });
  beginStream(response);
  const emit = (choices: unknown[], extra: JsonRecord = {}): void => {
    response.write(
      `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices, ...extra })}\n\n`
    );
  };
  emit([{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }]);
  emit([{ index: 0, delta: { content: text }, finish_reason: null }]);
  emit([{ index: 0, delta: {}, finish_reason: 'stop' }]);
  emit([], { usage: tokens });
  response.end('data: [DONE]\n\n');
}

/** In-memory protocol upstream for sandbox E2E; it never forwards any requests. */
export async function startMockUpstream(
  options: {
    sharedStandNetwork?: boolean;
    port?: number;
    host?: '127.0.0.1' | '0.0.0.0';
    usage?: (input: { prompt: string; model: string; bootstrapProof: boolean }) => Usage;
    nativeReadOnlyToolPath?: string;
  } = {}
): Promise<MockUpstream> {
  let arrivalCount = 0;
  const calls: MockUpstreamCall[] = [];
  const events: MockUpstream['events'][number][] = [];
  const heldRequestIds = new Set<string>();
  const issuedToolCalls = new Map<
    string,
    {
      kind: 'read' | 'managed-restart';
      restartInput?: JsonRecord;
      toolName: string;
      toolArguments: JsonRecord;
      turnKey: string;
    }
  >();
  const server = createServer((request, response) => {
    arrivalCount++;
    void (async () => {
      const path = new URL(request.url ?? '/', 'http://mock.invalid').pathname;
      if (request.method === 'GET' && path === '/v1/models') {
        return json(response, 200, {
          object: 'list',
          data: MODELS.map((id) => ({ id, object: 'model' })),
        });
      }
      if (request.method === 'GET' && path === '/healthz') return json(response, 200, { ok: true });
      if (
        request.method !== 'POST' ||
        ![
          '/v1/messages',
          '/v1/messages/count_tokens',
          '/v1/responses',
          '/v1/chat/completions',
        ].includes(path)
      ) {
        return json(response, 404, { error: { type: 'not_found', message: 'Unknown mock route' } });
      }
      const bytes = await readBody(request);
      let body: JsonRecord;
      try {
        body = record(JSON.parse(bytes.toString('utf8')));
      } catch {
        return json(response, 400, {
          error: { type: 'invalid_request_error', message: 'Invalid JSON' },
        });
      }
      const model = typeof body.model === 'string' ? body.model : MODELS[0];
      const proof = currentUserPrompt(body).includes(BOOTSTRAP_MARKER);
      const prompt = currentUserPrompt(body);
      const usage = options.usage?.({ prompt, model, bootstrapProof: proof }) ?? {
        input: 20 + (bytes.length % 80),
        output: path.endsWith('/count_tokens') ? 0 : 7 + (bytes.length % 23),
      };
      const auth =
        request.headers.authorization ??
        request.headers['x-api-key'] ??
        request.headers['api-key'] ??
        '';
      const strictToken = /Output only this exact token: (STRICT_LAUNCH_[A-Za-z0-9_-]+)/.exec(
        prompt
      )?.[1];
      const requestId = randomUUID();
      calls.push(
        Object.freeze({
          requestId,
          at: new Date().toISOString(),
          path,
          model,
          authFingerprint: createHash('sha256')
            .update(Array.isArray(auth) ? auth.join(',') : auth)
            .digest('hex')
            .slice(0, 12),
          inputTokens: usage.input,
          outputTokens: usage.output,
          requestBytes: bytes.length,
          requestedMaxOutputTokens:
            typeof (body.max_tokens ?? body.max_completion_tokens ?? body.max_output_tokens) ===
            'number'
              ? ((body.max_tokens ??
                  body.max_completion_tokens ??
                  body.max_output_tokens) as number)
              : null,
          // Retain control names separately: equal numeric values do not prove
          // that a reasoning model received a total-completion token limit.
          outputTokenControls: (
            ['max_tokens', 'max_completion_tokens', 'max_output_tokens'] as const
          ).filter((field) => Object.hasOwn(body, field)),
          ...(strictToken ? { expectedResponse: strictToken } : {}),
          bootstrapProof: proof,
        })
      );
      if (
        options.nativeReadOnlyToolPath &&
        path === '/v1/chat/completions' &&
        prompt.includes('NATIVE_GETTOK_HOLD')
      ) {
        heldRequestIds.add(requestId);
        events.push({ kind: 'hold_started', at: new Date().toISOString(), requestId });
        const timer = setTimeout(
          () => chat(response, model, 'NATIVE_HOLD_FINISHED', usage, body.stream === true),
          60_000
        );
        response.once('close', () => {
          clearTimeout(timer);
          heldRequestIds.delete(requestId);
          if (!response.writableEnded)
            events.push({ kind: 'cancelled', at: new Date().toISOString(), requestId });
        });
        return;
      }
      if (
        options.nativeReadOnlyToolPath &&
        path === '/v1/chat/completions' &&
        (prompt.includes('NATIVE_GETTOK_TOOL_READ') || prompt.includes(nativeManagedRestartMarker))
      ) {
        const restart = prompt.includes(nativeManagedRestartMarker);
        let restartInput: JsonRecord | undefined;
        if (restart) {
          const selected = /NATIVE_GETTOK_MANAGED_RESTART_HOLD (\{[^\r\n]{1,4096}\})/.exec(prompt);
          try {
            restartInput = record(JSON.parse(selected?.[1] ?? ''));
          } catch {
            return json(response, 400, {
              error: { message: 'Expected bounded native restart intent' },
            });
          }
          if (
            prompt.includes('NATIVE_GETTOK_TOOL_READ') ||
            !isDeepStrictEqual(Object.keys(restartInput).sort(), [
              'action',
              'commandId',
              'expectedGeneration',
              'launchId',
              'memberId',
              'rosterRevision',
            ]) ||
            restartInput.action !== 'restart' ||
            !['commandId', 'expectedGeneration', 'launchId', 'memberId'].every(
              (key) =>
                typeof restartInput![key] === 'string' &&
                (restartInput![key] as string).trim() === restartInput![key] &&
                (restartInput![key] as string).length > 0 &&
                (restartInput![key] as string).length <= 256
            ) ||
            typeof restartInput.rosterRevision !== 'string' ||
            !/^[a-f0-9]{64}$/.test(restartInput.rosterRevision)
          )
            return json(response, 400, { error: { message: 'Invalid native restart intent' } });
        }
        const nativeCommandId = restartInput?.commandId as string | undefined;
        const messages = Array.isArray(body.messages) ? body.messages.map(record) : [];
        const lastUser = messages.findLastIndex((item) => item.role === 'user');
        const turnKey = JSON.stringify(messages.slice(0, lastUser + 1));
        const continuation = messages.slice(lastUser + 1);
        const results = continuation.filter((item) => item.role === 'tool');
        const result = results.find((item) => {
          const toolCallId = typeof item.tool_call_id === 'string' ? item.tool_call_id : undefined;
          const issued = toolCallId ? issuedToolCalls.get(toolCallId) : undefined;
          const assistantCalls = continuation
            .slice(0, continuation.indexOf(item))
            .filter((message) => message.role === 'assistant' && Array.isArray(message.tool_calls))
            .flatMap((message) => (message.tool_calls as unknown[]).map(record))
            .filter((call) => call.id === toolCallId);
          if (assistantCalls.length !== 1) return false;
          const functionCall = record(assistantCalls[0]!.function);
          let argumentsValue: unknown;
          try {
            argumentsValue = JSON.parse(
              typeof functionCall.arguments === 'string' ? functionCall.arguments : ''
            );
          } catch {
            return false;
          }
          return (
            issued?.kind === (restart ? 'managed-restart' : 'read') &&
            issued.turnKey === turnKey &&
            functionCall.name === issued.toolName &&
            isDeepStrictEqual(argumentsValue, issued.toolArguments) &&
            isDeepStrictEqual(issued.restartInput, restartInput)
          );
        });
        if (results.length) {
          if (!result || results.length !== 1)
            return json(response, 400, {
              error: { message: 'Expected the issued fixture tool call identity' },
            });
          // OpenCode's real read tool returns a numbered file envelope, not the bare file text.
          const readResult = [
            `<path>${options.nativeReadOnlyToolPath}</path>`,
            '<type>file</type>',
            '<content>',
            '1: # Disposable native GetTok Desktop fixture',
            '',
            '(End of file - total 1 lines)',
            '</content>',
          ].join('\n');
          let expected = !restart && contentText(result.content).trim() === readResult;
          if (restart) {
            const text = contentText(result.content);
            try {
              expected =
                Buffer.byteLength(text) <= 4096 &&
                isDeepStrictEqual(JSON.parse(text), { error: nativeManagedRestartRefusal });
            } catch {
              /* A generic exception or malformed tool result is not owner evidence. */
            }
          }
          if (!expected)
            return json(response, 400, {
              error: { message: 'Expected the exact actual fixture tool result' },
            });
          issuedToolCalls.delete(result.tool_call_id as string);
          events.push({
            kind: 'tool_result',
            at: new Date().toISOString(),
            requestId,
            toolCallId: result.tool_call_id as string,
            ...(restart ? { nativeCommandId, refusal: nativeManagedRestartRefusal } : {}),
          });
          return chat(
            response,
            model,
            restart ? 'NATIVE_MANAGED_RESTART_HELD' : 'NATIVE_TOOL_RESULT_OK',
            usage,
            body.stream === true
          );
        }
        const functions = Array.isArray(body.tools)
          ? body.tools.map(record).map((item) => record(item.function))
          : [];
        const matches = functions.filter(
          (item) =>
            typeof item.name === 'string' &&
            (restart ? /(?:^|_)team_member_action_prepare$/ : /(?:^|_)read$/).test(item.name)
        );
        const selectedTool = matches[0];
        if (!selectedTool || (restart && matches.length !== 1))
          return json(response, 400, {
            error: { message: 'One actual native fixture tool is required' },
          });
        const toolArguments = restartInput ?? { filePath: options.nativeReadOnlyToolPath };
        const toolCall = {
          id: `call_${randomUUID()}`,
          type: 'function',
          function: {
            name: selectedTool.name,
            arguments: JSON.stringify(toolArguments),
          },
        };
        // Only this exact original call, tool name, arguments and command can qualify continuation.
        issuedToolCalls.set(toolCall.id, {
          kind: restart ? 'managed-restart' : 'read',
          restartInput,
          turnKey,
          toolName: selectedTool.name as string,
          toolArguments,
        });
        events.push({
          kind: 'tool_call',
          at: new Date().toISOString(),
          requestId,
          toolCallId: toolCall.id,
          ...(restart ? { nativeCommandId } : {}),
        });
        const shell = {
          id: `chatcmpl-${randomUUID()}`,
          created: Math.floor(Date.now() / 1000),
          model,
        };
        if (body.stream !== true)
          return json(response, 200, {
            ...shell,
            object: 'chat.completion',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: null, tool_calls: [toolCall] },
                finish_reason: 'tool_calls',
              },
            ],
            usage: {
              prompt_tokens: usage.input,
              completion_tokens: usage.output,
              total_tokens: usage.input + usage.output,
            },
          });
        beginStream(response);
        response.write(
          `data: ${JSON.stringify({
            ...shell,
            object: 'chat.completion.chunk',
            choices: [
              {
                index: 0,
                delta: { role: 'assistant', tool_calls: [{ index: 0, ...toolCall }] },
                finish_reason: null,
              },
            ],
          })}\n\n`
        );
        response.write(
          `data: ${JSON.stringify({
            ...shell,
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
            usage: {
              prompt_tokens: usage.input,
              completion_tokens: usage.output,
              total_tokens: usage.input + usage.output,
            },
          })}\n\n`
        );
        response.end('data: [DONE]\n\n');
        return;
      }
      const text = proof
        ? 'Startup context loaded.'
        : (strictToken ??
          (prompt.includes('Output only the single word PONG.') ? 'PONG' : 'GATEWAY_E2E_OK'));
      if (path === '/v1/messages/count_tokens')
        return json(response, 200, { input_tokens: usage.input });
      if (path === '/v1/messages')
        return messages(response, model, text, usage, body.stream === true);
      if (path === '/v1/responses')
        return responses(response, model, text, usage, body.stream === true);
      return chat(response, model, text, usage, body.stream === true);
    })().catch(() => {
      if (!response.headersSent)
        json(response, 500, { error: { type: 'mock_error', message: 'Mock request failed' } });
      else response.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, options.host ?? '0.0.0.0', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Mock upstream has no TCP port');
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
    dockerBaseUrl: `http://${options.sharedStandNetwork ? '127.0.0.1' : 'host.docker.internal'}:${address.port}`,
    get arrivalCount() {
      return arrivalCount;
    },
    get calls() {
      return Object.freeze([...calls]);
    },
    get events() {
      return Object.freeze(events.map((event) => Object.freeze({ ...event })));
    },
    get heldRequestIds() {
      return Object.freeze([...heldRequestIds]);
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    },
  };
}
