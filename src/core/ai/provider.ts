/**
 * LLM providers for the lab assistant.
 *
 * Two shapes are supported:
 *  - Google Gemini's native generateContent API (documented endpoint below);
 *  - any OpenAI-compatible /chat/completions endpoint, which is how most
 *    credit-reseller proxies expose models. The base URL is configuration, not
 *    a hard-coded constant, because this project has not verified any specific
 *    proxy's address.
 *
 * Keys are stored in this browser's localStorage and are sent only to the
 * endpoint you configure. They are never written to the data folder, never
 * logged, and never bundled.
 */

export type ProviderId = 'gemini' | 'openai-compatible';

export interface ProviderConfig {
  provider: ProviderId;
  apiKey: string;
  model: string;
  /** only used by openai-compatible; must end without a trailing slash */
  baseUrl: string;
}

export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export const DEFAULT_PROVIDER: ProviderConfig = {
  provider: 'gemini',
  apiKey: '',
  model: 'gemini-2.0-flash',
  baseUrl: '',
};

/**
 * Known endpoints. `aicredits` was supplied by the operator; this project has
 * not independently verified its model list, so the model name is free text.
 */
export const PROVIDER_PRESETS: { id: string; label: string; provider: ProviderId; baseUrl: string; model: string }[] = [
  { id: 'gemini', label: 'Google Gemini (native API)', provider: 'gemini', baseUrl: '', model: 'gemini-2.0-flash' },
  { id: 'aicredits', label: 'AIcredits (OpenAI-compatible)', provider: 'openai-compatible', baseUrl: 'https://aicredits.in/v1', model: 'gemini-2.0-flash' },
  { id: 'custom', label: 'Other OpenAI-compatible endpoint', provider: 'openai-compatible', baseUrl: '', model: '' },
];

export const GEMINI_MODELS = [
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
];

const KEY = 'bio.ai.provider';

export function loadProviderConfig(): ProviderConfig {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_PROVIDER };
    return { ...DEFAULT_PROVIDER, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_PROVIDER };
  }
}

export function saveProviderConfig(c: ProviderConfig) {
  localStorage.setItem(KEY, JSON.stringify(c));
}

/* ----------------------------------------------------------------- schema */

export interface ToolSpec {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ChatTurn {
  role: 'user' | 'model' | 'tool';
  text?: string;
  toolCalls?: { id: string; name: string; args: Record<string, unknown> }[];
  toolName?: string;
  toolResult?: unknown;
}

export interface ChatReply {
  text: string;
  toolCalls: { id: string; name: string; args: Record<string, unknown> }[];
  raw?: unknown;
}

export class ProviderError extends Error {}

/* ----------------------------------------------------------------- gemini */

async function callGemini(
  cfg: ProviderConfig, system: string, turns: ChatTurn[], tools: ToolSpec[],
): Promise<ChatReply> {
  const contents = turns.map((t) => {
    if (t.role === 'tool') {
      return {
        role: 'user',
        parts: [{ functionResponse: { name: t.toolName, response: { result: t.toolResult } } }],
      };
    }
    const parts: Record<string, unknown>[] = [];
    if (t.text) parts.push({ text: t.text });
    for (const c of t.toolCalls ?? []) parts.push({ functionCall: { name: c.name, args: c.args } });
    return { role: t.role === 'model' ? 'model' : 'user', parts };
  });

  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents,
    tools: tools.length
      ? [{
          functionDeclarations: tools.map((t) => ({
            name: t.name, description: t.description, parameters: t.parameters,
          })),
        }]
      : undefined,
    generationConfig: { temperature: 0.4, maxOutputTokens: 1200 },
  };

  const url = `${GEMINI_BASE}/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (json as any)?.error?.message ?? `HTTP ${res.status}`;
    throw new ProviderError(`Gemini: ${msg}`);
  }
  const parts = (json as any)?.candidates?.[0]?.content?.parts ?? [];
  let text = '';
  const toolCalls: ChatReply['toolCalls'] = [];
  for (const p of parts) {
    if (p.text) text += p.text;
    if (p.functionCall) {
      toolCalls.push({
        id: 'c' + toolCalls.length,
        name: p.functionCall.name,
        args: (p.functionCall.args ?? {}) as Record<string, unknown>,
      });
    }
  }
  return { text, toolCalls, raw: json };
}

/* ------------------------------------------------------ openai-compatible */

async function callOpenAICompatible(
  cfg: ProviderConfig, system: string, turns: ChatTurn[], tools: ToolSpec[],
): Promise<ChatReply> {
  if (!cfg.baseUrl) {
    throw new ProviderError(
      'No base URL configured for the OpenAI-compatible provider. Enter the endpoint your ' +
      'credits provider documents, e.g. https://host/v1',
    );
  }
  const messages: Record<string, unknown>[] = [{ role: 'system', content: system }];
  for (const t of turns) {
    if (t.role === 'tool') {
      messages.push({ role: 'tool', tool_call_id: t.toolName, content: JSON.stringify(t.toolResult) });
    } else if (t.role === 'model') {
      messages.push({
        role: 'assistant',
        content: t.text ?? '',
        tool_calls: t.toolCalls?.map((c) => ({
          id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) },
        })),
      });
    } else {
      messages.push({ role: 'user', content: t.text ?? '' });
    }
  }
  const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model,
      messages,
      temperature: 0.4,
      tools: tools.length
        ? tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }))
        : undefined,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (json as any)?.error?.message ?? `HTTP ${res.status}`;
    throw new ProviderError(`${cfg.baseUrl}: ${msg}`);
  }
  const choice = (json as any)?.choices?.[0]?.message ?? {};
  const toolCalls: ChatReply['toolCalls'] = (choice.tool_calls ?? []).map((c: any, i: number) => {
    let args: Record<string, unknown> = {};
    try { args = JSON.parse(c.function?.arguments ?? '{}'); } catch { args = {}; }
    return { id: c.id ?? 'c' + i, name: c.function?.name ?? '', args };
  });
  return { text: choice.content ?? '', toolCalls, raw: json };
}

export function chat(
  cfg: ProviderConfig, system: string, turns: ChatTurn[], tools: ToolSpec[],
): Promise<ChatReply> {
  if (!cfg.apiKey) {
    throw new ProviderError('No API key configured. Add one under SETTINGS → Lab assistant.');
  }
  return cfg.provider === 'gemini'
    ? callGemini(cfg, system, turns, tools)
    : callOpenAICompatible(cfg, system, turns, tools);
}
