import { HOSTED_API, isHostedApiProvider } from '@arco/shared';
import { ClaudeNativeAccountPicker } from '../ClaudeNativeAccountPicker';
import { useClaudeNativeCatalogFor } from '../../hooks/useClaudeNativeCatalog';
import { selectedClaudeTransport } from '../../utils/claudeAuth';
import { submitClusterCreation } from '../../utils/clusterCreation';
import { ResearchStartForm, isResearchPanel } from './ResearchStartForm';
import { readSavedSettings } from '../../utils/settingsRequests';
import { TerminalSessions } from '../TerminalSessions';
import { MessageGuardControl } from '../ClusterRightPanel/MessageGuardControl';
import { TERMINAL_CODEX_ACCOUNT, DEFAULT_CLAUDE_NATIVE_ACCOUNT, isClaudeNativeProfileId, DEFAULT_OUTPUT_STYLE, OUTPUT_STYLES, resolveOutputStyle, CLUSTER_EFFICIENCY_CREATE_DEFAULT, CLUSTER_MESSAGE_GUARD_CREATE_DEFAULT, newFolderNameError, type ClusterMessageGuard, type ClusterTaskBoardMode, type ClusterProgressMode } from '@arco/shared';
import { useState, useEffect, useRef } from 'react';
import { useAppStore } from '../../stores/appStore';
import { useCodexCatalogFor } from '../../hooks/useCodexCatalog';
import { DEFAULT_CODEX_MODEL, PRIMARY_PROVIDERS, removedProviderReason, presetForText, CLUSTER_EFFICIENCY_LEVELS, CLUSTER_EFFICIENCY_LABELS, CLUSTER_EFFICIENCY_ADDENDUM_MAX } from '@arco/shared';
import type { AuthLoginResult, ModelName, EffortLevel, SessionInfo, ProviderName, ArcoSettings, MemberTier, ClusterEfficiencyLevel, ClusterPreset, ClusterPresetMember, ClusterMemberProvider, WorkflowTemplate, WorkflowTemplateConfig } from '@arco/shared';
import { effortsForModel, clampEffortForProvider, clampEffortForModel } from '../../utils/format';
import { OUTPUT_STYLE_HINT } from '../../utils/outputStyleText';
import { localCapacityProblem, localCapacityUsage, LOCAL_RUNTIME_LABELS, clusterDirectorProblem, isClusterDirector } from '@arco/shared';
import { capDefaultEffort, effortAfterModelChange, initialCreatorDefaults, isAboveDefaultCap, EFFORT_SAVE_NOTE } from '../../utils/effortDefaults';
import { useClusterPresets } from '../../hooks/useClusterPresets';
import { useTemplates } from '../../hooks/useTemplates';
import { ClusterMembersSection } from './ClusterMembersSection';
import { ClusterTemplatePicker, type TemplateMemberChoice } from './ClusterTemplatePicker';
import { useStartupStore } from '../../stores/startupStore';
import { CursorModelSelect } from '../CursorModelSelect';
import { LoginCommand } from '../LoginCommand';
import { ClusterPresetsRow } from './ClusterPresetsRow';
import { SavedClustersList } from '../SavedClustersList';
import { ExistingClustersList } from '../ExistingClustersList';
import { TemplatePickerRow } from './TemplatePickerRow';
import { PastChatsList } from './PastChatsList';
import { ProjectPicker, type ProjectEntry } from './ProjectPicker';
import { usePhoneLayout } from '../../layout/layoutRange';
import type { HomeRoot } from '../../utils/homeModel';
import { projectNameForDirectory } from './projectName';
import { DirectoryBrowser } from '../media/DirectoryPicker';
import { mintTemplateSpawnToken, registerPendingTemplateApply, registerPendingResearchCluster, researchStartNeedsDirector } from './pendingTemplateApply';
import { deriveDisplayNames, CLAUDE_MODELS,  CODEX_MODELS_UI_FALLBACK, MODELS, EFFORT_LABELS, FALLBACK_EFFORTS} from './modelOptions';
import type { Props, MemberDraft } from './types';
import { memberAccessOptions } from './types';
import { PublicProjectBox } from '../PublicProjectBox';
import { PlanChooser } from '../plans/PlanChooser';
import { startPlanGenesis } from '../plans/startPlanGenesis';
import { usePlanGenesisStore } from '../../stores/planGenesisStore';
import { openArchive } from '../../explorer/launch';
import { rememberPublicChoice } from '../../utils/publicProject';
import { PERMISSION_AUTO_NOTE, PERMISSION_SAFE_NOTE } from './permissionNotes';
import { OpenRouterModelInput, OpenRouterParamsFields } from '../OpenRouterFields';
import { availableMemberProviders, firstAvailablePrimaryProvider, memberProviderAvailable, MEMBER_PROVIDER_NAMES, primaryProviderAvailable, primaryProviderOptions, primaryProviderProblem } from './memberProviders';

const PRIMARY_PROVIDER_LABELS: Partial<Record<ProviderName, string>> = {
  claude: 'Claude', codex: 'Codex', cursor: 'Cursor', 'antigravity-cli': 'Antigravity CLI', ollama: 'Ollama', llamacpp: 'llama.cpp', lmstudio: 'LM Studio', strata: 'Strata', deepseek: 'Xolotl',
};
const BOARD_LABELS: Record<ClusterTaskBoardMode, string> = { cluster: 'Cluster-local board', project: 'Project board', none: 'No task board' };
const PROGRESS_LABELS: Record<ClusterProgressMode, string> = { both: 'Keep plan and board current', plan: 'Keep plan current', board: 'Keep board current' };

