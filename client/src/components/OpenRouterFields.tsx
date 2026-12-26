import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { HOSTED_API, OPENROUTER_PARAM_RANGES, OPENROUTER_SAMPLING_KEYS, isHostedApiModelSlug, sanitizeOpenRouterParams, type HostedApiProvider, type OpenRouterParams } from '@arco/shared';
import { useAppStore } from '../stores/appStore';

// OpenRouter controls shared by the creator, CONFIG and every model picker.
// ALLMODELS uses the same controls; `provider` picks the wording, the status
// that is read and the rule for a model name. It defaults to OpenRouter.

const fieldStyle: CSSProperties = {
  background: 'var(--color-bg-input)', border: '1px solid var(--color-border-hairline)', borderRadius: '3px',
  color: 'var(--color-fg)', fontFamily: 'var(--font-code)', fontSize: '11px', padding: '6px 8px', minWidth: 0, width: '100%', boxSizing: 'border-box',
};
const noteStyle: CSSProperties = { fontSize: '10px', color: 'var(--color-fg-muted)', lineHeight: 1.45 };

// One searchable model field. It lists the pinned models, or the live catalog
// while none is pinned, and also takes any slug typed in full, so a model
// outside the list can be used without pinning it first. A value is passed up
// only when it is a complete slug. ALLMODELS lists the saved favorites, or
// the models it reports while there are none, and takes any name without
// spaces.
export function OpenRouterModelInput({ value, onChange, style, autoFocus, provider = 'openrouter' }: {
  provider?: HostedApiProvider;
  value: string;
  onChange: (slug: string) => void;
  style?: CSSProperties;
  autoFocus?: boolean;
}) {
  const status = useAppStore((s) => s.authStatus?.[provider]);
  const label = HOSTED_API[provider].label;
  const free = provider === 'allmodels';
  const listId = useId();
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  const models = status?.installedModels ?? [];
  const labels = status?.installedModelLabels ?? {};
  const caps = status?.installedModelCapabilities ?? {};
  const trimmed = draft.trim();
  const invalid = trimmed.length > 0 && !isHostedApiModelSlug(provider, trimmed);
  const commit = (next: string) => {
    const slug = next.trim();
    if (isHostedApiModelSlug(provider, slug) && slug !== value) onChange(slug);
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, flex: '1 1 auto' }} data-testid={`${provider}-model-input`}>
      <input
        type="text" value={draft} list={listId} autoFocus={autoFocus}
        spellCheck={false} autoCapitalize="none" autoCorrect="off"
        aria-label={`${label} model`} aria-invalid={invalid}
        placeholder={free ? 'Type a model name' : models.length > 0 ? 'Search models or type author/model' : 'author/model'}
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
      {invalid && <span style={{ ...noteStyle, color: 'var(--color-warning)' }}>{free ? 'A model name is one word with no spaces.' : 'Use the form author/model, for example anthropic/claude-sonnet-4.5.'}</span>}
      {!invalid && free && !trimmed && <span style={noteStyle}>Type the model name as ALLMODELS lists it. It is sent as typed.</span>}
      {!invalid && !free && models.length === 0 && <span style={noteStyle}>No model list yet. Type a slug, or save a key in Settings &gt; Providers &amp; models &gt; OpenRouter.</span>}
    </div>
  );
}

