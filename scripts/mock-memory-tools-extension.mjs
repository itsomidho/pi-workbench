import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';

let callCounter = 0;

function promptText(context) {
  const user = [...context.messages].reverse().find(message => message.role === 'user');
  if (!user) return '';
  return typeof user.content === 'string' ? user.content : (user.content ?? []).filter(block => block.type === 'text').map(block => block.text).join('\n');
}

function response(model, text, call) {
  const stream = createAssistantMessageEventStream();
  const output = {
    role: 'assistant', api: model.api, provider: model.provider, model: model.id,
    usage: { input: 3, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 5, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: call ? 'toolUse' : 'stop', content: [], timestamp: Date.now(),
  };
  queueMicrotask(() => {
    stream.push({ type: 'start', partial: output });
    if (call) {
      const toolCall = { type: 'toolCall', id: `memory-fixture-${++callCounter}`, name: call.name, arguments: call.arguments };
      output.content.push(toolCall);
      stream.push({ type: 'toolcall_start', contentIndex: 0, partial: output });
      stream.push({ type: 'toolcall_delta', contentIndex: 0, delta: JSON.stringify(call.arguments), partial: output });
      stream.push({ type: 'toolcall_end', contentIndex: 0, toolCall, partial: output });
    } else {
      output.content.push({ type: 'text', text });
      stream.push({ type: 'text_start', contentIndex: 0, partial: output });
      stream.push({ type: 'text_delta', contentIndex: 0, delta: text, partial: output });
      stream.push({ type: 'text_end', contentIndex: 0, content: text, partial: output });
    }
    stream.push({ type: 'done', reason: output.stopReason, message: output });
  });
  return stream;
}

export default function (pi) {
  pi.registerProvider('memory-fixture', {
    name: 'Memory tools fixture',
    api: 'mock-memory-api',
    baseUrl: 'http://mock.invalid',
    apiKey: 'fixture-only',
    models: [{
      id: 'memory-model', name: 'memory-model', reasoning: false, input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 1024,
    }],
    streamSimple(model, context) {
      if (context.messages.at(-1)?.role === 'toolResult') return response(model, 'MEMORY_EVAL_DONE');
      const text = promptText(context);
      const search = text.match(/EVAL_SEARCH(?:\s+(\S+))?/);
      const read = text.match(/EVAL_READ:(\S+)/);
      let call = null;
      if (text.includes('EVAL_SEARCH_EXTRA')) call = { name: 'memory_search', arguments: { query: 'synthetic', limit: 5 } };
      else if (text.includes('EVAL_READ_EXTRA')) call = { name: 'memory_read', arguments: { recordId: 'fixture', projectId: 'fixture' } };
      else if (search) call = { name: 'memory_search', arguments: { query: search[1] ?? process.env.PI_MEMORY_FIXTURE_QUERY ?? 'synthetic' } };
      else if (read) call = { name: 'memory_read', arguments: { recordId: read[1] } };
      return response(model, call ? '' : 'MEMORY_EVAL_NO_TOOL', call);
    },
  });
}
