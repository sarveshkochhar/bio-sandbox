import React, { useState } from 'react';
import { Panel, Callout } from './Primitives';
import {
  loadProviderConfig, saveProviderConfig, PROVIDER_PRESETS, GEMINI_MODELS,
  chat, ProviderError, type ProviderConfig,
} from '../../core/ai/provider';

/** Provider configuration for the lab assistant. Keys stay in this browser. */
export function AssistantSettings() {
  const [cfg, setCfg] = useState<ProviderConfig>(loadProviderConfig());
  const [status, setStatus] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [reveal, setReveal] = useState(false);

  const update = (patch: Partial<ProviderConfig>) => {
    const next = { ...cfg, ...patch };
    setCfg(next);
    saveProviderConfig(next);
  };

  const presetId = cfg.provider === 'gemini'
    ? 'gemini'
    : PROVIDER_PRESETS.find((p) => p.baseUrl && p.baseUrl === cfg.baseUrl)?.id ?? 'custom';

  const test = async () => {
    setTesting(true);
    setStatus(null);
    try {
      const r = await chat(cfg, 'Reply with the single word: ready.', [{ role: 'user', text: 'ping' }], []);
      setStatus(`OK — model replied: ${(r.text || '(empty)').trim().slice(0, 120)}`);
    } catch (e) {
      setStatus(e instanceof ProviderError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setTesting(false);
    }
  };

  return (
    <Panel title="Lab assistant">
      <div className="p-2.5 space-y-2">
        <div>
          <div className="label mb-1">Endpoint</div>
          <select
            className="select"
            value={presetId}
            onChange={(e) => {
              const p = PROVIDER_PRESETS.find((x) => x.id === e.target.value)!;
              update({ provider: p.provider, baseUrl: p.baseUrl, model: p.model || cfg.model });
            }}
          >
            {PROVIDER_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </div>

        {cfg.provider === 'openai-compatible' && (
          <label className="block">
            <span className="label block mb-1">Base URL</span>
            <input
              className="input"
              placeholder="https://host/v1"
              value={cfg.baseUrl}
              onChange={(e) => update({ baseUrl: e.target.value.trim() })}
            />
          </label>
        )}

        <label className="block">
          <span className="label block mb-1">Model</span>
          {cfg.provider === 'gemini' ? (
            <select className="select" value={cfg.model} onChange={(e) => update({ model: e.target.value })}>
              {GEMINI_MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          ) : (
            <input
              className="input"
              placeholder="model name as documented by the provider"
              value={cfg.model}
              onChange={(e) => update({ model: e.target.value.trim() })}
            />
          )}
        </label>

        <label className="block">
          <span className="label block mb-1">API key</span>
          <div className="flex gap-1.5">
            <input
              className="input"
              type={reveal ? 'text' : 'password'}
              placeholder="paste key"
              value={cfg.apiKey}
              onChange={(e) => update({ apiKey: e.target.value.trim() })}
            />
            <button className="btn" onClick={() => setReveal(!reveal)}>{reveal ? 'HIDE' : 'SHOW'}</button>
          </div>
        </label>

        <div className="flex gap-1.5">
          <button className="btn btn-primary flex-1 justify-center" disabled={testing || !cfg.apiKey} onClick={test}>
            {testing ? 'TESTING…' : 'TEST CONNECTION'}
          </button>
          <button className="btn btn-danger" onClick={() => update({ apiKey: '' })}>CLEAR KEY</button>
        </div>
        {status && <div className="text-2xs text-ink-dim break-words">{status}</div>}

        <Callout tone="warn" title="What the assistant may touch">
          Environment only: arena objects, runtime elements such as fire or walls, and the listed
          environment variables. It cannot change the connectome, neuron model, synaptic weights,
          plasticity or recorded data — those calls are refused by the dispatcher in
          <span className="font-mono"> core/ai/tools.ts</span>, not merely discouraged by the prompt.
        </Callout>
        <Callout tone="info">
          The key is stored in this browser&apos;s localStorage and sent only to the endpoint above. It
          is never written to the data folder and never leaves with an export. Requests go directly
          from your browser to that provider.
        </Callout>
      </div>
    </Panel>
  );
}