// The four sampling fields and the Text-only switch. Blank means unset: the
// field is left out of the request and the model's default applies. The server
// clamps again on every save and every request.
// live: a form with its own submit button passes each valid keystroke up, so
// a value typed just before the submit click is not lost. Without it (CONFIG,
// where a change is saved at once) a value is passed up when the field loses
// focus, and when the fields are removed from the screen.
export function OpenRouterParamsFields({ value, onChange, compact, live, provider = 'openrouter' }: {
  provider?: HostedApiProvider;
  value: OpenRouterParams | undefined;
  onChange: (next: OpenRouterParams) => void;
  compact?: boolean;
  live?: boolean;
}) {
  const label = HOSTED_API[provider].label;
  const text = (params: OpenRouterParams | undefined) => Object.fromEntries(OPENROUTER_SAMPLING_KEYS.map((key) => [key, params?.[key] === undefined ? '' : String(params[key])])) as Record<string, string>;
  type Switches = { disableTools: boolean; leanContext: boolean };
  const switches = (params: OpenRouterParams | undefined): Switches => ({ disableTools: params?.disableTools === true, leanContext: params?.leanContext === true });
  const parse = (fields: Record<string, string>, on: Switches) => sanitizeOpenRouterParams({ ...fields, ...on }) ?? {};
  const [draft, setDraft] = useState(() => text(value));
  const saved = JSON.stringify(value ?? {});
  const latest = useRef({ draft, value, onChange, saved });
  latest.current = { draft, value, onChange, saved };
  // A saved value replaces the typed text only when it says something else,
  // so "0." or "-" is not rewritten while it is being typed.
  useEffect(() => {
    const typed = JSON.stringify(text(parse(latest.current.draft, switches(undefined))));
    if (typed !== JSON.stringify(text(value))) setDraft(text(value));
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [saved]);
  useEffect(() => () => {
    const now = latest.current;
    const next = parse(now.draft, switches(now.value));
    if (JSON.stringify(next) !== now.saved) now.onChange(next);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, []);
  const commit = (fields: Record<string, string>, on: Switches, tidy = true) => {
    const next = parse(fields, on);
    if (tidy) setDraft(text(next));
    if (JSON.stringify(next) !== saved) onChange(next);
  };
  return (
    <div data-testid={`${provider}-params`} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: compact ? 'repeat(auto-fit, minmax(120px, 1fr))' : 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px' }}>
        {OPENROUTER_SAMPLING_KEYS.map((key) => {
          const range = OPENROUTER_PARAM_RANGES[key];
          return (
            <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 }}>
              <span className="display-font" style={{ fontSize: '9px', letterSpacing: '1px', color: 'var(--color-fg-muted)' }}>{range.label.toUpperCase()}</span>
              <input
                type="text" inputMode="decimal" value={draft[key]} placeholder={`unset (${range.min} to ${range.max})`}
                aria-label={`${label} ${range.label}`}
                onChange={(e) => {
                  const next = { ...draft, [key]: e.target.value };
                  setDraft(next);
                  if (live) commit(next, switches(value), false);
                }}
                onBlur={() => commit(draft, switches(value))}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
                style={fieldStyle}
              />
            </label>
          );
        })}
      </div>
      <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', minHeight: '24px' }}>
        <input type="checkbox" aria-label={`${label} Text-only`} checked={value?.disableTools === true}
          onChange={(e) => commit(draft, { disableTools: e.target.checked, leanContext: e.target.checked ? true : value?.leanContext === true })} style={{ marginTop: '2px' }} />
        <span style={noteStyle}>
          <span style={{ color: 'var(--color-fg)' }}>Text-only (no tools).</span> For writing models that cannot call tools.{provider === 'openrouter' ? ' A model that OpenRouter lists without tool support runs this way by itself.' : ''} Arco offers no tools and refuses any tool call, so the agent cannot read files, run commands or use the cluster tools. In a cluster, Arco puts its mail in the prompt and sends its reply back to the sender.
        </span>
      </label>
      {/* Turning Text-only on turns this on too; after that each is changed alone. */}
      <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', minHeight: '24px' }}>
        <input type="checkbox" aria-label={`${label} Lean context`} checked={value?.leanContext === true}
          onChange={(e) => commit(draft, { disableTools: value?.disableTools === true, leanContext: e.target.checked })} style={{ marginTop: '2px' }} />
        <span style={noteStyle}>
          <span style={{ color: 'var(--color-fg)' }}>Lean context (skip repo instructions, shared plan, and board dump).</span> Arco leaves out the project knowledge base, the skills list, the plan note, the shared cluster plan and the Director's open-work list. The role, the cluster rules and the tools stay. Turning Text-only on turns this on; it can be turned off again.
        </span>
      </label>
    </div>
  );
}
