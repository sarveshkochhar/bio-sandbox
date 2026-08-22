import React, { useEffect, useRef, useState } from 'react';
import { Callout } from './Primitives';
import { chat, loadProviderConfig, ProviderError, type ChatTurn } from '../../core/ai/provider';
import { TOOLS, runTool, SYSTEM_PROMPT } from '../../core/ai/tools';
import { simClient } from '../../state/simClient';
import { useApp } from '../../state/store';
import { WorldBadge } from './WorldsPanel';

/**
 * Side chat room: an assistant with write access to the ENVIRONMENT only, and
 * only to a copy of it.
 *
 * Tool calls are dispatched through core/ai/tools.ts, which refuses anything
 * that is not an environment operation, and refuses any write unless the loaded
 * world is a sandbox copy — the main environment is never writable. Every call
 * it makes is printed in the transcript, so nothing happens to a world without
 * a visible record.
 */

interface Entry {
  who: 'you' | 'assistant' | 'tool' | 'error';
  text: string;
  detail?: string;
}

const MAX_TOOL_ROUNDS = 5;

export function ChatPanel({ onClose }: { onClose?: () => void }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState(loadProviderConfig());
  const setView = useApp((s) => s.setView);
  const turnsRef = useRef<ChatTurn[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setCfg(loadProviderConfig()); }, []);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [entries]);

  const push = (e: Entry) => setEntries((prev) => [...prev, e]);

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    push({ who: 'you', text });
    turnsRef.current.push({ role: 'user', text });
    setBusy(true);
    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const reply = await chat(cfg, SYSTEM_PROMPT, turnsRef.current, TOOLS);
        turnsRef.current.push({ role: 'model', text: reply.text, toolCalls: reply.toolCalls });
        if (reply.text) push({ who: 'assistant', text: reply.text });
        if (!reply.toolCalls.length) break;
        for (const call of reply.toolCalls) {
          const out = await runTool(call.name, call.args);
          push({
            who: 'tool',
            text: `${call.name}(${JSON.stringify(call.args)})`,
            detail: out.summary,
          });
          simClient.pushEvent({
            t: simClient.latest?.telemetry.simTimeSec ?? 0,
            kind: 'world',
            text: `assistant → ${call.name}: ${out.summary}`,
          });
          turnsRef.current.push({ role: 'tool', toolName: call.name, toolResult: out.result });
        }
      }
    } catch (e) {
      push({
        who: 'error',
        text: e instanceof ProviderError ? e.message : e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(false);
    }
  };

  const configured = !!cfg.apiKey;

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="panel-head shrink-0">
        <span>Lab assistant</span>
        <span className="flex items-center gap-1.5">
          <span className="text-3xs text-ink-faint normal-case tracking-normal">
            {cfg.provider === 'gemini' ? 'gemini' : cfg.baseUrl.replace(/^https?:\/\//, '')} · {cfg.model || 'no model'}
          </span>
          <button className="btn btn-sm" onClick={() => setView('settings')}>Key</button>
          {onClose && <button className="btn btn-sm" onClick={onClose}>✕</button>}
        </span>
      </div>

      <WorldBadge />

      <div ref={scrollRef} className="flex-1 min-h-0 scroll-y p-2 space-y-2">
        {!configured && (
          <Callout tone="warn" title="No API key configured">
            Open SETTINGS → Lab assistant and paste a key. For Google Gemini the request goes to
            generativelanguage.googleapis.com; for AIcredits or another OpenAI-compatible provider it
            goes to the base URL you set. The key is kept in this browser only.
          </Callout>
        )}
        {entries.length === 0 && configured && (
          <div className="text-2xs text-ink-faint leading-relaxed">
            In a sandbox world the assistant can change the arena (food, obstacles, light, hazards, or
            invented elements like fire and walls), the organism itself (position, energy, body limits)
            and learning — plasticity on/off and the condition presets.
            <div className="mt-2 space-y-1">
              {[
                'Set fire to the area in front of the organism.',
                'Where is the organism, and what is it sensing right now?',
                'Make the arena dark, then put one bright light in the top-right corner.',
                'Surround the food nearest the organism with a wall, leaving a gap on the left.',
                'Give the fly infinite energy.',
                'Turn learning off so the weights stop changing.',
              ].map((s) => (
                <button key={s} className="btn btn-sm w-full justify-start text-left" onClick={() => setInput(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {entries.map((e, i) => (
          <div key={i} className="text-2xs leading-relaxed">
            {e.who === 'you' && (
              <div className="flex gap-2">
                <span className="label shrink-0 pt-0.5">you</span>
                <span className="text-ink">{e.text}</span>
              </div>
            )}
            {e.who === 'assistant' && (
              <div className="flex gap-2">
                <span className="label shrink-0 pt-0.5 text-accent">ai</span>
                <span className="text-ink-dim whitespace-pre-wrap">{e.text}</span>
              </div>
            )}
            {e.who === 'tool' && (
              <div className="border-l-2 border-accent-warm/50 pl-2 ml-6 font-mono text-3xs">
                <div className="text-accent-warm break-all">{e.text}</div>
                {e.detail && <div className="text-ink-faint break-words">{e.detail}</div>}
              </div>
            )}
            {e.who === 'error' && (
              <div className="border-l-2 border-accent-bad/60 pl-2 text-accent-bad break-words">{e.text}</div>
            )}
          </div>
        ))}
        {busy && <div className="text-2xs text-ink-faint">working…</div>}
      </div>

      <div className="border-t border-line p-2 shrink-0">
        <div className="flex gap-1.5">
          <input
            className="input flex-1"
            placeholder={configured ? 'e.g. add fire near the organism' : 'configure a key first'}
            value={input}
            disabled={!configured || busy}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void send(); }}
          />
          <button className="btn btn-primary" disabled={!configured || busy || !input.trim()} onClick={() => void send()}>
            Send
          </button>
        </div>
        <div className="text-3xs text-ink-faint mt-1.5">
          Sandbox worlds only. The assistant can change the arena, the organism and the learning
          settings of the world shown above — never the main simulation, never another world, and
          never the connectome or individual synaptic weights. The dispatcher refuses the rest.
        </div>
      </div>
    </div>
  );
}
