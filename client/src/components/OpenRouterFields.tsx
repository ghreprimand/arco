import { useEffect, useId, useState, type CSSProperties } from 'react';
import { OPENROUTER_PARAM_RANGES, OPENROUTER_SAMPLING_KEYS, isOpenRouterModelSlug, sanitizeOpenRouterParams, type OpenRouterParams } from '@arco/shared';
import { useAppStore } from '../stores/appStore';

// OpenRouter controls shared by the creator, CONFIG and every model picker.

const fieldStyle: CSSProperties = {
  background: 'var(--color-bg-input)', border: '1px solid var(--color-border-hairline)', borderRadius: '3px',
  color: 'var(--color-fg)', fontFamily: 'var(--font-code)', fontSize: '11px', padding: '6px 8px', minWidth: 0, width: '100%', boxSizing: 'border-box',
};
const noteStyle: CSSProperties = { fontSize: '10px', color: 'var(--color-fg-muted)', lineHeight: 1.45 };

// One searchable model field. It lists the pinned models, or the live catalog
// while none is pinned, and also takes any slug typed in full, so a model
// outside the list can be used without pinning it first. A value is passed up
// only when it is a complete slug.
export function OpenRouterModelInput({ value, onChange, style, autoFocus }: {
  value: string;
  onChange: (slug: string) => void;
  style?: CSSProperties;
  autoFocus?: boolean;
}) {
  const status = useAppStore((s) => s.authStatus?.openrouter);
  const listId = useId();
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  const models = status?.installedModels ?? [];
  const labels = status?.installedModelLabels ?? {};
  const caps = status?.installedModelCapabilities ?? {};
  const trimmed = draft.trim();
  const invalid = trimmed.length > 0 && !isOpenRouterModelSlug(trimmed);
  const commit = (next: string) => {
    const slug = next.trim();
    if (isOpenRouterModelSlug(slug) && slug !== value) onChange(slug);
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, flex: '1 1 auto' }} data-testid="openrouter-model-input">
      <input
        type="text" value={draft} list={listId} autoFocus={autoFocus}
        spellCheck={false} autoCapitalize="none" autoCorrect="off"
        aria-label="OpenRouter model" aria-invalid={invalid}
        placeholder={models.length > 0 ? 'Search models or type author/model' : 'author/model'}
        onChange={(e) => { setDraft(e.target.value); if (models.includes(e.target.value)) commit(e.target.value); }}
        onBlur={() => commit(draft)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(draft); } }}
        style={{ ...fieldStyle, ...style, ...(invalid ? { borderColor: 'var(--color-warning)' } : {}) }}
      />
      <datalist id={listId}>
        {models.map((id) => {
          const c = caps[id];
          const meta = [c?.tools ? 'tools' : '', c?.vision ? 'vision' : '', c?.thinking ? 'reasoning' : '', c?.numCtx ? `${Math.round(c.numCtx / 1000)}k` : ''].filter(Boolean).join(' · ');
          return <option key={id} value={id}>{[labels[id], meta].filter(Boolean).join(': ')}</option>;
        })}
      </datalist>
      {invalid && <span style={{ ...noteStyle, color: 'var(--color-warning)' }}>Use the form author/model, for example anthropic/claude-sonnet-4.5.</span>}
      {!invalid && models.length === 0 && <span style={noteStyle}>No model list yet. Type a slug, or save a key in Settings &gt; Providers &amp; models &gt; OpenRouter.</span>}
    </div>
  );
}

// The four sampling fields and the Text-only switch. Blank means unset: the
// field is left out of the request and the model's default applies. The server
// clamps again on every save and every request.
export function OpenRouterParamsFields({ value, onChange, compact }: {
  value: OpenRouterParams | undefined;
  onChange: (next: OpenRouterParams) => void;
  compact?: boolean;
}) {
  const text = (params: OpenRouterParams | undefined) => Object.fromEntries(OPENROUTER_SAMPLING_KEYS.map((key) => [key, params?.[key] === undefined ? '' : String(params[key])])) as Record<string, string>;
  const [draft, setDraft] = useState(() => text(value));
  const saved = JSON.stringify(value ?? {});
  useEffect(() => { setDraft(text(value)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [saved]);
  const commit = (fields: Record<string, string>, disableTools: boolean) => {
    const next = sanitizeOpenRouterParams({ ...fields, disableTools }) ?? {};
    setDraft(text(next));
    if (JSON.stringify(next) !== saved) onChange(next);
  };
  return (
    <div data-testid="openrouter-params" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: compact ? 'repeat(auto-fit, minmax(120px, 1fr))' : 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px' }}>
        {OPENROUTER_SAMPLING_KEYS.map((key) => {
          const range = OPENROUTER_PARAM_RANGES[key];
          return (
            <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 }}>
              <span className="display-font" style={{ fontSize: '9px', letterSpacing: '1px', color: 'var(--color-fg-muted)' }}>{range.label.toUpperCase()}</span>
              <input
                type="text" inputMode="decimal" value={draft[key]} placeholder={`unset (${range.min} to ${range.max})`}
                aria-label={`OpenRouter ${range.label}`}
                onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
                onBlur={() => commit(draft, value?.disableTools === true)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
                style={fieldStyle}
              />
            </label>
          );
        })}
      </div>
      <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', minHeight: '24px' }}>
        <input type="checkbox" checked={value?.disableTools === true} onChange={(e) => commit(draft, e.target.checked)} style={{ marginTop: '2px' }} />
        <span style={noteStyle}>
          <span style={{ color: 'var(--color-fg)' }}>Text-only (no tools).</span> For writing models that cannot call tools. A model that OpenRouter lists without tool support runs this way by itself. Arco offers no tools and refuses any tool call, so the agent cannot read files, run commands or use the cluster tools.
        </span>
      </label>
    </div>
  );
}