export function WorkflowCreator({ onCreate, onCreateCluster, onReopenCluster, initialProvider: suppliedProvider }: Props) {
  const phone = usePhoneLayout();
  const [phoneStep, setPhoneStep] = useState<1 | 2>(1);
  const [phoneSessionOptions, setPhoneSessionOptions] = useState(false);
  const [initialProvider] = useState(() => suppliedProvider ?? useAppStore.getState().creatorPrefill?.provider);
  const [researchStartPrefill] = useState(() => useAppStore.getState().creatorPrefill?.researchStart);
  const [researchContinuePrefill] = useState(() => useAppStore.getState().creatorPrefill?.researchContinue);
  const [researchPrefill] = useState(() => useAppStore.getState().creatorPrefill?.researchPrefill);
  const connected = useAppStore((s) => s.connected);
  const clusterCreationPending = useAppStore((s) => s.clusterCreationPending);
  const capabilities = useAppStore((s) => s.capabilities);
  const authStatus = useAppStore((s) => s.authStatus);
  const isProviderEnabled = useAppStore((s) => s.isProviderEnabled);
  const settings = useAppStore((s) => s.settings);
  const setSettings = useAppStore((s) => s.setSettings);
  // Hoisted above the Codex picker list (built at render-top) so that list is
  // scoped to the selected account profile's entitlements (HOME vs WORK).
  const wd = settings?.workflowDefaults;
  const [providerAccountRef, setProviderAccountRef] = useState<string | undefined>(wd?.providerAccountRef);
  const claudeNativeCatalog = useClaudeNativeCatalogFor(isClaudeNativeProfileId(providerAccountRef) ? providerAccountRef : undefined);
  const [codexLoginCommand, setCodexLoginCommand] = useState<string | null>(null);
  const codexCatalog = useCodexCatalogFor(providerAccountRef);
  const cursorCatalog = useAppStore((s) => s.cursorCatalog);
  const efforts: EffortLevel[] = capabilities?.efforts ?? FALLBACK_EFFORTS;
  // Live Codex picker list: prefer catalog, fall back to compile-time list
  // when catalog is empty (cold-start, app-server unavailable). Catalog
  // ships a one-line description per model that we surface as the subline.
  const codexModelsForPicker: { value: ModelName; label: string; subline?: string }[] = (() => {
    if (codexCatalog?.models?.length) {
      return codexCatalog.models
        .filter((m) => !m.hidden)
        .map((m) => ({
          value: m.id as ModelName,
          label: (m.displayName || m.id).toUpperCase(),
          subline: m.description || undefined,
        }));
    }
    return CODEX_MODELS_UI_FALLBACK;
  })();
  // Build the Claude picker from the live catalog when present (rich
  // labels + context-window subline). Falls back to the static aliases
  // when no Native auth has fetched a catalog yet.
  const claudeModelsForPicker: { value: ModelName; label: string; subline?: string }[] = (() => {
    if (claudeNativeCatalog?.models?.length) {
      return claudeNativeCatalog.models.map((m) => {
        const label = (m.displayName ?? m.id ?? '').replace(/^Claude\s+/, '').toUpperCase() || (m.id ?? 'UNKNOWN').toUpperCase();
        const ctxK = m.contextWindow ? `${Math.round(m.contextWindow / 1000)}K` : '?';
        const efforts = effortsForModel('claude', m.id as ModelName, claudeNativeCatalog, codexCatalog).join('/').toUpperCase() || 'NO EFFORT';
        return {
          value: (m.id ?? '') as ModelName,
          label,
          subline: `${ctxK} · ${efforts}`,
        };
      });
    }
    return CLAUDE_MODELS;
  })();
  const cursorModelsForPicker: { value: ModelName; label: string; subline?: string }[] = (() => {
    if (cursorCatalog?.models?.length) {
      return cursorCatalog.models.map((m) => ({
        value: m.id as ModelName,
        label: (m.displayName || m.id).toUpperCase(),
        subline: m.id,
      }));
    }
    return [{ value: 'auto' as ModelName, label: 'AUTO', subline: 'auto' }];
  })();
  const ollamaModelsForPicker: { value: ModelName; label: string; subline?: string }[] =
    (authStatus?.ollama?.installedModels ?? []).map((m) => ({ value: m as ModelName, label: m.toUpperCase(), subline: 'LOCAL · OLLAMA' }));
  const llamacppModelsForPicker: { value: ModelName; label: string; subline?: string }[] =
    (authStatus?.llamacpp?.installedModels ?? []).map((m) => ({ value: m as ModelName, label: m.toUpperCase(), subline: 'LOCAL · LLAMA.CPP' }));
  // LM Studio (M13) is a primary provider, not a cluster member, so its model
  // list is read inline in the MODEL picker below (from authStatus.lmstudio) —
  // no dedicated picker const needed here the way the cluster providers have.
  const clusterModelsForProvider = (provider: ClusterMemberProvider): { value: ModelName; label: string; subline?: string }[] => {
    if (provider === 'codex') return codexModelsForPicker;

    if (provider === 'ollama') return ollamaModelsForPicker;
    if (provider === 'llamacpp') return llamacppModelsForPicker;
    if (provider === 'cursor') return cursorModelsForPicker;
    if (provider === 'antigravity-cli') return (authStatus?.['antigravity-cli']?.installedModels ?? []).map((id) => ({ value: id as ModelName, label: id }));
    if (isHostedApiProvider(provider)) return (authStatus?.[provider]?.installedModels ?? []).map((id) => ({ value: id as ModelName, label: authStatus?.[provider]?.installedModelLabels?.[id] ?? id }));
    return claudeModelsForPicker;
  };
  const defaultClusterModelForProvider = (provider: ClusterMemberProvider): ModelName => {
    const first = clusterModelsForProvider(provider)[0]?.value;
    if (first) return first;
    if (provider === 'codex') return DEFAULT_CODEX_MODEL;

    if (provider === 'ollama' || provider === 'llamacpp') return '' as ModelName;
    return 'opus';
  };
  // Pull initial picker values from stored workflowDefaults so the operator
  // doesn't re-select their usual orchestrator / model / effort on every new
  // workflow. If settings hasn't arrived yet (cold-start), hardcoded fallbacks
  // kick in and a useEffect hydrates when settings lands. (`wd` and
  // providerAccountRef are hoisted above, near the catalog reads.)
  const [name, setName] = useState('');
  const nameEdited = useRef(false);
  const [projectChoices, setProjectChoices] = useState<ProjectEntry[]>([]);
  const [projectLocations, setProjectLocations] = useState<HomeRoot[]>([]);
  const [selectedLocation, setSelectedLocation] = useState('');
  const [folderRefresh, setFolderRefresh] = useState(0);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderParent, setNewFolderParent] = useState('');
  const [newFolderError, setNewFolderError] = useState('');
  const [newFolderBusy, setNewFolderBusy] = useState(false);
  const newFolderPending = useRef(false);
  const [primaryProvider, setPrimaryProvider] = useState<ProviderName>(initialProvider ?? wd?.primaryProvider ?? 'claude');
  // True once the provider comes from an explicit request, a saved default,
  // a template, a resumed session or the operator's own pick. Until then the
  // creator follows the first enabled and connected provider; a chosen
  // provider is never replaced, even when it is not connected.
  const providerChosenRef = useRef(Boolean(initialProvider ?? wd?.primaryProvider));
  const [model, setModel] = useState<ModelName>(wd?.primaryModel ?? 'opus');
  // New work never starts above HIGH; XHIGH/MAX only by an explicit click.
  const [effort, setEffort] = useState<EffortLevel>(() => initialCreatorDefaults(wd).effort);
  const effortExplicitRef = useRef(false);
  const [effortNote, setEffortNote] = useState<string | null>(null);
  const [memberEffortNote, setMemberEffortNote] = useState<string | null>(null);
  const [skipPermissions, setSkipPermissions] = useState(wd?.skipPermissions ?? true);
  const [fastMode, setFastMode] = useState(wd?.fastMode ?? false);
  const [openrouterParams, setOpenrouterParams] = useState<import('@arco/shared').OpenRouterParams>({});
  // Sent only for an OpenRouter tab, and only when something is set.
  const openrouterConfig = isHostedApiProvider(primaryProvider) && Object.keys(openrouterParams).length > 0 ? { openrouterParams } : {};
  // Efficiency/style defaults surfaced on the New-tab so the operator can
  // pick a default once. Tool filtering is Claude Native-only; output style
  // is honored by every provider. Stored under workflowDefaults regardless
  // of the active provider so a transport flip mid-tab picks supported
  // values up automatically. Renamed `caveman` → `terse` 2026-05-10 and
  // `lite` → `plain` in 0.1.5 (see docs/PROVIDERS.md).
  const [efficiencyToolFilter, setEfficiencyToolFilter] = useState<'off' | 'conservative' | 'aggressive'>(() => initialCreatorDefaults(wd).efficiencyToolFilter);
  const [outputStyle, setOutputStyle] = useState<import('@arco/shared').OutputStyle>(() => initialCreatorDefaults(wd).outputStyle);
  // docs/PROVIDERS.md - start a tab already in sticky ultracode. Enabling it
  // auto-sets xhigh (mirrors `/effort ultracode`) and forces CLI at turn time.
  const [ultracode, setUltracode] = useState(false);

  // Re-clamp effort whenever the model or provider changes — picking max on
  // opus-4-6, then switching to sonnet (no max), would otherwise leave
  // effort=max with the picker hiding it. clampEffortForModel walks down to
  // the highest honored level for the new model.
  // An explicit XHIGH/MAX does not carry over to another model or provider:
  // it resets to HIGH with a one-line note. Catalog arrival alone only fits.
  const lastModelRef = useRef(`${primaryProvider}:${String(model)}`);
  useEffect(() => {
    const key = `${primaryProvider}:${String(model)}`;
    const changed = key !== lastModelRef.current;
    lastModelRef.current = key;
    setEffort((prev) => {
      if (!changed) return clampEffortForModel(prev, primaryProvider, model, claudeNativeCatalog, codexCatalog);
      const result = effortAfterModelChange(prev, { explicit: effortExplicitRef.current, ultracode, provider: primaryProvider, model, claudeCatalog: claudeNativeCatalog, codexCatalog });
      if (result.note) setEffortNote(result.note);
      if (isAboveDefaultCap(prev) && !isAboveDefaultCap(result.effort)) effortExplicitRef.current = false;
      return result.effort;
    });
  }, [primaryProvider, model, claudeNativeCatalog]);

  const claudeNative = primaryProvider === 'claude' && selectedClaudeTransport(undefined, settings?.claude?.transport, ultracode) === 'native';
  const chosenAccount = primaryProvider === 'codex' || claudeNative ? providerAccountRef : undefined;
  const codexAccounts = settings?.providerAccounts?.codex ?? [];
  const visibleProviderAccounts = primaryProvider === 'codex' ? codexAccounts : [];
  useEffect(() => {
    if (primaryProvider === 'claude') return;
    if (primaryProvider !== 'codex') {
      setProviderAccountRef(undefined);
      return;
    }
    const accounts = settings?.providerAccounts?.codex ?? [];
    if (accounts.length === 0) {
      setProviderAccountRef(undefined);
      return;
    }
    setProviderAccountRef((prev) => accounts.some((a) => a.id === prev) ? prev : accounts[0]?.id);
  }, [primaryProvider, settings?.providerAccounts?.codex]);

  // Hydrate picker state from stored defaults when settings arrives after
  // the component has already mounted (cold-start race). Ref-guarded so a
  // mid-edit settings refresh can't clobber the operator's in-progress picks.
  const appliedDefaultsRef = useRef(wd !== undefined);
  useEffect(() => {
    if (appliedDefaultsRef.current) return;
    if (!settings?.workflowDefaults) return;
    const d = settings.workflowDefaults;
    if (d.primaryProvider && !initialProvider) { setPrimaryProvider(d.primaryProvider); providerChosenRef.current = true; }
    if (d.primaryModel) setModel(d.primaryModel);
    if (d.primaryEffort) setEffort(capDefaultEffort(d.primaryEffort));
    if (d.providerAccountRef) setProviderAccountRef(d.providerAccountRef);
    if (d.skipPermissions !== undefined) setSkipPermissions(d.skipPermissions);
    if (d.fastMode !== undefined) setFastMode(d.fastMode);
    if (d.efficiencyToolFilter !== undefined) setEfficiencyToolFilter(d.efficiencyToolFilter);
    if (d.outputStyle !== undefined) setOutputStyle(resolveOutputStyle(d.outputStyle));
    appliedDefaultsRef.current = true;
  }, [settings]);

  // No saved or explicit provider: start on the first enabled and connected
  // one once Settings and the connection check have answered. Runs until it
  // has picked once, so a later sign-in never switches a form mid-edit.
  useEffect(() => {
    if (providerChosenRef.current || !settings || !authStatus) return;
    const first = firstAvailablePrimaryProvider(authStatus, isProviderEnabled);
    if (!first) return;
    providerChosenRef.current = true;
    if (first !== primaryProvider) selectPrimaryProvider(first);
  }, [settings, authStatus]);

  const activeModelOptions: { value: ModelName; label: string; subline?: string }[] | null = (() => {
    if (!PRIMARY_PROVIDERS.includes(primaryProvider) || primaryProvider === 'cursor') return null;

    if (primaryProvider === 'codex') return codexModelsForPicker;
    if (primaryProvider === 'antigravity-cli') return (authStatus?.['antigravity-cli']?.installedModels ?? []).map(m => ({ value: m as ModelName, label: m }));

    if (primaryProvider === 'ollama') return ollamaModelsForPicker;
    if (primaryProvider === 'llamacpp') return llamacppModelsForPicker;
    if (primaryProvider === 'strata' || primaryProvider === 'deepseek' || isHostedApiProvider(primaryProvider)) {
      return (authStatus?.[primaryProvider]?.installedModels ?? []).map((m) => ({ value: m as ModelName, label: authStatus?.[primaryProvider]?.installedModelLabels?.[m] ?? m }));
    }
    if (primaryProvider === 'lmstudio') {
      return (authStatus?.lmstudio?.installedModels ?? []).map((m) => ({ value: m as ModelName, label: m }));
    }
    return claudeModelsForPicker;
  })();

  // An HTML <select> whose `value` matches no <option>
  // renders the FIRST option while state keeps the unmatched value, and no
  // onChange ever fires to reconcile them. A stored default that is a model
  // family alias would show the first option as selected and create the
  // workflow on the alias, which 404s on the Native transport. Snap state to what
  // is actually displayed so the picker can't disagree with itself. Runs after
  // the defaults hydrate above, so a stale stored default self-heals.
  useEffect(() => {
    if (!activeModelOptions || activeModelOptions.length === 0) return;
    if (activeModelOptions.some((m) => String(m.value) === String(model))) return;
    setModel(activeModelOptions[0].value);
  }, [activeModelOptions, model]);

  // Save-as-defaults affordance — persists the current picker state to
  // ~/.arco/settings.json under `workflowDefaults` so the next workflow
  // pre-selects the same orchestrator / model / effort / toggles.
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [defaultsSavedAt, setDefaultsSavedAt] = useState<number | null>(null);
  const saveAsDefaults = async () => {
    if (savingDefaults) return;
    setSavingDefaults(true);
    const savedEffort = capDefaultEffort(effort, primaryProvider, model, claudeNativeCatalog, codexCatalog);
    setEffortNote(savedEffort !== effort ? EFFORT_SAVE_NOTE : null);
    const patch: Partial<ArcoSettings> = {
      workflowDefaults: {
        primaryProvider,
        primaryModel: model,
        primaryEffort: savedEffort,
        ...(chosenAccount ? { providerAccountRef: chosenAccount } : {}),
        skipPermissions,
        fastMode,
        efficiencyToolFilter,
        outputStyle,
      },
    };
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await readSavedSettings(res);
      setSettings(data);
      setDefaultsSavedAt(Date.now());
    } catch { /* silently fail; next click retries */ }
    finally { setSavingDefaults(false); }
  };

  // top-of-form mode toggle. Picks whether the +NEW form
  // creates a single workflow (legacy behaviour, default) or a cluster of
  // N fresh workers (new path). State is component-local; flipping does
  // NOT reset the shared fields (cwd / defaults stay).
  // Home pre-fill (mode/project/session) is read for the initial state here
  // and cleared once in the effect below; nothing launches by itself.
  const [mode, setMode] = useState<'single' | 'chat' | 'cluster' | 'genesis' | 'research'>(() => useAppStore.getState().creatorPrefill?.mode ?? 'single');
  const [quickResearchStart, setQuickResearchStart] = useState(false);
  const [incognito, setIncognito] = useState(false);
  // docs/ARCHITECTURE.md - Genesis mode collects just a working name + the
  // Spark at creation; the staged conversation + the GENESIS right-panel tab
  // fill the rest of the seed. No working directory: the workflow is created
  // cwd-less and the server runs it in a scratch ideation dir until scaffold.
  const [spark, setSpark] = useState('');
  // cluster-only optional name (≤64; empty = derived default).
  const [clusterName, setClusterName] = useState('');
  const [clusterPlanGoal, setClusterPlanGoal] = useState('');
  const [planChoice, setPlanChoice] = useState<'none' | 'existing' | 'director' | 'genesis'>('none');
  const [selectedPlan, setSelectedPlan] = useState<{ id: string; title: string; cwd: string } | null>(null);
  const [creatorDraftKey] = useState(mintTemplateSpawnToken);
  const genesisAttempt = useRef(0);
  const genesisStarting = useRef(false);
  const [openingGenesis, setOpeningGenesis] = useState(false);
  useEffect(() => () => { genesisAttempt.current += 1; }, []);
  useEffect(() => {
    if (mode !== 'cluster') {
      genesisAttempt.current += 1;
      usePlanGenesisStore.getState().cancelCreator(creatorDraftKey);
    }
  }, [mode, creatorDraftKey]);
  const genesisResults = usePlanGenesisStore(s => s.results);
  const creatorGenesisPending = usePlanGenesisStore(s => Object.values(s.pending).some(origin => origin.kind === 'creator' && origin.creatorDraftKey === creatorDraftKey));
  const draftInitialPlan = planChoice === 'director';
  // per-cluster efficiency level chosen at create time (cluster-
  // wide, not per-member). New creation uses Balanced independently of the
  // message guard; the optional NOTE appends to the generated policy.
  const [clusterEfficiency, setClusterEfficiency] = useState<ClusterEfficiencyLevel>(CLUSTER_EFFICIENCY_CREATE_DEFAULT);
  const [clusterEfficiencyNote, setClusterEfficiencyNote] = useState('');
  const [messageGuard, setMessageGuard] = useState<ClusterMessageGuard>({ ...CLUSTER_MESSAGE_GUARD_CREATE_DEFAULT });
  const [clusterBoard, setClusterBoard] = useState<ClusterTaskBoardMode>('cluster');
  const [clusterProgress, setClusterProgress] = useState<ClusterProgressMode>('both');
  // cluster member draft list. Lazy-initialized to 2 rows
  // (the minimum to submit) the first time CLUSTER mode is opened.
  const [members, setMembers] = useState<MemberDraft[]>([]);
  // cluster presets (operator-saved member templates). The
  // PRESETS row above the DEFAULT FOR NEW MEMBERS banner shows pills for
  // each saved shape; clicking a pill overwrites `members` (and `clusterName`
  // when blank). Cwd is intentionally NOT part of the preset surface — the
  // operator picks cwd independently each time.
  const clusterPresets = useClusterPresets();
  const [presetSaveOpen, setPresetSaveOpen] = useState(false);
  const [presetSaveName, setPresetSaveName] = useState('');
  const [presetSaveError, setPresetSaveError] = useState('');
  const [presetSavingBusy, setPresetSavingBusy] = useState(false);

  // §D4 — single-workflow templates ("recipes"). TEMPLATES row above the form
  // in SINGLE mode mirrors the cluster PRESETS row: pills apply a saved config
  // snapshot (provider/model/effort/permissions + optional cwd + optional
  // seedPrompt/plan); save captures the current creator config.
  const templates = useTemplates();
  const [tmplSaveOpen, setTmplSaveOpen] = useState(false);
  const [tmplSaveName, setTmplSaveName] = useState('');
  const [tmplSaveError, setTmplSaveError] = useState('');
  const [tmplSavingBusy, setTmplSavingBusy] = useState(false);
  // Set by applyTemplate so the deferred seedPrompt/plan land on the next tab
  // this creator mints. Drained when handleCreate threads it onto the spawn.
  const pendingTemplateRef = useRef<{ seedPrompt?: string; plan?: string; researchStart?: { clusterId: string; token: string } } | null>(null);
  const [templateHasPlan, setTemplateHasPlan] = useState(false);
  // 2-col layout breakpoint. ≥1200px viewport => 2 columns,
  // otherwise single column (existing behaviour). Matched via matchMedia
  // rather than a CSS file so all styling stays inline + theme-token-driven.
  const [isWide, setIsWide] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1200px)').matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(min-width: 1200px)');
    const handler = (e: MediaQueryListEvent) => setIsWide(e.matches);
    // Older Safari uses addListener / removeListener; modern browsers ship
    // addEventListener('change'). Use the modern API only — Arco targets
    // recent Chromium/Firefox/Safari.
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, []);

  // Advanced options
  const [showAdvanced, setShowAdvanced] = useState(false);
  // Cluster mode: member defaults and coordination policy stay collapsed so
  // the required folder and member list come first.
  const [memberDefaultsOpen, setMemberDefaultsOpen] = useState(false);
  const [clusterPolicyOpen, setClusterPolicyOpen] = useState(false);
  // I5 — RUN OPTIONS band collapse (default expanded so nothing hides on first
  // paint) + working-directory tree collapse (Browse toggle, default open).
  const [showRunOptions, setShowRunOptions] = useState(true);
  // Folder tree stays collapsed: the project list above it is the primary pick.
  const [showBrowser, setShowBrowser] = useState(false);
  const [additionalDirsRaw, setAdditionalDirsRaw] = useState('');
  const [fallbackModel, setFallbackModel] = useState<ModelName | ''>('');

  // Working directory
  const [workDir, setWorkDir] = useState(() => {
    const prefill = useAppStore.getState().creatorPrefill;
    return prefill && prefill.mode !== 'chat' && prefill.mode !== 'genesis' ? prefill.workDir ?? '' : '';
  });
  const initialResearchDir = useRef(workDir);
  const lastPlanFolder = useRef(workDir);
  const currentPlanFolder = useRef(workDir);
  currentPlanFolder.current = workDir;

  const createProjectFolder = async () => {
    if (newFolderPending.current) return;
    const invalid = newFolderNameError(newFolderName);
    if (invalid) { setNewFolderError(invalid); return; }
    if (!newFolderParent || !projectLocations.some(root => root.path === newFolderParent && root.exists)) {
      setNewFolderError('Choose a reachable project location.'); return;
    }
    const previousFolder = workDir;
    newFolderPending.current = true; setNewFolderBusy(true); setNewFolderError('');
    try {
      const response = await fetch('/api/mkdir', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ parent: newFolderParent, name: newFolderName, exclusive: true }) });
      const data = await response.json() as { path?: unknown; error?: string };
      if (!response.ok || typeof data.path !== 'string') throw new Error(data.error || 'Could not create the folder.');
      setFolderRefresh(value => value + 1);
      if (currentPlanFolder.current === previousFolder) {
        setWorkDir(data.path); setNewFolderOpen(false); setNewFolderName('');
      } else {
        setNewFolderError('The folder was created, but the project selection changed. Select the new folder to use it.');
      }
    } catch (err) { setNewFolderError(err instanceof Error ? err.message : 'Could not create the folder.'); }
    finally { newFolderPending.current = false; setNewFolderBusy(false); }
  };
  useEffect(() => {
    if (lastPlanFolder.current !== workDir) {
      lastPlanFolder.current = workDir;
      usePlanGenesisStore.getState().cancelCreator(creatorDraftKey);
      setSelectedPlan(null);
      if (planChoice === 'existing' || planChoice === 'genesis') setPlanChoice('none');
    }
  }, [workDir, planChoice, creatorDraftKey]);
  useEffect(() => {
    const found = Object.entries(genesisResults).find(([, result]) => result.origin.kind === 'creator' && result.origin.creatorDraftKey === creatorDraftKey);
    if (!found) return;
    const [workflowId, result] = found;
    if (result.origin.cwd === workDir && result.planId) {
      const planId = result.planId;
      setSelectedPlan({ id: planId, title: 'Genesis plan', cwd: workDir });
      setPlanChoice('existing');
      void fetch(`/api/plans/body?path=${encodeURIComponent(workDir)}&planId=${encodeURIComponent(planId)}`)
        .then(async response => response.ok ? await response.json() as { plan?: { title?: string } } : null)
        .then(data => {
          if (data?.plan?.title) setSelectedPlan(current => current?.id === planId ? { ...current, title: data.plan!.title! } : current);
        }).catch(() => {});
    } else {
      setSelectedPlan(null);
      setPlanChoice('none');
    }
    usePlanGenesisStore.getState().clearResult(workflowId);
  }, [genesisResults, creatorDraftKey, workDir]);
  const [browserPath, setBrowserPath] = useState('');
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsPath, setSessionsPath] = useState('');
  const sessionScope = useRef(workDir);
  sessionScope.current = workDir;
  const sessionRequest = useRef(0);
  const [selectedSessionId, setSelectedSessionId] = useState<string | undefined>(undefined);
  const [conversationMode, setConversationMode] = useState<'new' | 'resume'>('new');

  // Load sessions when workDir changes
  useEffect(() => {
    setSessions([]);
    setSessionsPath('');
    setSelectedSessionId(undefined);
    if (workDir) void fetchSessions(workDir);
    else { sessionRequest.current++; setSessionsLoading(false); }
  }, [workDir]);

  useEffect(() => {
    if (workDir && !nameEdited.current) setName(projectNameForDirectory(workDir, projectChoices));
  }, [workDir, projectChoices]);

  async function fetchSessions(path: string): Promise<SessionInfo[]> {
    const request = ++sessionRequest.current;
    setSessionsLoading(true);
    try {
      const res = await fetch(`/api/sessions?path=${encodeURIComponent(path)}`);
      if (!res.ok) throw new Error(`Session list failed (${res.status})`);
      const data = await res.json();
      if (sessionScope.current !== path || sessionRequest.current !== request) return [];
      const list: SessionInfo[] = Array.isArray(data.sessions) ? data.sessions : [];
      setSessions(list);
      setSessionsPath(path);
      setSelectedSessionId((id) => list.some((s) => s.sessionId === id) ? id : undefined);
      return list;
    } catch {
      if (sessionScope.current === path && sessionRequest.current === request) { setSessions([]); setSessionsPath(''); }
      return [];
    } finally {
      if (sessionScope.current === path && sessionRequest.current === request) setSessionsLoading(false);
    }
  }

  const openResumeMode = () => {
    setConversationMode('resume');
    if (workDir) void fetchSessions(workDir);
  };

  // Selecting a session pins the provider to the session's CLI so
  // `--resume <uuid>` targets the right binary. Effort stays operator-chosen
  // (it's per-turn on every provider). Model would ideally stay fixed too,
  // but the CLIs accept a new -m on resume and it's handy for model-swap
  // experiments — leave it editable with the selected session's provider
  // narrowing the dropdown automatically.
  const selectSession = (s: SessionInfo) => {
    setSelectedSessionId(s.sessionId);
    if (s.providerAccountRef) setProviderAccountRef(s.providerAccountRef);
    if (s.provider !== primaryProvider) {
      providerChosenRef.current = true;
      setPrimaryProvider(s.provider);
      if (s.provider === 'claude') setModel(claudeModelsForPicker[0]?.value ?? 'opus');
      if (s.provider === 'codex') setModel(DEFAULT_CODEX_MODEL);


      setEffort(clampEffortForProvider(effort, s.provider));
    }
    if (s.arcoName && !name) { nameEdited.current = true; setName(s.arcoName); }
  };

  // Apply the rest of a Home pre-fill once: the folder listing, chat-capable
  // provider, and the chosen saved session selected in RESUME.
  useEffect(() => {
    const prefill = useAppStore.getState().takeCreatorPrefill();
    if (!prefill) return;
    if (prefill.researchStart) pendingTemplateRef.current = { seedPrompt: prefill.researchStart.seedPrompt, researchStart: { clusterId: prefill.researchStart.clusterId, token: prefill.researchStart.token } };

    const dir = prefill.mode === 'single' || prefill.mode === 'cluster' ? prefill.workDir : undefined;
    if (dir) setBrowserPath(dir);
    if (dir && prefill.resumeSessionId) {
      setConversationMode('resume');
      void fetchSessions(dir).then((list) => {
        if (sessionScope.current !== dir) return;
        const found = list.find((x) => x.sessionId === prefill.resumeSessionId);
        if (found) selectSession(found);
        else setConversationMode('new');
      });
    }
    // Mount-time only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draftFromDefaults = (): MemberDraft => {
    const preferred: ClusterMemberProvider =
      primaryProvider === 'codex' || primaryProvider === 'ollama' || primaryProvider === 'llamacpp'
        ? primaryProvider
        : 'claude';
    // New members start on a connected, enabled provider when one exists.
    const connectedProviders = availableMemberProviders(authStatus, isProviderEnabled);
    const provider: ClusterMemberProvider = connectedProviders.length === 0 || connectedProviders.includes(preferred) ? preferred : connectedProviders[0]!;
    const fallbackModel: ModelName = defaultClusterModelForProvider(provider);
    const isFencedModel = provider === primaryProvider;
    const m: ModelName = isFencedModel ? model : fallbackModel;
    const effortClamped = capDefaultEffort(effort, provider, m, claudeNativeCatalog, codexCatalog);
    return {
      key: crypto.randomUUID(),
      provider,
      model: m,
      effort: effortClamped,
      providerAccountRef: provider === primaryProvider ? chosenAccount : undefined,
      displayName: '',
      role: '',
      tier: '',
      focus: '',
      skipPermissions,
      fastMode,
      efficiencyToolFilter,
      outputStyle,
      expanded: false,
    };
  };

  // first time the operator flips to CLUSTER mode, seed two
  // default rows so the form is immediately submittable after picking a cwd.
  // Subsequent flips back/forth preserve whatever they had built.
  useEffect(() => {
    if (mode === 'cluster' && members.length === 0) {
      const first = draftFromDefaults();
      setMembers([researchStartPrefill ? { ...first, role: 'Director' } : first, draftFromDefaults()]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // Built-in templates replace the member list only after the review step.
  // Tuning and permissions follow the current page defaults, like + ADD MEMBER.
  const applyClusterTemplate = (chosen: TemplateMemberChoice[]) => {
    setMembers(chosen.map((c) => ({
      key: crypto.randomUUID(),
      provider: c.provider,
      model: c.model,
      effort: c.effort,
      providerAccountRef: c.provider === 'codex' ? (primaryProvider === 'codex' ? providerAccountRef : codexAccounts[0]?.id) : c.provider === 'claude' && claudeNative ? chosenAccount : undefined,
      displayName: '',
      role: c.role,
      tier: c.tier ?? '',
      focus: '',
      skipPermissions,
      fastMode: c.provider === 'claude' ? fastMode : false,
      efficiencyToolFilter,
      outputStyle,
      expanded: false,
    })));
  };

  const addMember = () => {
    setMembers((prev) => [...prev, draftFromDefaults()]);
  };
  const removeMember = (key: string) => {
    setMembers((prev) => prev.filter((m) => m.key !== key));
  };
  const updateMember = (key: string, patch: Partial<MemberDraft>) => {
    setMembers((prev) => prev.map((m) => {
      if (m.key !== key) return m;
      const next = { ...m, ...patch };
      // Re-clamp effort whenever provider or model changes from inside the
      // row editor (mirrors the top-level useEffect on primaryProvider/model).
      if ((patch.provider !== undefined && patch.provider !== m.provider) || (patch.model !== undefined && patch.model !== m.model)) {
        const result = effortAfterModelChange(next.effort, { explicit: true, ultracode: false, provider: next.provider, model: next.model, claudeCatalog: claudeNativeCatalog, codexCatalog });
        if (result.note) setMemberEffortNote(`Member ${m.displayName || '#' + (prev.indexOf(m) + 1)}: ${result.note}`);
        next.effort = result.effort;
      } else if (patch.provider !== undefined || patch.model !== undefined) {
        next.effort = clampEffortForModel(next.effort, next.provider, next.model, claudeNativeCatalog, codexCatalog);
      }
      return next;
    }));
  };

  // Switch the primary provider and reset model and effort to what it offers.
  function selectPrimaryProvider(p: ProviderName) {
    if (p !== primaryProvider) setProviderAccountRef(undefined);
    setPrimaryProvider(p);
    // Newest catalog model, not the `opus` family alias: the alias
    // isn't in the picker's option list, so hard-coding it here
    // left the select displaying a model the tab wasn't on (and
    // 404'd on Native). Cold catalog still falls back to the alias.
    if (p === 'claude') setModel(claudeModelsForPicker[0]?.value ?? 'opus');

    if (p === 'codex') setModel(DEFAULT_CODEX_MODEL);

    if (p === 'cursor') setModel('auto');
    if (p === 'antigravity-cli') setModel((authStatus?.['antigravity-cli']?.installedModels?.[0] ?? '') as ModelName);

    // Default to the first installed local model so single-model
    // setups need no second pick; fall back to the historical
    // reviewer slot for Ollama, leave as-is for llama.cpp if empty.
    if (p === 'ollama') { const tags = authStatus?.ollama?.installedModels ?? []; setModel(tags[0] ?? 'heretic'); }
    if (p === 'llamacpp') { const aliases = authStatus?.llamacpp?.installedModels ?? []; if (aliases[0]) setModel(aliases[0]); }
    if (p === 'deepseek') { const ids = authStatus?.deepseek?.installedModels ?? []; setModel((ids[0] ?? '') as ModelName); }
    if (p === 'strata') { const ids = authStatus?.strata?.installedModels ?? []; setModel((ids[0] ?? '') as ModelName); }
    if (p === 'lmstudio') { const ids = authStatus?.lmstudio?.installedModels ?? []; setModel((ids[0] ?? '') as ModelName); }
    // OpenRouter: the first pinned model, or none until one is chosen.
    if (isHostedApiProvider(p)) setModel((authStatus?.[p]?.modelsPinned ? authStatus[p]?.installedModels?.[0] ?? '' : '') as ModelName);
    // Re-normalize effort to what the new provider honors.
    setEffort(clampEffortForProvider(effort, p));
  }

  const supportedProvider = PRIMARY_PROVIDERS.includes(primaryProvider);
  // Single, chat and genesis launch on the primary provider; it must be
  // enabled and connected. The reason is shown beside the launch button.
  const providerProblem = supportedProvider && mode !== 'cluster'
    ? primaryProviderProblem(primaryProvider, authStatus, isProviderEnabled, PRIMARY_PROVIDER_LABELS[primaryProvider] ?? primaryProvider)
    : null;
  const providerReady = providerProblem === null;
  const canLaunch = (!researchStartPrefill || workDir === initialResearchDir.current) && supportedProvider && providerReady && connected && workDir && (conversationMode !== 'resume' || (!sessionsLoading && sessionsPath === workDir && sessions.some((s) => s.sessionId === selectedSessionId)));
  const canLaunchChat = (!researchContinuePrefill || !incognito) && !(incognito && primaryProvider === 'antigravity-cli') && supportedProvider && providerReady && connected && Boolean(model && String(model).trim()) && (!incognito || (primaryProvider !== 'cursor' && primaryProvider !== 'llamacpp' && primaryProvider !== 'strata' && primaryProvider !== 'deepseek'));
  const unavailableMembers = mode === 'cluster' ? members.flatMap((m, i) =>
    memberProviderAvailable(m.provider, authStatus, isProviderEnabled) ? [] : [`Member #${i + 1}${m.displayName.trim() ? ` (${m.displayName.trim()})` : ''}: ${MEMBER_PROVIDER_NAMES[m.provider]} ${!authStatus ? 'connection is being checked' : !isProviderEnabled(m.provider) ? 'is turned off in Settings' : 'is not connected'}.`]
  ) : [];
  const clusterSubmitProblems = (() => {
    if (mode !== 'cluster') return [] as string[];
    const problems: string[] = [];
    if (!workDir) problems.push('Pick a shared project folder.');
    if (researchStartPrefill && workDir !== initialResearchDir.current) problems.push('Choose the folder containing the copied research to keep its draft.');
    if (members.length < 2) problems.push('Cluster needs at least 2 members.');
    const directorProblem = clusterDirectorProblem(members.map((m) => m.role));
    if (directorProblem) problems.push(directorProblem);
    if (researchStartNeedsDirector(!!researchStartPrefill && workDir === initialResearchDir.current, members.map(member => member.role))) problems.push('Choose a Director to receive the research draft.');
    if (draftInitialPlan && clusterPlanGoal.trim().split(/\s+/).filter(Boolean).length < 20) problems.push('Add more detail: the goal, what done looks like, constraints, and what must not change.');
    if (draftInitialPlan && !members.some((member) => isClusterDirector(member.role))) problems.push('Choose a director below to draft the plan.');
    if (planChoice === 'existing' && (!selectedPlan || selectedPlan.cwd !== workDir)) problems.push('Choose a plan to attach.');
    if (planChoice === 'genesis') problems.push('Finish or cancel the Genesis draft before creating the cluster.');
    // Mirrors the server's local capacity check (Connections > Ollama / llama.cpp).
    const localProblem = localCapacityProblem(members.map((m) => m.provider), settings?.localClusterCapacity);
    if (localProblem) problems.push(localProblem);
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      if (!m.model || String(m.model).trim().length === 0) {
        problems.push(`Member #${i + 1}: pick a model.`);
      }
    }
    return problems;
  })();
  const canLaunchCluster = connected && clusterSubmitProblems.length === 0 && unavailableMembers.length === 0;
  // Genesis launches with no cwd — gate on a working name + a Spark instead.
  const canLaunchGenesis = primaryProvider !== 'antigravity-cli' && supportedProvider && providerReady && connected && name.trim().length > 0 && spark.trim().length > 0;

  // apply a saved preset: overwrite the MEMBERS list and
  // (if the operator hasn't typed a cluster name yet) seed clusterName from
  // the preset's optional template. Cwd is NEVER touched — presets are
  // project-agnostic by design. Each member from the preset spawns a fresh
  // MemberDraft (new react key, collapsed). Models stored in the preset are
  // applied as-is; if a model has since been renamed in the live catalog
  // the cluster-create path's apply-time validation will flag it.
  const applyPreset = (preset: ClusterPreset) => {
    const drafts: MemberDraft[] = preset.members.map((m) => ({
      key: crypto.randomUUID(),
      provider: m.provider,
      model: m.model as ModelName,
      effort: capDefaultEffort((m.effort as EffortLevel | undefined) ?? 'medium', m.provider, m.model as ModelName, claudeNativeCatalog, codexCatalog),
      providerAccountRef: m.provider === 'codex' || m.provider === 'claude' ? m.providerAccountRef : undefined,
      ...memberAccessOptions(m),
      displayName: m.displayName ?? '',
      role: m.role ?? '',
      tier: (m.tier as MemberTier | undefined) ?? '',
      focus: m.focus ?? '',
      skipPermissions: m.skipPermissions ?? skipPermissions,
      fastMode: m.fastMode ?? false,
      ...(m.openrouterParams ? { openrouterParams: m.openrouterParams } : {}),
      efficiencyToolFilter: m.efficiencyToolFilter ?? 'off',
      outputStyle: resolveOutputStyle(m.outputStyle),
      expanded: false,
    }));
    setMembers(drafts);
    if (preset.clusterNameTemplate && clusterName.trim().length === 0) {
      setClusterName(preset.clusterNameTemplate.slice(0, 64));
    }
  };

  const deletePresetWithConfirm = async (preset: ClusterPreset) => {
    if (!window.confirm(`Delete preset "${preset.name}"?`)) return;
    try {
      await clusterPresets.delete(preset.id);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    }
  };

  // Save the current cluster-mode form state as a new preset. Strips runtime-
  // only fields (key, expanded) and skips empty optional strings so the on-
  // disk shape stays minimal. CLUSTER NAME → clusterNameTemplate when non-
  // empty. Mirrors the gating used by the CREATE CLUSTER button.
  const saveCurrentAsPreset = async () => {
    const name = presetSaveName.trim();
    if (!name) {
      setPresetSaveError('Name required.');
      return;
    }
    if (members.length < 2) {
      setPresetSaveError('Need at least 2 members.');
      return;
    }
    setPresetSavingBusy(true);
    setPresetSaveError('');
    const derived = deriveDisplayNames(members);
    const presetMembers: ClusterPresetMember[] = members.map((m, i) => ({
      provider: m.provider,
      model: String(m.model),
      ...(m.effort ? { effort: m.effort } : {}),
      ...((m.provider === 'codex' || m.provider === 'claude') && m.providerAccountRef ? { providerAccountRef: m.providerAccountRef } : {}),
      ...memberAccessOptions(m),
      displayName: derived[i]!,
      ...(m.role.trim().length > 0 ? { role: m.role.trim() } : {}),
      ...(m.tier ? { tier: m.tier } : {}),
      ...(m.focus.trim().length > 0 ? { focus: m.focus.trim() } : {}),
      skipPermissions: m.skipPermissions,
      ...(m.fastMode ? { fastMode: true } : {}),
      ...(m.efficiencyToolFilter !== 'off' ? { efficiencyToolFilter: m.efficiencyToolFilter } : {}),
      ...(m.outputStyle !== DEFAULT_OUTPUT_STYLE ? { outputStyle: m.outputStyle } : {}),
      ...(isHostedApiProvider(m.provider) && m.openrouterParams && Object.keys(m.openrouterParams).length > 0 ? { openrouterParams: m.openrouterParams } : {}),
    }));
    try {
      await clusterPresets.save({
        name,
        ...(clusterName.trim().length > 0 ? { clusterNameTemplate: clusterName.trim() } : {}),
        members: presetMembers,
      });
      setPresetSaveOpen(false);
      setPresetSaveName('');
    } catch (err) {
      setPresetSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setPresetSavingBusy(false);
    }
  };

  // §D4 — apply a saved template: pre-fill provider/model/effort/permissions +
  // any captured native knobs. cwd pre-fills ONLY when the template baked one
  // in (project-pinned recipe); otherwise the operator's current cwd is left
  // untouched (portable recipe). Model is applied as-is — if it's been renamed
  // in the live catalog the picker below will reject the now-unknown value and
  // the operator re-picks (apply-time validation, mirrors cluster presets).
  // seedPrompt/plan are stashed for the NEXT create (composer + plan pre-fill,
  // never auto-sent).
  const applyTemplate = (t: WorkflowTemplate) => {
    const c = t.config;
    const provider: ProviderName = c.primaryProvider ?? 'claude';
    providerChosenRef.current = true;
    setPrimaryProvider(provider);
    setModel(c.primaryModel);
    effortExplicitRef.current = false;
    setEffort(capDefaultEffort(c.primaryEffort, provider, c.primaryModel, claudeNativeCatalog, codexCatalog));
    setProviderAccountRef(provider === 'codex' || provider === 'claude' ? c.providerAccountRef : undefined);
    setSkipPermissions(c.skipPermissions);
    setFastMode(c.fastMode ?? false);
    setEfficiencyToolFilter(c.efficiencyToolFilter ?? 'off');
    setOutputStyle(resolveOutputStyle(c.outputStyle));
    if (c.workingDirectory) setWorkDir(c.workingDirectory);
    setTemplateHasPlan(Boolean(t.plan));
    pendingTemplateRef.current = researchStartPrefill
      ? { seedPrompt: [researchStartPrefill.seedPrompt, t.seedPrompt].filter(Boolean).join('\n\n'), researchStart: { clusterId: researchStartPrefill.clusterId, token: researchStartPrefill.token }, ...(t.plan ? { plan: t.plan } : {}) }
      : (t.seedPrompt || t.plan)
        ? { ...(t.seedPrompt ? { seedPrompt: t.seedPrompt } : {}), ...(t.plan ? { plan: t.plan } : {}) }
        : null;
  };

  const deleteTemplateWithConfirm = async (t: WorkflowTemplate) => {
    if (!window.confirm(`Delete template "${t.name}"?`)) return;
    try {
      await templates.delete(t.id);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    }
  };

  // Save the current SINGLE-mode form as a template. Captures the config subset
  // (provider/model/effort/permissions + native knobs + current cwd). The
  // creator has no composer/plan field, so seedPrompt/plan are not captured
  // here — the apply path supports them for templates authored elsewhere.
  const saveCurrentAsTemplate = async () => {
    const tn = tmplSaveName.trim();
    if (!tn) {
      setTmplSaveError('Name required.');
      return;
    }
    setTmplSavingBusy(true);
    setTmplSaveError('');
    const config: WorkflowTemplateConfig = {
      ...(primaryProvider !== 'claude' ? { primaryProvider } : {}),
      primaryModel: model,
      primaryEffort: effort,
      skipPermissions,
      ...(workDir ? { workingDirectory: workDir } : {}),
      ...(chosenAccount ? { providerAccountRef: chosenAccount } : {}),
      ...(fastMode ? { fastMode: true } : {}),
      ...(efficiencyToolFilter !== 'off' ? { efficiencyToolFilter } : {}),
      ...(outputStyle !== DEFAULT_OUTPUT_STYLE ? { outputStyle } : {}),
    };
    try {
      await templates.save({ name: tn, config });
      setTmplSaveOpen(false);
      setTmplSaveName('');
    } catch (err) {
      setTmplSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setTmplSavingBusy(false);
    }
  };

  const openPlanGenesis = async () => {
    if (genesisStarting.current) return;
    if (!workDir) { window.alert('Choose a project folder first.'); return; }
    const member = members[0];
    if (!member) { window.alert('Add a member before starting Genesis.'); return; }
    if (!member.model || !memberProviderAvailable(member.provider, authStatus, isProviderEnabled)) {
      window.alert('Choose an enabled and connected provider and model for the first member before starting Genesis.'); return;
    }
    const attempt = ++genesisAttempt.current;
    genesisStarting.current = true; setOpeningGenesis(true);
    try {
      await rememberPublicChoice(workDir);
      if (attempt !== genesisAttempt.current || currentPlanFolder.current !== workDir) return;
      startPlanGenesis({ kind: 'creator', cwd: workDir, creatorDraftKey }, {
        name: 'Plan in Genesis', workingDirectory: workDir,
        primaryProvider: member.provider, primaryModel: member.model, primaryEffort: member.effort,
        skipPermissions: member.skipPermissions,
        ...(member.providerAccountRef ? { providerAccountRef: member.providerAccountRef } : {}),
      });
    } catch {
      if (attempt === genesisAttempt.current && currentPlanFolder.current === workDir) window.alert('Could not save the public-project choice. Try again.');
    } finally { genesisStarting.current = false; setOpeningGenesis(false); }
  };

  const handleCreate = async () => {
    if (mode === 'cluster') {
      if (!canLaunchCluster || !onCreateCluster || useAppStore.getState().clusterCreationPending) return;
      submitClusterCreation(requestId => {
        if (pendingTemplateRef.current?.researchStart && workDir === initialResearchDir.current) registerPendingResearchCluster(requestId, pendingTemplateRef.current);
        const derived = deriveDisplayNames(members);
        return onCreateCluster({
          requestId,
          cwd: workDir,
          ...(clusterName.trim().length > 0 ? { name: clusterName.trim() } : {}),
          ...(draftInitialPlan && clusterPlanGoal.trim() ? { initialPlanGoal: clusterPlanGoal.trim() } : {}),
          ...(planChoice === 'existing' && selectedPlan?.cwd === workDir ? { initialPlanId: selectedPlan.id } : {}),
          efficiencyLevel: clusterEfficiency,
          messageGuard,
          taskBoardMode: clusterBoard,
          progressTracking: clusterProgress,
          ...(clusterEfficiencyNote.trim().length > 0 ? { efficiencyAddendum: clusterEfficiencyNote.trim() } : {}),
          members: members.map((m, i) => ({
            provider: m.provider,
            model: String(m.model),
            ...(m.effort ? { effort: m.effort } : {}),
            ...((m.provider === 'codex' || m.provider === 'claude') && m.providerAccountRef ? { providerAccountRef: m.providerAccountRef } : {}),
            ...memberAccessOptions(m),
            displayName: derived[i]!,
            ...(m.role.trim().length > 0 ? { role: m.role.trim() } : {}),
            ...(m.tier ? { tier: m.tier } : {}),
            ...(m.focus.trim().length > 0 ? { focus: m.focus.trim() } : {}),
            skipPermissions: m.skipPermissions,
            ...(m.fastMode ? { fastMode: true } : {}),
            ...(m.efficiencyToolFilter !== 'off' ? { efficiencyToolFilter: m.efficiencyToolFilter } : {}),
            ...(m.outputStyle !== DEFAULT_OUTPUT_STYLE ? { outputStyle: m.outputStyle } : {}),
            ...(isHostedApiProvider(m.provider) && m.openrouterParams && Object.keys(m.openrouterParams).length > 0 ? { openrouterParams: m.openrouterParams } : {}),
          })),
        });
      });
      return;
    }
    if (mode === 'genesis') {
      if (!canLaunchGenesis) return;
      // Cwd-less create: the server assigns a scratch ideation dir and echoes
      // it back. genesisSeed rides the config (its durable home until scaffold).
      onCreate({
        name: name.trim(),
        ...(primaryProvider !== 'claude' && { primaryProvider }),
        primaryModel: model,
        primaryEffort: effort,
        ...openrouterConfig,
        skipPermissions,
        workingDirectory: '',
        genesisSeed: { title: name.trim(), spark: spark.trim(), concept: '', theCase: '', buildDirection: '' },
        ...(fastMode && { fastMode: true }),
        ...(chosenAccount ? { providerAccountRef: chosenAccount } : {}),
        ...(efficiencyToolFilter !== 'off' && { efficiencyToolFilter }),
        ...(outputStyle !== DEFAULT_OUTPUT_STYLE && { outputStyle }),
      });
      return;
    }
    if (mode === 'chat') {
      if (!canLaunchChat) return;
      let templateSpawnToken: string | undefined;
      if (researchContinuePrefill) { templateSpawnToken = mintTemplateSpawnToken(); registerPendingTemplateApply(templateSpawnToken, { researchContinue: researchContinuePrefill }); }
      onCreate({
        kind: 'chat',
        ...(templateSpawnToken ? { templateSpawnToken } : {}),
        name: name.trim() || 'New chat',
        ...(primaryProvider !== 'claude' && { primaryProvider }),
        primaryModel: model,
        primaryEffort: effort,
        ...openrouterConfig,
        skipPermissions: primaryProvider === 'antigravity-cli' ? skipPermissions : false,
        workingDirectory: '',
        ...(incognito ? { incognito: true } : {}),
        ...(chosenAccount ? { providerAccountRef: chosenAccount } : {}),
        ...(outputStyle !== DEFAULT_OUTPUT_STYLE && { outputStyle }),
      });
      return;
    }
    if (!canLaunch) return;
    if (pendingTemplateRef.current?.plan) {
      try { await rememberPublicChoice(workDir); }
      catch { window.alert('Could not save the public-project choice. Try again.'); return; }
    }

    const additionalDirectories = additionalDirsRaw
      .split(/[,\n]/)
      .map((d) => d.trim())
      .filter(Boolean);
    const advanced = {
      ...(additionalDirectories.length > 0 && { additionalDirectories }),
      ...(fallbackModel && { fallbackModel }),
    };
    const hasAdvanced = Object.keys(advanced).length > 0;

    const selectedSession = conversationMode === 'resume'
      ? sessions.find((s) => s.sessionId === selectedSessionId)
      : undefined;
    // §D4 — if an applied template stashed a seedPrompt/plan, mint a one-shot
    // spawn token and register the deferred apply; the workflow_created handler
    // drains it onto the real workflow id (composer + plan pre-fill, never
    // auto-sent). Cleared after one create so it never leaks onto a later tab.
    const pendingTmpl = pendingTemplateRef.current?.researchStart && workDir !== initialResearchDir.current ? null : pendingTemplateRef.current;
    let templateSpawnToken: string | undefined;
    if (pendingTmpl) {
      templateSpawnToken = mintTemplateSpawnToken();
      registerPendingTemplateApply(templateSpawnToken, pendingTmpl);
      pendingTemplateRef.current = null;
      setTemplateHasPlan(false);
    }
    onCreate({
      name: name.trim() || projectNameForDirectory(workDir, projectChoices) || 'Untitled',
      ...(primaryProvider !== 'claude' && { primaryProvider }),
      primaryModel: model,
      primaryEffort: effort,
      ...openrouterConfig,
      skipPermissions,
      workingDirectory: workDir,
      ...(templateSpawnToken ? { templateSpawnToken } : {}),
      resumeSessionId: selectedSession && !selectedSession.arcoInternal ? selectedSession.sessionId : undefined,
      resumeWorkflowId: selectedSession?.arcoInternal ? selectedSession.arcoWorkflowId : undefined,
      ...(fastMode && { fastMode: true }),
      ...(selectedSession && !selectedSession.arcoInternal && primaryProvider === 'claude'
        ? { claudeTransport: 'cli' as const }
        : chosenAccount ? { providerAccountRef: chosenAccount } : {}),
      // Efficiency/style knobs — only stamp on the new workflow when
      // non-default (so a default output style / `off` pick stays absent
      // from meta.json and the server's defaults apply). Stored regardless of
      // provider so transport/provider changes still see supported values.
      ...(efficiencyToolFilter !== 'off' && { efficiencyToolFilter }),
      ...(outputStyle !== DEFAULT_OUTPUT_STYLE && { outputStyle }),
      // docs/PROVIDERS.md - only claude can host the WorkflowTool; stamp the
      // sticky flag so the tab starts in ultracode (turnEngine forces CLI).
      ...(ultracode && primaryProvider === 'claude' && { ultracode: true }),
      ...(hasAdvanced && { advanced }),
    });
  };

  const selectStyle = (selected: boolean) => ({
    padding: '7px 14px',
    border: `1px solid ${selected ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
    borderRadius: '4px',
    background: selected ? 'var(--color-accent-primary-a10)' : 'transparent',
    color: selected ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
    cursor: 'pointer' as const,
    fontFamily: 'var(--font-display)',
    fontSize: '11px',
    letterSpacing: '1px',
    transition: 'all 0.2s ease',
  });

  const labelStyle = {
    fontSize: '11px',
    letterSpacing: '2px',
    color: 'var(--color-accent-primary-dim)',
    display: 'block' as const,
    marginBottom: '6px',
  };

  const inputStyle = {
    width: '100%',
    padding: '8px 12px',
    background: 'var(--color-bg-sunken)',
    border: '1px solid var(--color-border-hairline)',
    borderRadius: '4px',
    color: 'var(--color-accent-primary)',
    fontFamily: 'var(--font-body)',
    fontSize: '13px',
    outline: 'none',
  };

  const hintStyle: React.CSSProperties = {
    fontSize: '9px',
    color: 'var(--color-fg-muted)',
    fontFamily: 'var(--font-display)',
    letterSpacing: '0.5px',
    marginTop: '4px',
  };

  // I5 — banded layout. The form is three bordered "band" cards (WHERE &
  // SESSION · AGENT · RUN OPTIONS), each with a header label and an internally
  // symmetric 2-col grid (1fr 1fr at ≥1200px, single column below). All three
  // share identical chrome so the stack reads as matched frames; greedy widgets
  // (dir tree, model grid) sit inside a band half so neither column towers over
  // an empty void the way the old single tall left column did. The mode toggle,
  // MEMBERS section, save-defaults + submit stay full-width regardless.
  const collapseHeaderStyle: React.CSSProperties = {
    width: '100%', background: 'transparent', border: 'none', padding: 0, cursor: 'pointer',
    display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px',
    color: 'var(--color-accent-primary)', fontSize: '13px', letterSpacing: '3px', textAlign: 'left',
  };
  const bandStyle: React.CSSProperties = {
    border: '1px solid var(--color-border-hairline)',
    borderRadius: '6px',
    padding: '16px 18px',
  };
  // Band titles outrank the field labels (which stay 11px dim) — bigger,
  // brighter, with a divider that splits each card's header from its content
  // so sections read as distinct blocks, not one continuous text stream.
  const bandHeaderStyle: React.CSSProperties = {
    display: 'block',
    fontSize: '15px',
    letterSpacing: '4px',
    color: 'var(--color-accent-primary)',
    fontWeight: 400,
    marginBottom: '18px',
    paddingBottom: '12px',
    borderBottom: '1px solid var(--color-border-hairline)',
  };
  const bandGrid: React.CSSProperties = isWide
    ? { display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '20px', rowGap: '16px', alignItems: 'start' }
    : { display: 'flex', flexDirection: 'column', gap: '16px' };
  const bandHalf: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 };
  // A band child that spans both columns (e.g. EFFORT under the model picker).
  const spanBoth: React.CSSProperties = isWide ? { gridColumn: '1 / -1' } : {};
  // Inner grid for the RUN OPTIONS knobs — each cell equal width (symmetry).
  const optionsGrid: React.CSSProperties = isWide
    ? { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', alignItems: 'start' }
    : { display: 'flex', flexDirection: 'column', gap: '16px' };

  // I4 — centered heading reflects the selected cwd's folder name (high-signal
  // token; the full path is in the field below). No cwd yet ⇒ show the subtitle
  // text alone, never a stale "ARCO" (the wordmark already lives top-left).
  const subtitleText = mode === 'research' ? 'NEW RESEARCH PROJECT' : mode === 'cluster' ? 'NEW CLUSTER' : mode === 'genesis' ? 'NEW PROJECT · GENESIS' : mode === 'chat' ? 'NEW CONVERSATION' : 'NEW WORKFLOW';
  const cwdBasename = projectNameForDirectory(workDir, projectChoices);
  const headingText = cwdBasename.length > 28 ? `${cwdBasename.slice(0, 27)}…` : cwdBasename;
  // Collapsed tuning summary so the config stays visible but quiet.
  // Claude has fast/filter/style; every other provider has the style only.
  const runOptionsSummary = primaryProvider === 'claude' && mode !== 'chat'
    ? `Fast ${fastMode ? 'on' : 'off'} · ${efficiencyToolFilter} · ${outputStyle}`
    : `Output ${outputStyle}`;

  // Per-row pill style for the SINGLE / CLUSTER mode toggle. Reuses the
  // existing selectStyle palette so the pills look like the other pickers.
  const modePill = (selected: boolean): React.CSSProperties => ({
    ...selectStyle(selected),
    flex: 1,
    textAlign: 'center',
    padding: '8px 10px',
  });

  if (phone && phoneStep === 1) {
    const needsFolder = mode === 'single' || mode === 'cluster';
    const offersFolder = needsFolder || mode === 'research';
    return <div data-phone-creator="" style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px', display: 'grid', gap: 12, alignContent: 'start' }}>
        <h1 className="display-font" style={{ fontSize: 16, color: 'var(--color-accent-primary)', margin: 0 }}>NEW · WHAT AND WHERE</h1>
        <div data-help="creator.cluster-mode" style={{ display: 'grid', gap: 4 }}>
          {([['chat', 'CHAT'], ['single', 'AGENT'], ['cluster', 'CLUSTER'], ['research', 'RESEARCH'], ['genesis', 'GENESIS']] as const).map(([value, label]) => <button key={value} type="button" className="display-font" aria-pressed={mode === value}
            disabled={value === 'chat' ? !!researchStartPrefill : value === 'single' || value === 'cluster' ? !!researchContinuePrefill : !!researchStartPrefill || !!researchContinuePrefill}
            onClick={() => { if (value === 'research') setQuickResearchStart(false); setMode(value); }}
            style={{ ...selectStyle(mode === value), minHeight: 44, textAlign: 'left', borderRadius: 0 }}>{label}</button>)}
        </div>
        {offersFolder && <div data-help="creator.cwd" style={{ display: 'grid', gap: 8 }}>
          <label className="display-font">{mode === 'research' ? 'PROJECT FOLDER (OPTIONAL)' : 'PROJECT FOLDER'}</label>
          <input aria-label="Project folder" type="text" value={workDir} onChange={(e) => setWorkDir(e.target.value)} placeholder="Choose a project folder" style={{ ...inputStyle, minHeight: 44 }} />
          <ProjectPicker initialFilter="recent" workDir={workDir} onPick={setWorkDir} onProjectsLoaded={setProjectChoices} onLocationsLoaded={setProjectLocations} onLocationChange={setSelectedLocation} refreshKey={folderRefresh} onBrowseRoot={path => { setBrowserPath(path); setShowBrowser(true); }} />
          <button type="button" className="display-font" style={{ ...selectStyle(false), minHeight: 44 }} onClick={() => setShowBrowser(!showBrowser)}>{showBrowser ? 'CLOSE FOLDER BROWSER' : 'BROWSE ANOTHER FOLDER'}</button>
          {showBrowser && <DirectoryBrowser inline withFilename={false} initialPath={browserPath || workDir || settings?.defaultWorkingDirectory || ''} roots={settings?.projectRoots} title="Browse another folder" confirmLabel="Use for this session" onDone={result => { if (result) setWorkDir(result.dir); setShowBrowser(false); }} />}
        </div>}
      </div>
      <div style={{ flexShrink: 0, padding: '8px 12px calc(8px + env(safe-area-inset-bottom))', borderTop: '1px solid var(--color-border-hairline)' }}>
        <button type="button" className="display-font" disabled={mode === 'chat' ? !canLaunchChat : needsFolder && !workDir.trim()} onClick={() => { if (mode === 'chat') void handleCreate(); else setPhoneStep(2); }} style={{ ...selectStyle(true), width: '100%', minHeight: 44, borderRadius: 0 }}>{mode === 'chat' ? 'START CHAT' : 'CONTINUE'}</button>
      </div>
    </div>;
  }

  return (
    <div data-phone-creator={phone ? '' : undefined} style={{ overflowY: 'auto', padding: phone ? '12px' : '24px 40px', display: 'flex', justifyContent: 'center' }}>
      <div style={{ width: '100%', maxWidth: isWide ? '1100px' : '560px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {phone && <button type="button" className="display-font" onClick={() => setPhoneStep(1)} style={{ ...selectStyle(false), minHeight: 44, textAlign: 'left', borderRadius: 0 }}>BACK TO WHAT AND WHERE</button>}
        <div style={{ textAlign: 'center', marginBottom: '4px' }}>
          <h1 className="display-font glow-text-bright" style={{ fontSize: phone ? '16px' : '28px', letterSpacing: phone ? '1px' : '6px', fontWeight: 400, marginBottom: '4px', wordBreak: 'break-word' }} title={workDir || undefined}>
            {headingText || subtitleText}
          </h1>
          {headingText && (
            <p className="display-font" style={{ color: 'var(--color-fg-muted)', fontSize: '12px', letterSpacing: '2px' }}>
              {subtitleText}
            </p>
          )}
        </div>

        {/* top-of-form mode toggle. SINGLE = legacy single-workflow
            creation. CLUSTER = mint N fresh members at once, configured per-row
            below. Defaults to SINGLE; flipping does not reset shared fields. */}
        {!phone && <div data-help="creator.cluster-mode">
          <label className="display-font" style={labelStyle}>MODE</label>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button disabled={!!researchContinuePrefill} onClick={() => setMode('single')} style={modePill(mode === 'single')}>
              <div>SINGLE WORKFLOW</div>
              <div style={{ fontSize: '9px', marginTop: '3px', opacity: 0.7 }}>One primary agent</div>
            </button>
            <button disabled={!!researchStartPrefill} title={researchStartPrefill ? 'The copied research needs an Agent or cluster project.' : undefined} data-help="creator.chat-mode" onClick={() => {
              setMode('chat');

            }} style={modePill(mode === 'chat')}>
              <div>CHAT</div>
              <div style={{ fontSize: '9px', marginTop: '3px', opacity: 0.7 }}>Conversation, no project</div>
            </button>
            <button disabled={!!researchContinuePrefill} onClick={() => setMode('cluster')} style={modePill(mode === 'cluster')}>
              <div>CLUSTER</div>
              <div style={{ fontSize: '9px', marginTop: '3px', opacity: 0.7 }}>Several agents, one shared project folder</div>
            </button>
            <button disabled={!!researchStartPrefill || !!researchContinuePrefill} title={researchStartPrefill ? 'The copied research needs an Agent or cluster project.' : undefined} onClick={() => setMode('genesis')} style={modePill(mode === 'genesis')}>
              <div>GENESIS</div>
              <div style={{ fontSize: '9px', marginTop: '3px', opacity: 0.7 }}>Describe your idea; create files later</div>
            </button>
            <button disabled={!!researchStartPrefill || !!researchContinuePrefill} title={researchStartPrefill ? 'The copied research needs an Agent or cluster project.' : undefined} data-help="creator.research-mode" onClick={() => { setQuickResearchStart(false); setMode('research'); }} style={modePill(mode === 'research')}>
              <div>RESEARCH</div>
              <div style={{ fontSize: '9px', marginTop: '3px', opacity: 0.7 }}>One question, several independent researchers</div>
            </button>
          </div>
        </div>}

        {mode === 'research' && (
          <ResearchStartForm
            initial={phone && workDir ? { ...researchPrefill, sourceProject: workDir } : researchPrefill}
            initialQuick={quickResearchStart}
            directorDefault={{ provider: primaryProvider, model: String(model), effort: String(effort) }}
            claudeModelsForPicker={claudeModelsForPicker}
            codexModelsForPicker={codexModelsForPicker}
            ollamaModelsForPicker={ollamaModelsForPicker}
            llamacppModelsForPicker={llamacppModelsForPicker}
            cursorModelsForPicker={cursorModelsForPicker}
            claudeNativeCatalog={claudeNativeCatalog}
            codexCatalog={codexCatalog}
            selectStyle={selectStyle}
            labelStyle={labelStyle}
            inputStyle={inputStyle}
            hintStyle={hintStyle}
            submitting={clusterCreationPending || !connected}
            onCreate={(payload) => {
              if (!onCreateCluster || useAppStore.getState().clusterCreationPending) return;
              submitClusterCreation(requestId => onCreateCluster({ ...payload, requestId }));
            }}
          />
        )}
        {mode !== 'research' && <>


        {mode === 'chat' && (
          <PastChatsList onReopen={(config) => onCreate(config)} onQuickResearch={() => { setQuickResearchStart(true); setMode('research'); }} />
        )}

        {/* I5 Band 1 — WHERE & SESSION. Left half: working directory + tree.
            Right half: name + conversation. */}
        <div style={bandStyle}>
          <div className="display-font glow-text-bright" style={bandHeaderStyle}>{mode === 'genesis' ? 'THE IDEA' : mode === 'chat' ? 'CONVERSATION' : 'PROJECT & SESSION'}</div>
          <div style={bandGrid}>

        {/* Working directory — top-left cell (input only; the tree spans both
            columns below so neither cell towers over an empty void). Hidden in
            GENESIS mode: there is no folder yet (the server runs a scratch
            ideation dir until scaffold). */}
        {!phone && mode !== 'genesis' && mode !== 'chat' && (
        <div data-help="creator.cwd">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
            <label className="display-font" style={{ ...labelStyle, marginBottom: 0 }}>{mode === 'cluster' ? 'SHARED PROJECT FOLDER' : 'PROJECT FOLDER'}</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" data-help="creator.new-folder" disabled={newFolderBusy} onClick={() => { setNewFolderParent(projectLocations.some(root => root.path === selectedLocation) ? selectedLocation : projectLocations[0]?.path ?? ''); setNewFolderError(''); setNewFolderOpen(true); }} className="display-font" style={{ background: 'none', border: 'none', color: 'var(--color-accent-secondary-dim)', cursor: newFolderBusy ? 'not-allowed' : 'pointer', opacity: newFolderBusy ? 0.5 : 1, fontSize: '10px', letterSpacing: '1px' }}>+ NEW FOLDER</button>
              <button onClick={() => setShowBrowser((v) => !v)} className="display-font" style={{ background: 'none', border: 'none', color: 'var(--color-accent-secondary-dim)', cursor: 'pointer', fontSize: '10px', letterSpacing: '1px' }}>
                {showBrowser ? 'Close folder browser' : 'Browse another folder'}
              </button>
            </div>
          </div>
          <input
            type="text"
            value={workDir}
            onChange={(e) => setWorkDir(e.target.value)}
            placeholder="Pick a project below, or type a folder path"
            style={inputStyle}
          />
          {newFolderOpen && <form data-help="creator.new-folder-form" onSubmit={event => { event.preventDefault(); void createProjectFolder(); }} style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8, color: 'var(--color-fg)' }}>
            {projectLocations.length === 0 && <div>Add a project location in Settings &gt; Projects before creating a folder.</div>}
            <label data-help="creator.new-folder-location">Project location <select className="arco-field" aria-label="New folder location" value={newFolderParent} onChange={event => setNewFolderParent(event.target.value)} disabled={newFolderBusy}>
              {projectLocations.length === 0 && <option value="">No project locations</option>}
              {projectLocations.map(root => <option key={root.path} value={root.path} disabled={!root.exists}>{root.name}{root.exists ? '' : ' (not reachable)'}</option>)}
            </select></label>
            <label data-help="creator.new-folder-name">Folder name <input className="arco-field" aria-label="New folder name" value={newFolderName} onChange={event => setNewFolderName(event.target.value)} disabled={newFolderBusy} /></label>
            {newFolderError && <div role="alert">{newFolderError}</div>}
            <div style={{ display: 'flex', gap: 6 }}><button type="submit" data-help="creator.new-folder-create" disabled={newFolderBusy}>{newFolderBusy ? 'CREATING...' : 'CREATE FOLDER'}</button><button type="button" data-help="creator.new-folder-cancel" disabled={newFolderBusy} onClick={() => { setNewFolderOpen(false); setNewFolderName(''); setNewFolderError(''); }}>CANCEL</button></div>
          </form>}
        </div>
        )}

        {mode === 'chat' && (
          <label data-help="creator.incognito" style={{ ...spanBoth, display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer', padding: '10px 12px', border: `1px solid ${incognito ? 'var(--color-accent-secondary)' : 'var(--color-border-hairline)'}`, borderRadius: '5px' }}>
            <input
              type="checkbox"
              disabled={primaryProvider === 'antigravity-cli'}
              checked={incognito}
              onChange={(e) => {
                const checked = e.target.checked;
                setIncognito(checked);
                if (checked && (primaryProvider === 'cursor' || primaryProvider === 'llamacpp')) {
                  setPrimaryProvider('claude');
                  setModel(claudeModelsForPicker[0]?.value ?? 'opus');
                }
              }}
              style={{ marginTop: '2px', accentColor: 'var(--color-accent-secondary)' }}
            />
            <span>
              <span className="display-font" style={{ display: 'block', color: incognito ? 'var(--color-accent-secondary)' : 'var(--color-fg-primary)', fontSize: '11px', letterSpacing: '1px' }}>INCOGNITO CHAT</span>
              <span style={{ display: 'block', marginTop: '4px', color: 'var(--color-fg-muted)', fontSize: '10px', lineHeight: 1.45 }}>
                {primaryProvider === 'antigravity-cli' ? 'Antigravity keeps its own conversation history, so Arco cannot offer an incognito chat.' : 'Strict mode: Arco writes no transcript, metadata, operational log, notification, or worker registry entry. Closing or refreshing loses it, and it never appears in Past Chats. Provider-side API retention is governed by that provider.'}
              </span>
            </span>
          </label>
        )}

        {/* Workflow / cluster name — top-right cell, balancing the dir input. */}
        <div data-help="creator.name">
          <label className="display-font" style={labelStyle}>
            {mode === 'cluster' ? 'CLUSTER NAME' : mode === 'genesis' ? 'WORKING NAME' : mode === 'chat' ? 'CHAT NAME' : 'WORKFLOW NAME'}
          </label>
          {mode === 'cluster' ? (
            <input
              type="text"
              value={clusterName}
              onChange={(e) => setClusterName(e.target.value.slice(0, 64))}
              placeholder="Optional. Leave empty to name it after the folder."
              style={inputStyle}
            />
          ) : (
            <input type="text" value={name} onChange={(e) => { nameEdited.current = true; setName(e.target.value); }} placeholder={mode === 'genesis' ? 'e.g. PortWatch (rename anytime)' : mode === 'chat' ? 'New chat' : 'e.g. Code Review, Feature Build...'} style={inputStyle} />
          )}
        </div>

        {/* GENESIS — the Spark. Spans both columns; the only seed field collected
            at creation. The staged conversation + the GENESIS tab fill the rest. */}
        {mode === 'genesis' && (
          <div data-help="creator.genesis-spark" style={spanBoth}>
            <label className="display-font" style={labelStyle}>YOUR IDEA</label>
            <textarea
              value={spark}
              onChange={(e) => setSpark(e.target.value)}
              placeholder="In your own words: what it might do, why it matters, what is still unclear."
              rows={4}
              style={{ ...inputStyle, resize: 'vertical', minHeight: '88px', fontFamily: 'var(--font-body)' }}
            />
            <div style={{ ...hintStyle, overflowWrap: 'anywhere' }}>No project folder is needed yet. Genesis works in a scratch space; when the idea is ready, Create &amp; scaffold in the Genesis tab makes the project folder.</div>
          </div>
        )}

          {/* Flat project list, then the folder tree; both span both columns. */}
          {!phone && mode !== 'genesis' && mode !== 'chat' && (
            <ProjectPicker workDir={workDir} onPick={setWorkDir} onProjectsLoaded={setProjectChoices} onLocationsLoaded={setProjectLocations} onLocationChange={setSelectedLocation} refreshKey={folderRefresh} onBrowseRoot={path => { setBrowserPath(path); setShowBrowser(true); }} />
          )}
          {!phone && mode !== 'genesis' && mode !== 'chat' && showBrowser && <div style={spanBoth}>
            <DirectoryBrowser inline withFilename={false} initialPath={browserPath || workDir || settings?.defaultWorkingDirectory || ''} roots={settings?.projectRoots} title="Browse another folder" confirmLabel="Use for this session" onDone={result => { if (result) { setWorkDir(result.dir); setBrowserPath(result.dir); setShowBrowser(false); } }} />
            <p style={hintStyle}>Browsing and selecting a folder do not bookmark it. Use Bookmark folder to keep it listed independently of project locations.</p>
          </div>}

        {phone && mode === 'single' && workDir && <button type="button" className="display-font" aria-expanded={phoneSessionOptions} onClick={() => setPhoneSessionOptions(!phoneSessionOptions)} style={{ ...selectStyle(false), minHeight: 44, textAlign: 'left', borderRadius: 0 }}>SESSION OPTIONS {phoneSessionOptions ? '▾' : '▸'}</button>}
        {mode === 'single' && workDir && (!phone || phoneSessionOptions) && <div style={spanBoth}><TerminalSessions cwd={workDir} onOpen={session => {
          const provider = session.provider;
          if (provider !== 'claude' && provider !== 'codex') return;
          const selectedModel = provider === 'codex' ? DEFAULT_CODEX_MODEL : (claudeModelsForPicker[0]?.value ?? 'opus');
          onCreate({ name: session.name || projectNameForDirectory(workDir, projectChoices) || 'Untitled', workingDirectory: workDir,
            primaryProvider: provider, primaryModel: selectedModel, primaryEffort: clampEffortForProvider('low', provider),
            skipPermissions: false, resumeSessionId: session.sessionId, ...(provider === 'claude' ? { claudeTransport: 'cli' as const } : { providerAccountRef: TERMINAL_CODEX_ACCOUNT }) });
        }} /></div>}

        {/* Conversation mode — spans both columns. Unified resume picker:
            native providers resume by provider session id; Arco-managed
            providers (Ollama) resume by workflow id from events.jsonl. */}
        {mode === 'single' && workDir && (!phone || phoneSessionOptions) && (
          <div data-help="creator.resume" style={spanBoth}>
            <label className="display-font" style={labelStyle}>CONVERSATION</label>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
              <button onClick={() => setConversationMode('new')} style={{ ...selectStyle(conversationMode === 'new'), flex: 1, textAlign: 'center' }}>
                <div>NEW</div>
                <div style={{ fontSize: '9px', marginTop: '3px', opacity: 0.6 }}>Fresh conversation</div>
              </button>
              <button
                onClick={openResumeMode}
                style={{ ...selectStyle(conversationMode === 'resume'), flex: 1, textAlign: 'center' }}
              >
                <div>RESUME</div>
                <div style={{ fontSize: '9px', marginTop: '3px', opacity: 0.6 }}>
                  {sessionsLoading ? 'Loading…' : sessions.length > 0 ? `${sessions.length} session(s)` : 'No sessions'}
                </div>
              </button>
            </div>
            {conversationMode === 'resume' && sessionsLoading && sessions.length === 0 && (
              <div style={{ padding: '10px 12px', border: '1px solid var(--color-border-hairline)', borderRadius: '4px', color: 'var(--color-fg-muted)', fontSize: '11px', fontStyle: 'italic' }}>
                Loading sessions…
              </div>
            )}
            {conversationMode === 'resume' && sessions.length > 0 && (
              <div style={{ maxHeight: '200px', overflowY: 'auto', border: '1px solid var(--color-border-hairline)', borderRadius: '4px' }}>
                {sessions.map((s) => {
                  const active = selectedSessionId === s.sessionId;
                  const providerTag = s.arcoInternal
                    ? 'ARCO'
                    : s.providerAccountShortLabel
                      ? `${s.provider.toUpperCase()}:${s.providerAccountShortLabel}`
                      : s.provider.toUpperCase();
                  const arco = Boolean(s.arcoWorkflowId);
                  // Heading = the conversation's TOPIC, not the folder/workflow
                  // name. `s.name` is the content-derived title (ai-title → first
                  // user message for provider sessions; the recall title for
                  // Arco-internal ones), so prefer it over `arcoName` (which
                  // is just the cwd folder, e.g. "Limits" — identical across
                  // every session in that dir). Fall back to the workflow name,
                  // then the session id. No LLM — all deterministic on-disk data.
                  const title = s.name || s.arcoName || s.sessionId.slice(0, 8);
                  // Subtitle = "last activity": prefer the live "what am I doing
                  // right now" preview over the static ai-title (Claude writes
                  // ai-title at most once; many sessions never get one). Skip if
                  // it duplicates the primary title.
                  const candidate = s.lastUserPreview || s.aiTitle;
                  const subtitle = candidate && candidate !== title ? candidate : null;
                  const when = s.startedAt ? new Date(s.startedAt).toLocaleString() : '-';
                  return (
                    <button
                      key={`${s.provider}:${s.sessionId}`}
                      onClick={() => selectSession(s)}
                      style={{
                        display: 'block',
                        width: '100%',
                        padding: '6px 12px',
                        background: active ? 'var(--color-accent-primary-a08)' : 'transparent',
                        border: 'none',
                        borderBottom: '1px solid var(--color-accent-primary-a05)',
                        color: active ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
                        cursor: 'pointer',
                        fontFamily: 'var(--font-display)',
                        fontSize: '11px',
                        textAlign: 'left',
                        letterSpacing: '0.5px',
                      }}
                      title={`${s.sessionId}: ${providerTag}: ${when}`}
                    >
                      <div style={{ fontWeight: 'bold' }}>
                        [{providerTag}]{arco ? ' ★' : ''} {title}
                      </div>
                      {s.arcoName && s.arcoName !== title && <div style={{ fontSize: '10px', opacity: 0.8 }}>Workspace: {s.arcoName}</div>}
                      {subtitle && (
                        <div style={{ fontSize: '10px', opacity: 0.8, marginTop: '2px', fontStyle: 'italic' }}>
                          {subtitle}
                        </div>
                      )}
                      <div style={{ fontSize: '10px', opacity: 0.7, marginTop: '2px' }}>
                        {when}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

          </div>
        </div>

        {!supportedProvider && <p role="alert">{removedProviderReason(primaryProvider) ?? `Unsupported saved provider: ${primaryProvider}. Choose a supported provider explicitly.`}</p>}

        {mode === 'single' && templateHasPlan && <PublicProjectBox cwd={workDir} testId="template-plan-public-project" />}

        {/* CLUSTER mode: members list. Full-width below the defaults grid. */}
        {mode === 'cluster' && <fieldset data-help="creator.cluster-plan-goal" style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12, color: 'var(--color-fg)', border: '1px solid var(--color-border-hairline)' }}>
          <legend>Plan</legend>
          <label data-help="creator.plan-none"><input type="radio" name="cluster-plan-choice" checked={planChoice === 'none'} onChange={() => { genesisAttempt.current += 1; usePlanGenesisStore.getState().cancelCreator(creatorDraftKey); setPlanChoice('none'); }} /> No plan</label>
          <label data-help="creator.plan-existing"><input type="radio" name="cluster-plan-choice" checked={planChoice === 'existing'} onChange={() => { genesisAttempt.current += 1; usePlanGenesisStore.getState().cancelCreator(creatorDraftKey); setPlanChoice('existing'); }} /> Attach an existing plan</label>
          <label data-help="creator.plan-director"><input type="radio" name="cluster-plan-choice" checked={planChoice === 'director'} onChange={() => { genesisAttempt.current += 1; usePlanGenesisStore.getState().cancelCreator(creatorDraftKey); setPlanChoice('director'); }} /> Have the director draft a plan after creation</label>
          <label data-help="creator.plan-genesis"><input type="radio" name="cluster-plan-choice" checked={planChoice === 'genesis'} onChange={() => setPlanChoice('genesis')} /> Draft in Genesis first</label>
          {planChoice !== 'none' && <PublicProjectBox cwd={workDir} testId="creator-public-project" />}
          {planChoice === 'existing' && <>
            {selectedPlan?.cwd === workDir && <div role="status">Selected plan: {selectedPlan.title}</div>}
            {workDir ? <PlanChooser cwd={workDir} onAttach={plan => { if (currentPlanFolder.current === workDir) setSelectedPlan({ id: plan.id, title: plan.title, cwd: workDir }); }} onGenesis={() => { setPlanChoice('genesis'); void openPlanGenesis(); }} onAllPlans={() => { void openArchive('plans', workDir); }} /> : <span>Choose a project folder first.</span>}
          </>}
          {planChoice === 'director' && <>
            <label htmlFor="cluster-plan-goal" style={labelStyle}>Project description</label>
            <p style={{ color: 'var(--color-fg-muted)', fontSize: 11 }}>The director drafts from this text. Be specific: the goal, what done looks like, constraints, and what must not change.</p>
            <textarea id="cluster-plan-goal" data-help="creator.plan-description" value={clusterPlanGoal} onChange={(event) => setClusterPlanGoal(event.target.value)} maxLength={4000} rows={3} placeholder="Build a task tracker for a small team. Done means tasks can be created, assigned, and reviewed. Keep existing project data and work offline." style={{ ...inputStyle, resize: 'vertical' }} />
          </>}
          {planChoice === 'genesis' && <button type="button" data-help="plan.chooser-genesis" disabled={creatorGenesisPending || openingGenesis} onClick={() => void openPlanGenesis()}>{creatorGenesisPending || openingGenesis ? 'OPENING GENESIS...' : 'OPEN GENESIS'}</button>}
        </fieldset>}
        {mode === 'cluster' && (
          <ClusterTemplatePicker
            providers={availableMemberProviders(authStatus, isProviderEnabled)}
            modelsFor={clusterModelsForProvider}
            effortsFor={(p, m) => effortsForModel(p, m, claudeNativeCatalog, codexCatalog)}
            capEffort={(e, p, m) => capDefaultEffort(e, p, m, claudeNativeCatalog, codexCatalog)}
            localProblem={(providers) => localCapacityProblem(providers, settings?.localClusterCapacity)}
            onApply={applyClusterTemplate}
            onOpenConnections={() => useStartupStore.getState().openConnections()}
            selectStyle={selectStyle}
            labelStyle={labelStyle}
            hintStyle={hintStyle}
          />
        )}
        {mode === 'cluster' && (() => {
          const usage = localCapacityUsage(members.map((m) => m.provider), settings?.localClusterCapacity);
          const inUse = usage.runtimes.filter((r) => r.used > 0);
          return inUse.length > 0 && <div role="status" data-help="creator.local-capacity" style={{ fontSize: '10px', color: 'var(--color-fg-muted)', overflowWrap: 'anywhere' }}>
            Local capacity: {inUse.map((r) => `${LOCAL_RUNTIME_LABELS[r.runtime]} ${r.used} of ${r.limit}`).join(', ')}. Each different local model loads its own copy into memory; members on the same model share it. Local turns run one at a time per runtime by default. Change the limit in Connections.
          </div>;
        })()}
        {mode === 'cluster' && memberEffortNote && <div role="status" style={{ fontSize: '10px', color: 'var(--color-warning)', overflowWrap: 'anywhere' }}>{memberEffortNote}</div>}
        {mode === 'cluster' && (
          <ClusterMembersSection
            members={members}
            onAddMember={addMember}
            onRemoveMember={removeMember}
            onUpdateMember={updateMember}
            claudeModelsForPicker={claudeModelsForPicker}
            codexModelsForPicker={codexModelsForPicker}
            ollamaModelsForPicker={ollamaModelsForPicker}
            llamacppModelsForPicker={llamacppModelsForPicker}
            cursorModelsForPicker={cursorModelsForPicker}
            claudeNativeCatalog={claudeNativeCatalog}
            codexCatalog={codexCatalog}
            codexAccounts={codexAccounts}
            selectStyle={selectStyle}
            labelStyle={labelStyle}
            inputStyle={inputStyle}
            hintStyle={hintStyle}
          />
        )}

        {mode === 'cluster' && clusterSubmitProblems.length > 0 && (
          <div className="display-font" style={{ ...hintStyle, color: 'var(--color-warning)' }}>
            {clusterSubmitProblems.join(' ')}
          </div>
        )}

        {/* Cluster mode: the agent and tuning below only seed members added later. */}
        <div data-help="creator.member-defaults" style={mode === 'cluster' ? { border: '1px solid var(--color-border-hairline)', borderRadius: '6px', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '16px' } : { display: 'contents' }}>
        {mode === 'cluster' && (
          <div>
            <button type="button" aria-expanded={memberDefaultsOpen} aria-controls="creator-member-defaults" onClick={() => setMemberDefaultsOpen((v) => !v)} className="display-font" style={collapseHeaderStyle}>
              <span>DEFAULTS FOR NEW MEMBERS</span><span style={{ fontSize: '9px', color: 'var(--color-fg-muted)' }}>{memberDefaultsOpen ? '▼' : '▶'}</span>
            </button>
            <p style={{ ...hintStyle, fontSize: '10px', lineHeight: 1.5, overflowWrap: 'anywhere' }}>Used only when you add a member. Existing members do not change; open a member above to edit its agent, model, effort, permissions and tuning.</p>
          </div>
        )}
        {(mode !== 'cluster' || memberDefaultsOpen) && (<div id="creator-member-defaults" style={{ display: 'contents' }}>
        <div style={bandStyle}>
          <div className="display-font glow-text-bright" style={bandHeaderStyle}>{mode === 'cluster' ? 'NEW MEMBER AGENT' : mode === 'chat' ? 'CHAT MODEL' : 'AGENT'}</div>
          <div style={bandGrid}>
            <div style={bandHalf}>


        {authStatus && (
          <div data-help="creator.provider">
            <label className="display-font" style={labelStyle}>PRIMARY AGENT</label>
            <select
              value={primaryProvider}
              onChange={(e) => { providerChosenRef.current = true; selectPrimaryProvider(e.target.value as ProviderName); }}
              style={{ ...inputStyle, cursor: 'pointer' }}
            >
              {!supportedProvider && <option value={primaryProvider} disabled>Unavailable: {primaryProvider}</option>}
              {/* Enabled and connected providers, plus the current one when it
                  is not, so a saved choice stays visible instead of being
                  replaced. */}
              {primaryProviderOptions(primaryProvider, authStatus, isProviderEnabled)
                .filter((p) => PRIMARY_PROVIDERS.includes(p) && (p !== 'antigravity-cli' || mode === 'single' || (mode === 'chat' && !incognito)))
                .filter((p) => p === primaryProvider || !(mode === 'chat' && incognito && (p === 'cursor' || p === 'llamacpp' || p === 'strata' || p === 'deepseek')))
                .map((p) => {
                const authed = primaryProviderAvailable(p, authStatus, isProviderEnabled);
                const label = p === 'claude' ? 'CLAUDE' : p === 'codex' ? 'CODEX' : p === 'cursor' ? 'CURSOR' : p === 'antigravity-cli' ? 'ANTIGRAVITY CLI' : p === 'ollama' ? 'OLLAMA' : p === 'deepseek' ? 'XOLOTL' : p === 'strata' ? 'STRATA' : p === 'lmstudio' ? 'LM STUDIO' : p === 'openrouter' ? 'OPENROUTER' : p === 'allmodels' ? 'ALLMODELS' : 'LLAMA';
                const sub = p === 'claude' ? 'default' : p === 'codex' ? 'GPT' : p === 'cursor' ? '~153 models' : p === 'antigravity-cli' ? 'interactive Gemini' : p === 'ollama' ? 'local' : p === 'deepseek' ? 'DeepSeek · Exact / Light' : p === 'strata' ? 'Qwen · web · vision' : p === 'lmstudio' ? 'local · OpenAI-compat' : p === 'openrouter' ? 'hosted · many vendors' : p === 'allmodels' ? 'hosted · OpenAI-compat' : 'local · vision';
                return (
                  <option key={p} value={p}>
                    {label}: {sub}{authed ? '' : ' (not connected)'}
                  </option>
                );
              })}
            </select>

            {claudeNative && (mode !== 'single' || conversationMode !== 'resume') && (
              <div style={{ marginTop: 12 }}>
                <ClaudeNativeAccountPicker value={providerAccountRef} labelStyle={labelStyle} style={inputStyle}
                  onChange={ref => { setProviderAccountRef(ref); if (ref !== (providerAccountRef ?? DEFAULT_CLAUDE_NATIVE_ACCOUNT)) setModel('sonnet'); }} />
              </div>
            )}
            {visibleProviderAccounts.length > 0 && (
              <div style={{ marginTop: '12px' }}>
                <label className="display-font" style={labelStyle}>ACCOUNT PROFILE</label>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {visibleProviderAccounts.map((account) => {
                    const active = providerAccountRef === account.id;
                    const status = authStatus?.codex?.accountStatuses?.find((s) => s.id === account.id);
                    const short = (account.shortLabel || account.label || account.id).slice(0, 4).toUpperCase();
                    return (
                      <button
                        key={account.id}
                        onClick={() => setProviderAccountRef(account.id)}
                        style={{ ...selectStyle(active), flex: '1 1 120px', textAlign: 'center', padding: '7px 10px' }}
                        title={`${account.label}: ${status?.loggedIn ? 'authenticated' : !status || status.probeFailed ? 'status unknown' : 'not authenticated'}`}
                      >
                        <div>{account.label.toUpperCase()}</div>
                        <div style={{ fontSize: '9px', marginTop: '3px', opacity: 0.75 }}>
                          {short} · {status?.loggedIn ? 'LIVE' : !status || status.probeFailed ? 'UNKNOWN' : 'AUTH'}
                        </div>
                      </button>
                    );
                  })}
                  {providerAccountRef && (
                    <button
                      onClick={() => {
                        void fetch(`/api/auth-login?provider=codex&account=${encodeURIComponent(providerAccountRef)}`, { method: 'POST' })
                          .then((r) => r.json() as Promise<AuthLoginResult>)
                          .then((d) => setCodexLoginCommand(d.command ?? null))
                          .catch(() => { /* row stays AUTH; Settings has the full flow */ });
                      }}
                      style={{ ...selectStyle(false), flex: '0 0 auto', padding: '7px 10px' }}
                      title="Open Codex login for the selected profile"
                    >
                      LOG IN
                    </button>
                  )}
                </div>
                {codexLoginCommand && (
                  <div style={{ marginTop: '8px' }}>
                    <LoginCommand command={codexLoginCommand} />
                  </div>
                )}
              </div>
            )}
          </div>
        )}

            </div>
            <div style={bandHalf}>



        {(
            <div data-help="creator.model">
              <label className="display-font" style={labelStyle}>MODEL</label>
              {primaryProvider === 'cursor' && cursorCatalog?.models?.length ? (
                // Cursor: family × effort × flags. Effort lives in the id, so
                // the EFFORT row below is a note. Emits an exact catalog id.
                <CursorModelSelect
                  value={String(model)}
                  onChange={(id) => setModel(id as ModelName)}
                  selectStyle={{ ...inputStyle, cursor: 'pointer', width: 'auto', flex: '1 1 auto', minWidth: 0 }}
                />
              ) : isHostedApiProvider(primaryProvider) ? (
                <OpenRouterModelInput provider={primaryProvider} value={String(model)} onChange={(id) => setModel(id as ModelName)} />
              ) : (primaryProvider === 'ollama' || primaryProvider === 'llamacpp' || primaryProvider === 'lmstudio' || (primaryProvider === 'strata' || primaryProvider === 'deepseek')) ? (() => {
                // All three local providers share the same picker shape: a list
                // of installed model identifiers + capability badges. Ollama's
                // tags come from /api/tags (live); llama.cpp's aliases come from
                // ~/.arco/llamacpp.json (operator-declared); LM Studio's ids
                // come from GET /v1/models (the loaded/available models).
                const which = primaryProvider;
                const tags = authStatus?.[which]?.installedModels ?? [];
                if (tags.length === 0) {
                  const guidance = which === 'ollama'
                    ? 'No Ollama models installed. Run `ollama pull <model>` and refresh.'
                    : which === 'deepseek' ? 'DeepSeek profiles are unavailable. Check the prepared Xolotl registry in Settings.' : which === 'strata' ? 'Strata is unavailable. Start its service at 127.0.0.1:8081 and refresh.' : which === 'lmstudio'
                      ? 'No LM Studio models found. Load a model in the LM Studio app (and start its local server) then refresh.'
                      : 'No llama.cpp models registered. Edit ~/.arco/llamacpp.json (see docs/PROVIDERS.md § llama.cpp) and refresh.';
                  return (
                    <div className="display-font" style={{ padding: '6px 8px', border: '1px dashed var(--color-border-hairline)', borderRadius: '3px', color: 'var(--color-fg-muted)', fontSize: '10px', letterSpacing: '0.5px' }}>
                      {guidance}
                    </div>
                  );
                }
                const caps = authStatus?.[which]?.installedModelCapabilities ?? {};
                return (
                  <select value={String(model)} onChange={(e) => setModel(e.target.value as ModelName)} style={{ ...inputStyle, cursor: 'pointer' }}>
                    {tags.map((tag) => {
                      const c = caps[tag];
                      const badges: string[] = [];
                      if (c?.tools) badges.push('tools');
                      if (c?.vision) badges.push('vision');
                      if (c?.thinking) badges.push('think');
                      const ctxLabel = c?.numCtx ? `${(c.numCtx / 1024).toFixed(0)}k` : '';
                      const meta = [badges.join(' · '), ctxLabel].filter(Boolean).join(' · ');
                      return (
                        <option key={tag} value={tag}>{authStatus?.[which]?.installedModelLabels?.[tag] ?? tag}{meta ? `: ${meta}` : ''}</option>
                      );
                    })}
                  </select>
                );
              })() : (
                <select value={String(model)} onChange={(e) => setModel(e.target.value as ModelName)} style={{ ...inputStyle, cursor: 'pointer' }}>
                  {(activeModelOptions ?? claudeModelsForPicker).map((m) => (
                    <option key={String(m.value)} value={String(m.value)}>{m.label}{m.subline ? `: ${m.subline}` : ''}</option>
                  ))}
                </select>
              )}
            </div>
        )}

            </div>
            <div style={bandHalf}>

        {(
            <div data-help="creator.effort">
              <label className="display-font" style={labelStyle}>EFFORT</label>
              {(() => {
                // Filter the effort options to what the selected provider AND
                // model actually honor. Per-model gating catches gpt-5.5's
                // xhigh and Claude opus-4-6's max. Empty array → render a
                // "no effort" notice instead of a useless picker. See
                // effortsForModel in utils/format for the rationale.
                const honored = effortsForModel(primaryProvider, model, claudeNativeCatalog, codexCatalog);
                if (honored.length === 0) {
                  const reason = (primaryProvider === 'strata' || primaryProvider === 'deepseek') ? 'None disables thinking; low, medium and high set reasoning effort.' : (primaryProvider === 'ollama' || primaryProvider === 'llamacpp' || primaryProvider === 'lmstudio') ? 'Local models have no effort flag.'
                    : primaryProvider === 'cursor' ? 'Cursor bakes effort into the model id: set it in the MODEL picker above.'
                    : 'Provider does not honor effort.';
                  return (
                    <div className="display-font" style={{ padding: '6px 8px', border: '1px dashed var(--color-border-hairline)', borderRadius: '3px', color: 'var(--color-fg-muted)', fontSize: '10px', letterSpacing: '0.5px' }}>
                      {reason}
                    </div>
                  );
                }
                return (
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {honored.map((e) => (
                      <button
                        key={e}
                        onClick={() => { setEffort(e); effortExplicitRef.current = isAboveDefaultCap(e); setEffortNote(null); }}
                        style={{ ...selectStyle(effort === e), flex: 1, textAlign: 'center', padding: '6px 8px' }}
                      >
                        {EFFORT_LABELS[e] ?? e.toUpperCase()}
                      </button>
                    ))}
                  </div>
                );
              })()}
              {isHostedApiProvider(primaryProvider) && <div style={{ marginTop: '4px', fontSize: '10px', color: 'var(--color-fg-muted)' }}>{primaryProvider === 'allmodels' ? 'Sent as reasoning_effort.' : 'Sent to models that support reasoning.'} None leaves the model's default.</div>}
              {effortNote && <div role="status" style={{ marginTop: '4px', fontSize: '10px', color: 'var(--color-warning)', overflowWrap: 'anywhere' }}>{effortNote}</div>}
            </div>
        )}

            </div>
            <div style={bandHalf}>

        {/* Permissions — agent-execution config, paired with EFFORT so the AGENT
            band reads as a symmetric 2×2 (provider | model / effort | perms). */}
        {(mode !== 'chat' || primaryProvider === 'antigravity-cli') && <div data-help="creator.permissions">
          <label className="display-font" style={labelStyle}>PERMISSIONS</label>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button onClick={() => setSkipPermissions(true)} style={{ ...selectStyle(skipPermissions), flex: 1, textAlign: 'center', padding: '6px 8px' }}>
              AUTO
            </button>
            <button onClick={() => setSkipPermissions(false)} style={{ ...selectStyle(!skipPermissions), flex: 1, textAlign: 'center', padding: '6px 8px' }}>
              SAFE
            </button>
          </div>
          <div style={{ marginTop: '4px', fontSize: '10px', lineHeight: 1.45, overflowWrap: 'anywhere', color: skipPermissions ? 'var(--color-warning)' : 'var(--color-fg-muted)' }}>
            {skipPermissions ? PERMISSION_AUTO_NOTE : PERMISSION_SAFE_NOTE}
          </div>
        </div>}

            </div>
          </div>
        </div>

        {(mode === 'single' || mode === 'chat') && isHostedApiProvider(primaryProvider) && (
        <div style={bandStyle} data-help="creator.openrouter-params">
          <label className="display-font" style={labelStyle}>{HOSTED_API[primaryProvider].label.toUpperCase()} REQUEST OPTIONS</label>
          <OpenRouterParamsFields provider={primaryProvider} live value={openrouterParams} onChange={setOpenrouterParams} />
        </div>
        )}

        {/* docs/PROVIDERS.md - start the tab in sticky ultracode. Its own box
            (Claude-only - the WorkflowTool lives only in the `claude` binary).
            Enabling pins effort to XHIGH (mirrors `/effort ultracode`); the
            server forces the CLI transport at turn time. */}
        {mode === 'single' && primaryProvider === 'claude' && (
        <div style={bandStyle} data-help="creator.ultracode">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="display-font glow-text-bright" style={{ color: 'var(--color-accent-primary)', fontSize: '15px', letterSpacing: '4px' }}>
              ⚡ ULTRACODE
            </span>
            <button
              onClick={() => {
                const next = !ultracode;
                setUltracode(next);
                setEffortNote(null);
                if (next) effortExplicitRef.current = true;
                if (next) setEffort(clampEffortForModel('xhigh' as EffortLevel, primaryProvider, model, claudeNativeCatalog, codexCatalog));
              }}
              style={{ ...selectStyle(ultracode), padding: '6px 18px', textAlign: 'center' }}
            >
              {ultracode ? 'ON' : 'OFF'}
            </button>
          </div>
          <div style={{ marginTop: '10px', fontSize: '10px', color: 'var(--color-fg-muted)', fontFamily: 'var(--font-body)', lineHeight: 1.5 }}>
            Deep multi-agent mode: Claude authors a Workflow that fans out a subagent fleet (find → verify → synthesize), like <code>ultracode</code> in the Claude CLI. Forces the CLI transport + Workflow tool + xhigh effort.
          </div>
          {ultracode && (
            <div style={{ marginTop: '6px', fontSize: '10px', color: 'var(--color-warning)', fontFamily: 'var(--font-body)', lineHeight: 1.5 }}>
              Runs a fleet of agents unattended with full system access and spends heavily. Effort is pinned to XHIGH while on.
            </div>
          )}
        </div>
        )}

        {/* I5 Band 3 — AGENT TUNING. Claude shows its Native-only fast/filter
            controls plus output style; every other provider shows the
            output style only. */}
        {(
        <div style={bandStyle}>
          <button
            onClick={() => setShowRunOptions((v) => !v)}
            className="display-font"
            style={{ width: '100%', background: 'transparent', border: 'none', borderBottom: showRunOptions ? '1px solid var(--color-border-hairline)' : 'none', padding: 0, paddingBottom: showRunOptions ? '12px' : 0, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--color-accent-primary)', fontSize: '15px', letterSpacing: '4px' }}
          >
            <span className="glow-text-bright">{primaryProvider === 'claude' && mode !== 'chat' ? 'CLAUDE TUNING' : 'OUTPUT TUNING'}</span>
            <span style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
              {!showRunOptions && <span style={{ fontSize: '9px', color: 'var(--color-fg-muted)', letterSpacing: '0.5px' }}>{runOptionsSummary}</span>}
              <span style={{ fontSize: '9px', color: 'var(--color-fg-muted)' }}>{showRunOptions ? '▼' : '▶'}</span>
            </span>
          </button>

          {showRunOptions && (
            <div style={{ marginTop: '16px' }}>
              <div style={optionsGrid}>

        {/* FAST MODE — Claude-only; spans the top of the tuning grid. Chat does
            not send it, so it is hidden there. */}
        {primaryProvider === 'claude' && mode !== 'chat' && (
        <div data-help="creator.fast-mode" style={spanBoth}>
            <label className="display-font" style={labelStyle} title="Passes --fast to the Claude primary for faster streaming output.">
              FAST MODE
            </label>
            <button
              onClick={() => setFastMode(!fastMode)}
              style={{ ...selectStyle(fastMode), width: '100%', textAlign: 'center', padding: '6px 8px' }}
            >
              {fastMode ? 'ON' : 'OFF'}
            </button>
            <div style={hintStyle}>Enables --fast on the Claude primary.</div>
        </div>
        )}

        {/* TOOL-RESULT FILTER — Claude Native-only efficiency knob; not sent for chat. */}
        {primaryProvider === 'claude' && mode !== 'chat' && (
            <div data-help="creator.tool-filter">
              <label className="display-font" style={labelStyle} title="Trims noisy tool output (cargo/jest/pytest passing lines, find/grep/ls head-cap) before it enters context. Native-only.">
                TOOL-RESULT FILTER
              </label>
              <div style={{ display: 'flex', gap: '6px' }}>
                {(['off', 'conservative', 'aggressive'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setEfficiencyToolFilter(m)}
                    style={{ ...selectStyle(m === efficiencyToolFilter), flex: 1, textAlign: 'center', padding: '6px 8px' }}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <div style={hintStyle}>
                Trims noisy Bash output before it enters context. Native-only: no effect on CLI/Codex.
              </div>
            </div>
        )}

            {primaryProvider !== 'antigravity-cli' && <div data-help="creator.output-style">
              <label className="display-font" style={labelStyle} title="Adds a fixed instruction on how to write replies.">
                OUTPUT STYLE
              </label>
              <div style={{ display: 'flex', gap: '6px' }}>
                {OUTPUT_STYLES.map((m) => (
                  <button
                    key={m}
                    onClick={() => setOutputStyle(m)}
                    style={{ ...selectStyle(m === outputStyle), flex: 1, textAlign: 'center', padding: '6px 8px' }}
                  >
                    {m.toUpperCase()}
                  </button>
                ))}
              </div>
              <div style={hintStyle}>
                {OUTPUT_STYLE_HINT}
              </div>
            </div>}
            </div>
          </div>
          )}
        </div>
        )}
        </div>)}
        </div>

        {/* ADVANCED OPTIONS — standalone full-width collapsible (all providers;
            additional dirs + fallback model are generic, not Claude tuning). */}
        {mode === 'single' && (primaryProvider === 'claude' || primaryProvider === 'codex') && <div data-help="creator.advanced" style={{ border: '1px solid var(--color-border-hairline)', borderRadius: '4px' }}>
          <button
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="display-font"
            style={{
              width: '100%',
              padding: '8px 12px',
              background: 'transparent',
              border: 'none',
              color: 'var(--color-accent-primary-dim)',
              cursor: 'pointer',
              fontSize: '11px',
              letterSpacing: '2px',
              textAlign: 'left',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <span>ADVANCED OPTIONS</span>
            <span style={{ fontSize: '9px', color: 'var(--color-fg-muted)' }}>
              {showAdvanced ? '▼' : '▶'}
            </span>
          </button>

          {showAdvanced && (
            <div style={{ padding: '4px 12px 12px', borderTop: '1px solid var(--color-border-hairline)', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div data-help="creator.additional-dirs">
                <label className="display-font" style={labelStyle}>
                  ADDITIONAL DIRECTORIES
                </label>
                <textarea
                  value={additionalDirsRaw}
                  onChange={(e) => setAdditionalDirsRaw(e.target.value)}
                  placeholder="One path per line or comma-separated. Grants workers tool access to these directories in addition to the cwd."
                  rows={2}
                  style={{ ...inputStyle, resize: 'vertical', fontFamily: 'var(--font-body)' }}
                />
                <div style={{ ...hintStyle, overflowWrap: 'anywhere' }}>Used by the Claude CLI (<code>--add-dir</code>) and Codex transports.</div>
              </div>

              {primaryProvider === 'claude' && <div data-help="creator.fallback-model">
                <label className="display-font" style={labelStyle}>FALLBACK MODEL</label>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <button onClick={() => setFallbackModel('')} style={{ ...selectStyle(fallbackModel === ''), flex: 1, textAlign: 'center', padding: '6px 8px' }}>NONE</button>
                  {MODELS.map((m) => (
                    <button
                      key={m.value}
                      onClick={() => setFallbackModel(fallbackModel === m.value ? '' : m.value)}
                      style={{ ...selectStyle(fallbackModel === m.value), flex: 1, textAlign: 'center', padding: '6px 8px', fontSize: '10px' }}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <div style={{ ...hintStyle, overflowWrap: 'anywhere' }}>Used when the primary model is overloaded. Applies only when Claude runs through the CLI transport (<code>--fallback-model</code>); Claude Native ignores it.</div>
              </div>}
            </div>
          )}
        </div>}

        {/* Cluster-wide coordination policy: optional, collapsed by default. */}
        {mode === 'cluster' && (
          <div data-help="creator.cluster-policy" style={{ border: '1px solid var(--color-border-hairline)', borderRadius: '6px', padding: '12px 14px' }}>
            <button type="button" aria-expanded={clusterPolicyOpen} aria-controls="creator-cluster-policy" onClick={() => setClusterPolicyOpen((v) => !v)} className="display-font" style={collapseHeaderStyle}>
              <span>COORDINATION SETTINGS</span>
              <span style={{ fontSize: '9px', color: 'var(--color-fg-muted)', letterSpacing: '0.5px', textAlign: 'right', overflowWrap: 'anywhere' }}>{clusterPolicyOpen ? '▼' : `${CLUSTER_EFFICIENCY_LABELS[clusterEfficiency].label} · ${messageGuard.mode === 'none' ? 'No message limit' : `${messageGuard.mode === 'hard' ? 'Hard limit' : 'Warn after'} ${messageGuard.threshold}`} · ${BOARD_LABELS[clusterBoard]} · ${PROGRESS_LABELS[clusterProgress]} ▶`}</span>
            </button>
            {clusterPolicyOpen && <div id="creator-cluster-policy" style={{ marginTop: '12px' }}>
        {/* cluster-wide efficiency level. One knob that dials how
            thorough vs. lean the whole cluster behaves (chunk size, cross-
            review restraint, peer chattiness). Changeable later from the
            cluster header chip. */}
        {mode === 'cluster' && (
          <div data-help="cluster.efficiency" style={{ ...spanBoth, color: 'var(--color-fg)' }}>
            <label className="display-font" style={labelStyle}>EFFICIENCY</label>
            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
              {CLUSTER_EFFICIENCY_LEVELS.map((lvl) => {
                const active = lvl === clusterEfficiency;
                return (
                  <button
                    key={lvl}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setClusterEfficiency(lvl)}
                    className="display-font"
                    title={CLUSTER_EFFICIENCY_LABELS[lvl].blurb}
                    style={{
                      padding: '5px 10px',
                      background: active ? 'var(--color-accent-primary-a06)' : 'transparent',
                      border: '1px solid ' + (active ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'),
                      color: active ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
                      cursor: 'pointer',
                      fontSize: '10px',
                      letterSpacing: '1px',
                    }}
                  >
                    {CLUSTER_EFFICIENCY_LABELS[lvl].label.toUpperCase()}
                  </button>
                );
              })}
            </div>
            <div style={{ fontSize: '10px', color: 'var(--color-fg-muted)', marginTop: '4px' }}>
              {CLUSTER_EFFICIENCY_LABELS[clusterEfficiency].blurb}
            </div>
            <MessageGuardControl value={messageGuard} onChange={setMessageGuard} />
            <label className="arco-field-label" style={{ marginTop: 6, marginRight: 12 }}>Task board <select className="arco-field" aria-label="Cluster task board" value={clusterBoard} onChange={e => setClusterBoard(e.target.value as ClusterTaskBoardMode)}>
              <option value="cluster">Cluster-local</option><option value="project">Project</option><option value="none">None</option>
            </select></label>
            <label className="arco-field-label" style={{ marginTop: 6 }}>Keep current <select className="arco-field" aria-label="Keep current" value={clusterProgress} onChange={e => setClusterProgress(e.target.value as ClusterProgressMode)}>
              <option value="both">Both</option><option value="plan">Plan</option><option value="board">Board</option>
            </select></label>
            <input
              type="text"
              aria-label="Cluster NOTE"
              value={clusterEfficiencyNote}
              maxLength={CLUSTER_EFFICIENCY_ADDENDUM_MAX}
              onChange={(e) => setClusterEfficiencyNote(e.target.value)}
              placeholder="Optional note added to this cluster's coordination instructions"
              style={{ ...inputStyle, marginTop: '6px' }}
            />
          </div>
        )}
            </div>}
          </div>
        )}

        {/* Optional shortcuts after the required steps: saved templates (single),
            saved cluster presets and cluster restore (cluster). */}
        {mode === 'single' && (
          <TemplatePickerRow
            templates={templates.templates}
            isLoading={templates.isLoading}
            error={templates.error}
            onApply={applyTemplate}
            onDelete={deleteTemplateWithConfirm}
            saveDisabled={!model || String(model).trim().length === 0}
            saveOpen={tmplSaveOpen}
            saveName={tmplSaveName}
            saveError={tmplSaveError}
            saveBusy={tmplSavingBusy}
            onSaveOpen={() => { setTmplSaveOpen(true); setTmplSaveError(''); setTmplSaveName(''); }}
            onSaveCancel={() => { setTmplSaveOpen(false); setTmplSaveError(''); setTmplSaveName(''); }}
            onSaveNameChange={(v) => { setTmplSaveName(v.slice(0, 64)); if (tmplSaveError) setTmplSaveError(''); }}
            onSaveSubmit={saveCurrentAsTemplate}
          />
        )}

        {mode === 'cluster' && (
          <ClusterPresetsRow
            presets={clusterPresets.presets.filter((preset) => !isResearchPanel(preset))}
            isLoading={clusterPresets.isLoading}
            error={clusterPresets.error}
            onApply={applyPreset}
            onDelete={deletePresetWithConfirm}
            saveDisabled={members.length < 2 || members.some((m) => !m.model || String(m.model).trim().length === 0)}
            saveOpen={presetSaveOpen}
            saveName={presetSaveName}
            saveError={presetSaveError}
            saveBusy={presetSavingBusy}
            onSaveOpen={() => { setPresetSaveOpen(true); setPresetSaveError(''); setPresetSaveName(''); }}
            onSaveCancel={() => { setPresetSaveOpen(false); setPresetSaveError(''); setPresetSaveName(''); }}
            onSaveNameChange={(v) => { setPresetSaveName(v.slice(0, 64)); if (presetSaveError) setPresetSaveError(''); }}
            onSaveSubmit={saveCurrentAsPreset}
          />
        )}

        {/* SAVED CLUSTERS — restore a whole-cluster snapshot (config + members
            + full history) as a fresh cluster. Unlike presets (which fill the
            member form), restore mints the cluster server-side and it arrives
            via cluster_created. Passes the picked cwd as the restore target so
            the restored cluster lands where the operator is working (blank →
            the snapshot's original cwd). */}
        {mode === 'cluster' && (
          <>
            {onReopenCluster && <ExistingClustersList onReopen={onReopenCluster} />}
            <SavedClustersList targetCwd={workDir} />
          </>
        )}

        {/* Save-as-defaults — persists the current picker state to
            ~/.arco/settings.json so the next workflow pre-selects it.
            Available in both modes (the defaults seed both single + cluster
            new-member rows). */}
        <div data-help="creator.save-defaults" style={{ display: 'flex', flexDirection: 'column' }}>
        <button
          onClick={saveAsDefaults}
          disabled={savingDefaults}
          className="display-font"
          style={{
            padding: '8px 16px',
            background: 'transparent',
            border: '1px solid var(--color-accent-secondary-dim)',
            borderRadius: '4px',
            color: 'var(--color-accent-secondary)',
            cursor: savingDefaults ? 'default' : 'pointer',
            fontSize: '11px',
            letterSpacing: '2px',
            opacity: savingDefaults ? 0.6 : 1,
          }}
          title="Persist the current picker state (primary provider/model/effort, permissions, toggles) as the default for future workflows."
        >
          {savingDefaults
            ? 'SAVING…'
            : defaultsSavedAt && Date.now() - defaultsSavedAt < 3000
              ? 'SAVED ✓'
              : 'SAVE AS DEFAULTS'}
        </button>
        </div>

        {/* Launch — data-help on the wrapper, not the button: disabled
            <button> swallows clicks at the browser level so help-mode's
            capture handler never sees them. Wrapper is flex-column so the
            inner button still stretches to full width (the parent is also
            flex-column; without flex on the wrapper the inline-default
            button would shrink to content width). */}
        <div data-help="creator.launch" style={{ display: 'flex', flexDirection: 'column' }}>
        {providerProblem && (
          <p role="status" data-testid="creator-provider-problem" style={{ margin: '0 0 8px', fontSize: '12px', lineHeight: 1.5, color: 'var(--color-accent-secondary-dim)', overflowWrap: 'anywhere' }}>
            {providerProblem}{' '}
            {authStatus && (
              <button type="button" onClick={() => useStartupStore.getState().openConnections()} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--color-accent-secondary)', cursor: 'pointer', font: 'inherit', textDecoration: 'underline' }}>Open Connections</button>
            )}
          </p>
        )}
        {researchContinuePrefill && incognito && <p role="status">Turn off Incognito to attach the research to this Chat.</p>}
        {researchStartPrefill && workDir !== initialResearchDir.current && <p role="status">Choose the folder containing the copied research to keep its draft: {initialResearchDir.current}</p>}
        {mode === 'cluster' && unavailableMembers.length > 0 && (
          <p role="status" data-testid="cluster-provider-problem" style={{ margin: '0 0 8px', fontSize: '12px', lineHeight: 1.5, color: 'var(--color-accent-secondary-dim)', overflowWrap: 'anywhere' }}>
            {unavailableMembers.join(' ')}{' '}
            {authStatus && <button type="button" onClick={() => useStartupStore.getState().openConnections()} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--color-accent-secondary)', cursor: 'pointer', font: 'inherit', textDecoration: 'underline' }}>Open Connections</button>}
          </p>
        )}
        {mode === 'cluster' ? (
          <button
            onClick={handleCreate}
            disabled={!canLaunchCluster || clusterCreationPending}
            aria-busy={clusterCreationPending}
            className={canLaunchCluster ? 'glow-border' : ''}
            style={{
              padding: '12px 24px',
              background: canLaunchCluster ? 'var(--color-accent-primary-a08)' : 'transparent',
              border: `1px solid ${canLaunchCluster ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
              borderRadius: '4px',
              color: !connected ? 'var(--color-danger)' : 'var(--color-accent-primary)',
              cursor: canLaunchCluster ? 'pointer' : 'not-allowed',
              fontFamily: 'var(--font-display)',
              fontSize: '14px',
              letterSpacing: '3px',
            }}
          >
            {!connected ? 'DISCONNECTED' : clusterCreationPending ? 'Starting...' : 'CREATE CLUSTER'}
          </button>
        ) : mode === 'genesis' ? (
          <button
            onClick={handleCreate}
            disabled={!canLaunchGenesis}
            className={canLaunchGenesis ? 'glow-border' : ''}
            style={{
              padding: '12px 24px',
              background: canLaunchGenesis ? 'var(--color-accent-primary-a08)' : 'transparent',
              border: `1px solid ${canLaunchGenesis ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
              borderRadius: '4px',
              color: !connected ? 'var(--color-danger)' : canLaunchGenesis ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
              cursor: canLaunchGenesis ? 'pointer' : 'not-allowed',
              fontFamily: 'var(--font-display)',
              fontSize: '14px',
              letterSpacing: '3px',
            }}
          >
            {!connected
              ? 'DISCONNECTED'
              : !name.trim()
                ? 'NAME YOUR PROJECT'
                : !spark.trim()
                  ? 'ADD A SPARK'
                  : 'START GENESIS'}
          </button>
        ) : mode === 'chat' ? (
          <button
            onClick={handleCreate}
            disabled={!canLaunchChat}
            className={canLaunchChat ? 'glow-border' : ''}
            style={{
              padding: '12px 24px',
              background: canLaunchChat ? 'var(--color-accent-primary-a08)' : 'transparent',
              border: `1px solid ${canLaunchChat ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
              borderRadius: '4px',
              color: canLaunchChat ? 'var(--color-accent-primary)' : 'var(--color-fg-muted)',
              cursor: canLaunchChat ? 'pointer' : 'not-allowed',
              fontFamily: 'var(--font-display)',
              fontSize: '14px',
              letterSpacing: '3px',
            }}
          >
            {!connected ? 'DISCONNECTED' : 'START CHAT'}
          </button>
        ) : (
          <button
            onClick={handleCreate}
            disabled={!canLaunch}
            className={canLaunch ? 'glow-border' : ''}
            style={{
              padding: '12px 24px',
              background: canLaunch ? 'var(--color-accent-primary-a08)' : 'transparent',
              border: `1px solid ${canLaunch ? 'var(--color-accent-primary)' : 'var(--color-border-hairline)'}`,
              borderRadius: '4px',
              color: !connected ? 'var(--color-danger)' : !workDir ? 'var(--color-fg-muted)' : 'var(--color-accent-primary)',
              cursor: canLaunch ? 'pointer' : 'not-allowed',
              fontFamily: 'var(--font-display)',
              fontSize: '14px',
              letterSpacing: '3px',
            }}
          >
            {!connected
              ? 'DISCONNECTED'
              : !workDir
                ? 'SELECT WORKING DIRECTORY'
                : 'LAUNCH WORKFLOW'}
          </button>
        )}
        </div>
        </>}
      </div>
    </div>
  );
}
