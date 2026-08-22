import React, { useState } from 'react';
import { useApp } from '../../state/store';
import { MAIN_WORLD_ID } from '../../core/sim/worlds';

/**
 * The world picker. Worlds are documents, each holding its own copy of the
 * environment; the assistant may write only to the selected sandbox world.
 */
export function WorldsPanel({ compact = false }: { compact?: boolean }) {
  const worlds = useApp((s) => s.worlds);
  const activeId = useApp((s) => s.activeWorldId);
  const createWorld = useApp((s) => s.createWorld);
  const switchWorld = useApp((s) => s.switchWorld);
  const renameWorld = useApp((s) => s.renameWorld);
  const deleteWorld = useApp((s) => s.deleteWorld);
  const revertWorld = useApp((s) => s.revertWorld);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const active = worlds.find((w) => w.id === activeId);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); } finally { setBusy(false); }
  };

  return (
    <div className="flex flex-col min-h-0 h-full">
      <div className="p-2 border-b border-line shrink-0">
        <button
          className="btn btn-primary w-full justify-center"
          disabled={busy}
          title="Creates a world containing a full copy of the current simulation — arena, objects and organism"
          onClick={() => void run(() => createWorld())}
        >
          + NEW WORLD
        </button>
      </div>

      <div className="scroll-y flex-1 min-h-0">
        {worlds.map((w) => {
          const isActive = w.id === activeId;
          const edits = w.aiEdits.length;
          return (
            <div
              key={w.id}
              className={`border-b border-line px-2.5 py-2 ${isActive ? 'bg-bg-raised' : ''}`}
            >
              <div className="flex items-center gap-2">
                <button
                  className="min-w-0 flex-1 text-left"
                  disabled={busy || isActive}
                  onClick={() => void run(() => switchWorld(w.id))}
                >
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`w-1 h-1 rounded-full shrink-0 ${isActive ? 'bg-accent-good' : 'bg-transparent'}`}
                    />
                    <span className={`text-2xs truncate ${isActive ? 'text-ink' : 'text-ink-dim'}`}>
                      {w.name}
                    </span>
                    {w.readOnlyForAI && (
                      <span className="text-3xs font-mono text-accent-warm shrink-0">protected</span>
                    )}
                  </span>
                  <span className="block text-3xs text-ink-faint font-mono mt-0.5 pl-2.5">
                    {w.id === MAIN_WORLD_ID
                      ? 'the real simulation · assistant writes refused'
                      : `copy · ${edits} AI edit${edits === 1 ? '' : 's'}`}
                  </span>
                </button>

                {/* Row actions appear on the selected world only, to keep the list quiet. */}
                <span className={`flex items-center gap-1 shrink-0 ${isActive ? '' : 'hidden'}`}>
                  {editing === w.id ? (
                    <>
                      <input
                        className="input w-24 text-2xs"
                        value={draft}
                        autoFocus
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') { renameWorld(w.id, draft); setEditing(null); }
                          if (e.key === 'Escape') setEditing(null);
                        }}
                      />
                      <button
                        className="btn btn-sm"
                        onClick={() => { renameWorld(w.id, draft); setEditing(null); }}
                      >
                        OK
                      </button>
                    </>
                  ) : (
                    <button
                      className="btn btn-sm"
                      title="Rename this world"
                      onClick={() => { setEditing(w.id); setDraft(w.name); }}
                    >
                      ✎
                    </button>
                  )}
                  {edits > 0 && (
                    <button
                      className="btn btn-sm"
                      disabled={busy}
                      title={`Discard all ${edits} assistant edit(s) and restore this world's original state`}
                      onClick={() => void run(() => revertWorld(w.id))}
                    >
                      REVERT AI
                    </button>
                  )}
                  {w.id !== MAIN_WORLD_ID && (
                    <button
                      className="btn btn-sm btn-danger"
                      disabled={busy}
                      title="Delete this world"
                      onClick={() => void run(() => deleteWorld(w.id))}
                    >
                      ✕
                    </button>
                  )}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {!compact && (
        <div className="px-2.5 py-2 border-t border-line shrink-0 text-3xs text-ink-faint leading-relaxed">
          {active?.readOnlyForAI
            ? 'Assistant can read the main simulation but not change it. Create a world to let it work.'
            : `Assistant edits "${active?.name}" only — other worlds are untouched.`}
        </div>
      )}
    </div>
  );
}

/** One-line world indicator + switcher for the chat panel header. */
export function WorldBadge() {
  const worlds = useApp((s) => s.worlds);
  const activeId = useApp((s) => s.activeWorldId);
  const switchWorld = useApp((s) => s.switchWorld);
  const createWorld = useApp((s) => s.createWorld);
  const active = worlds.find((w) => w.id === activeId);
  const [busy, setBusy] = useState(false);

  return (
    <div className="flex items-center gap-1.5 px-2.5 py-1.5 border-b border-line text-2xs shrink-0">
      <select
        className="input py-0.5 min-w-0 flex-1"
        value={activeId}
        disabled={busy}
        onChange={(e) => {
          const id = e.target.value;
          setBusy(true);
          void switchWorld(id).finally(() => setBusy(false));
        }}
      >
        {worlds.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}{w.readOnlyForAI ? ' (protected)' : ''}
          </option>
        ))}
      </select>
      {active?.readOnlyForAI && (
        <button
          className="btn btn-sm btn-primary shrink-0"
          disabled={busy}
          title="The assistant cannot write to the main environment. This creates a copy it can edit."
          onClick={() => { setBusy(true); void createWorld().finally(() => setBusy(false)); }}
        >
          + COPY
        </button>
      )}
    </div>
  );
}
