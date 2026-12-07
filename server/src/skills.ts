import { managedPath, projectDocumentPath } from './managedPath.js';
import { withSkillMutation } from './skillMutation.js';
import { ensureProjectStateIgnore } from './projectStateIgnore.js';
// Arco-managed operator skills. Distinct from `toolbox.ts`, which scans the
// Claude CLI's plugin/user skill caches for the toolbox-menu chips. These
// skills live under `<cwd>/.arco/skills/` (project) and `~/.arco/skills/`
// (global) and are injected into every primary turn's system prompt as an
// XML manifest — name + description only — so the agent learns *what*
// skills exist. The full SKILL.md body is read on demand via the Read tool
// (Pi's progressive-disclosure model).
//
// Frontmatter shape:
//   ---
//   name: <operator-facing name>
//   description: <one-line>
//   ---
//   <body>
//
// Each skill lives in its own directory: <root>/<slug>/SKILL.md. The slug
// is the directory name and is the stable identifier across edits — name
// can change without renaming the directory.

import { mkdir, chmod, lstat, readdir, readFile, rename, rm, stat, writeFile } from 'fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'os';
import path from 'path';

import { canonicalSkillKey, readSkillUsage } from './skillUsage.js';
import { arcoHome } from './arcoHome.js';
import { APP_VERSION } from './appVersion.js';
import { ARCHITECTURE_REVIEW_SKILL } from './architectureSkill.js';
import { CREATIVE_WRITING_CRITIQUE_SKILL } from './creativeWritingCritiqueSkill.js';
import { PROPORTIONATE_TESTING_SKILL } from './proportionateTestingSkill.js';

import { THIRD_PARTY_SKILL_FILES } from './thirdPartySkills.js';

const ARCO_BUILTIN_SKILLS = [ARCHITECTURE_REVIEW_SKILL, PROPORTIONATE_TESTING_SKILL, CREATIVE_WRITING_CRITIQUE_SKILL];

export type SkillScope = 'project' | 'global';
export interface SkillRef { scope: SkillScope; slug: string }
// Skills shipped with Arco are read-only. Operator-only entries are picked
// from the SKILLS menu; model-invoked entries also appear in the manifest.
export type PickedSkillScope = SkillScope | 'builtin';
export interface BuiltinSkillSummary { slug: string; name: string; description: string; scope: 'builtin'; operatorOnly: boolean; off?: boolean; replaced?: boolean; path?: string }
const OPERATOR_BUILTINS = new Set(['grill-me', 'grill-with-docs', 'wait-what', 'retro', 'code-review']);
export function listBuiltinSkills(): BuiltinSkillSummary[] {
  return [...ARCO_BUILTIN_SKILLS.map(s => ({ slug: s.slug, name: s.name, description: s.description, scope: 'builtin' as const, operatorOnly: s.operatorOnly })), ...THIRD_PARTY_SKILL_FILES.map(({ slug, files }) => {
    const parsed = parseSkillFile(files['SKILL.md']);
    return { slug, name: parsed.name || slug, description: parsed.description || '', scope: 'builtin' as const, operatorOnly: OPERATOR_BUILTINS.has(slug) };
  })];
}
export function readBuiltinSkill(slug: string): { slug: string; name: string; description: string; body: string } | null {
  const s = ARCO_BUILTIN_SKILLS.find(s => s.slug === slug || (s.slug === 'architecture-review' && slug === 'improve-codebase-architecture'));
  if (s) return { slug: s.slug, name: s.name, description: s.description, body: s.body };
  const files = THIRD_PARTY_SKILL_FILES.find((item) => item.slug === slug)?.files;
  if (!files) return null;
  const parsed = parseSkillFile(files['SKILL.md']);
  return { slug, name: parsed.name || slug, description: parsed.description || '', body: parsed.body };
}

const builtinVirtualFiles = new Map<string, string>();
export function readBuiltinVirtualFile(file: string): string | undefined {
  return path.isAbsolute(file) ? builtinVirtualFiles.get(path.resolve(file)) : undefined;
}
export function builtinSkillsRoot(): string {
  return path.join(arcoHome(), 'builtin-skills', APP_VERSION);
}
// Serialize refreshes within a process, while still checking files on every
// catalog read. A removed or edited file is restored before the next turn.
let builtinRefresh: Promise<void> = Promise.resolve();
async function materializeBuiltinSkills(): Promise<string> {
  const root = builtinSkillsRoot();
  const refresh = builtinRefresh.catch(() => {}).then(async () => {
    await mkdir(arcoHome(), { recursive: true, mode: 0o700 });
    const ownFiles = ARCO_BUILTIN_SKILLS.filter(s => !s.operatorOnly).map(s => ({
      slug: s.slug, files: { 'SKILL.md': renderSkillFile(s.name, s.description, s.body) },
    }));
    for (const skill of [...ownFiles, ...THIRD_PARTY_SKILL_FILES]) {
      for (const [name, content] of Object.entries(skill.files)) {
        const file = path.join(root, skill.slug, name);
        // Refuse links below the Arco home before opening or changing files.
        let dir = arcoHome();
        for (const part of path.relative(dir, path.dirname(file)).split(path.sep)) {
          dir = path.join(dir, part);
          await mkdir(dir, { mode: 0o700 }).catch((err: NodeJS.ErrnoException) => {
            if (err.code !== 'EEXIST') throw err;
          });
          const info = await lstat(dir);
          if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Invalid built-in skill directory');
        }
        const entry = await lstat(file).catch((err: NodeJS.ErrnoException) => {
          if (err.code === 'ENOENT') return undefined;
          throw err;
        });
        if (entry?.isSymbolicLink()) throw new Error('Built-in skill file is a symbolic link');
        const current = await readFile(file, 'utf8').catch((err: NodeJS.ErrnoException) => {
          if (err.code === 'ENOENT') return undefined;
          throw err;
        });
        if (current !== content) {
          const temp = `${file}.${randomUUID()}.tmp`;
          try {
            await writeFile(temp, content, { mode: 0o400, flag: 'wx' });
            if (current !== undefined) await chmod(file, 0o600);
            await rename(temp, file);
          } finally { await rm(temp, { force: true }); }
        }
        await chmod(file, 0o400);
        builtinVirtualFiles.set(path.resolve(file), content);
      }
    }
  });
  builtinRefresh = refresh;
  await refresh;
  return root;
}

export async function setBuiltinSkillOff(slug: string, off: boolean): Promise<void> {
  if (!listBuiltinSkills().some((s) => s.slug === slug)) throw new Error('built-in skill not found');
  const dir = path.join(arcoHome(), 'builtin-skill-state', slug);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = managedPath(dir, SKILL_SIDECAR);
  if (off) {
    const temp = `${file}.${randomUUID()}.tmp`;
    try { await writeFile(temp, '{"off":true}\n', { mode: 0o600, flag: 'wx' }); await rename(temp, file); }
    finally { await rm(temp, { force: true }); }
  }
  else await rm(file, { force: true });
}

// Persistent pins are intentionally bounded. Eight full 64 KiB skills would
// be pathological prompt bloat, so the aggregate block has its own tighter
// cap while still leaving ample room for normal playbooks.
export const MAX_PINNED_SKILLS = 12;
export const MAX_PINNED_SKILLS_BYTES = 64 * 1024;

export interface SkillSummary {
  slug: string;
  name: string;
  description: string;
  scope: SkillScope;
  // Absolute path to the SKILL.md — given to the agent in the manifest so
  // it can Read the full body on demand. Also returned to the client so
  // the editor / delete flow can address skills unambiguously.
  path: string;
  // §5.2 — read-only usage telemetry from the skill-usage sidecar (attached in
  // listSkills, never injected into the model manifest). Absent ⇒ never used.
  useCount?: number;
  lastUsed?: number;
  // DD8 — `operator-only: true` frontmatter. Such a skill is OMITTED from the
  // model-facing manifest (the model is never told it exists, removing model
  // authority over it) but is still listed in the UI and pickable by the
  // operator, who inlines its full body into a turn (no Read round-trip).
  operatorOnly?: boolean;
  // P8.6 — from the skill's sidecar file (.arco-skill.json). An off skill is
  // left out of the model manifest, pins and the SKILLS menu's apply list.
  off?: boolean;
  source?: { kind: 'github'; url: string; commit?: string } | { kind: 'folder'; path: string } | { kind: 'zip'; name: string };
}

export interface SkillFull extends SkillSummary {
  body: string;
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const NAME_MAX = 80;
export const DESCRIPTION_MAX = 300;
export const BODY_MAX = 64 * 1024;

// P8.6 — per-skill sidecar: where an imported skill came from and whether it
// is turned off. Not part of the skill text; never sent to the model.
export const SKILL_SIDECAR = '.arco-skill.json';
export type StoredSkillSource =
  | { kind: 'github'; url: string; owner: string; repo: string; ref: string; path: string; commit?: string }
  | { kind: 'folder'; path: string }
  | { kind: 'zip'; name: string };
export interface SkillSidecar { off?: boolean; source?: StoredSkillSource; importedAt?: number; updatedAt?: number }
export async function readSkillSidecar(dir: string): Promise<SkillSidecar> {
  try {
    const parsed = JSON.parse(await readFile(managedPath(dir, SKILL_SIDECAR), 'utf8')) as SkillSidecar;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}
export function publicSource(source: StoredSkillSource): NonNullable<SkillSummary['source']> {
  if (source.kind === 'github') return { kind: 'github', url: source.url, ...(source.commit ? { commit: source.commit } : {}) };
  return source.kind === 'folder' ? { kind: 'folder', path: source.path } : { kind: 'zip', name: source.name };
}

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug);
}

function projectSkillsRoot(cwd: string): string {
  return projectDocumentPath(cwd, 'skills');
}

function globalSkillsRoot(): string {
  return managedPath(arcoHome(), 'skills');
}

export function rootForScope(scope: SkillScope, cwd: string): string {
  if (scope === 'global') return globalSkillsRoot();
  if (!cwd) throw new Error('project scope requires cwd');
  return projectSkillsRoot(cwd);
}

// Slug derived from a free-form name. Lowercase, ASCII-only, dashes, capped
// at 64. Empty result falls back to `skill`. Caller is expected to dedupe
// against existing slugs in the same scope.
export function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return base || 'skill';
}

export function skillSlugCandidate(base: string, n: number): string {
  if (n === 1) return base.slice(0, 64);
  const suffix = `-${n}`;
  return base.slice(0, 64 - suffix.length).replace(/-+$/, '') + suffix;
}

// Resolve the SKILL.md path for a (scope, slug) pair and verify the
// resolved path stays under the scope's root. Caller passes a known-valid
// slug; the resolve step is the second line of defence against weird
// platform path quirks.
function skillFilePath(scope: SkillScope, slug: string, cwd: string): string {
  if (!isValidSlug(slug)) throw new Error(`invalid skill slug: ${slug}`);
  const root = rootForScope(scope, cwd);
  const candidate = managedPath(root, slug, 'SKILL.md');
  const rootResolved = path.resolve(root);
  if (!candidate.startsWith(rootResolved + path.sep)) {
    throw new Error('skill path escapes scope root');
  }
  return candidate;
}

interface ParsedFrontmatter {
  name?: string;
  description?: string;
  body: string;
  operatorOnly?: boolean;
}

export function parseSkillFile(text: string): ParsedFrontmatter {
  if (!text.startsWith('---')) return { body: text };
  const end = text.indexOf('\n---', 3);
  if (end === -1) return { body: text };
  const block = text.slice(3, end);
  const out: Record<string, string> = {};
  for (const rawLine of block.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1).replace(/\\([\\"])/g, '$1');
    else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1).replace(/''/g, "'");
    out[key] = value;
  }
  // Skip the closing `---` and any blank lines between it and the body —
  // renderSkillFile inserts one for readability. Without this strip the
  // leading newline would re-accumulate across edit cycles.
  const afterClose = text.indexOf('\n', end + 1);
  const raw = afterClose === -1 ? '' : text.slice(afterClose + 1);
  const body = raw.replace(/^\n+/, '');
  // DD8 — `operator-only: true` (case-insensitive value). Any other value, or
  // the key's absence, leaves operatorOnly undefined (model-visible default).
  const ooRaw = (out['operator-only'] ?? '').trim().toLowerCase();
  const operatorOnly = ooRaw === 'true' ? true : undefined;
  return { name: out.name, description: out.description, body, operatorOnly };
}

function escapeYamlValue(value: string): string {
  // Quote the value and escape backslashes + double-quotes. Keeps the
  // manifest deterministic and avoids accidental YAML structural chars.
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function renderSkillFile(name: string, description: string, body: string, operatorOnly?: boolean): string {
  // DD8 — persist the operator-only flag so editing a skill via the UI doesn't
  // silently strip it. Only written when true (absence == model-visible default).
  const ooLine = operatorOnly ? 'operator-only: true\n' : '';
  const fm = `---\nname: ${escapeYamlValue(name)}\ndescription: ${escapeYamlValue(description)}\n${ooLine}---\n`;
  // Keep a single blank line between frontmatter and body for readability.
  const trimmed = body.startsWith('\n') ? body.slice(1) : body;
  return `${fm}\n${trimmed}`;
}

async function scanScope(scope: SkillScope, cwd: string): Promise<SkillSummary[]> {
  let root: string;
  try {
    root = rootForScope(scope, cwd);
  } catch {
    return [];
  }
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return [];
  }
  const results: SkillSummary[] = [];
  for (const slug of entries) {
    if (!isValidSlug(slug)) continue;
    let dir: string;
    try {
      dir = managedPath(root, slug);
      const st = await stat(dir);
      if (!st.isDirectory()) continue;
    } catch {
      continue;
    }
    let skillPath: string;
    let text: string;
    try {
      skillPath = managedPath(root, slug, 'SKILL.md');
      text = await readFile(skillPath, 'utf8');
    } catch {
      continue; // no SKILL.md (or unreadable) — skipped per the plan
    }
    const parsed = parseSkillFile(text);
    if (!parsed.name) continue; // missing frontmatter — skipped per the plan
    const side = await readSkillSidecar(dir);
    results.push({
      slug,
      name: parsed.name,
      description: parsed.description ?? '',
      scope,
      path: skillPath,
      ...(parsed.operatorOnly ? { operatorOnly: true } : {}),
      ...(side.off ? { off: true } : {}),
      ...(side.source ? { source: publicSource(side.source) } : {}),
    });
  }
  results.sort((a, b) => a.name.localeCompare(b.name));
  return results;
}

// Catalog used by both the manifest injection and the Settings UI list.
// Project skills come first (matching the operator's mental model — local
// before global); global skills are returned as a separate group so the UI
// can render them under a `(global)` header without re-scanning.
export async function listSkills(
  cwd: string,
  opts?: { includeProject?: boolean },
): Promise<{
  project: SkillSummary[];
  global: SkillSummary[];
  builtin: BuiltinSkillSummary[];
}> {
  // DD7 — an untrusted repo's project skills are suppressed from the turn (a
  // cloned repo could ship a SKILL.md the model would otherwise be told to read).
  // Global skills (~/.arco/skills) are the operator's own — never gated.
  const includeProject = opts?.includeProject !== false;
  const [project, global, usage] = await Promise.all([
    includeProject ? scanScope('project', cwd) : Promise.resolve([] as SkillSummary[]),
    scanScope('global', cwd),
    readSkillUsage(),
  ]);
  // §5.2 — attach usage telemetry by canonical SKILL.md path. Diagnostic-only;
  // never folded into the model manifest (buildSkillsManifest ignores it).
  const attach = (s: SkillSummary): SkillSummary => {
    const u = usage[canonicalSkillKey(s.path)];
    return u ? { ...s, useCount: u.count, lastUsed: u.lastUsed } : s;
  };
  const root = await materializeBuiltinSkills();
  const userNames = new Set([...project, ...global].flatMap((s) => [s.slug.toLowerCase(), s.name.trim().toLowerCase()]));
  const builtin = await Promise.all(listBuiltinSkills().map(async (s) => ({
    ...s,
    off: Boolean((await readSkillSidecar(path.join(arcoHome(), 'builtin-skill-state', s.slug))).off),
    replaced: userNames.has(s.slug.toLowerCase()) || userNames.has(s.name.toLowerCase()),
    ...(!s.operatorOnly ? { path: path.join(root, s.slug, 'SKILL.md') } : {}),
  })));
  return { project: project.map(attach), global: global.map(attach), builtin };
}

export async function readSkillBody(
  scope: SkillScope,
  slug: string,
  cwd: string,
): Promise<SkillFull | null> {
  const filePath = skillFilePath(scope, slug, cwd);
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  const parsed = parseSkillFile(text);
  if (!parsed.name) return null;
  return {
    slug,
    name: parsed.name,
    description: parsed.description ?? '',
    scope,
    path: filePath,
    body: parsed.body,
    ...(parsed.operatorOnly ? { operatorOnly: true } : {}),
  };
}

export interface WriteSkillInput {
  scope: SkillScope;
  // Required on update; ignored on create (server slugifies name and dedupes).
  slug?: string;
  name: string;
  description: string;
  body: string;
  // DD8 — when true, write `operator-only: true` into the frontmatter.
  operatorOnly?: boolean;
}

export async function writeSkill(
  input: WriteSkillInput,
  cwd: string,
): Promise<SkillSummary> {
  return withSkillMutation(async () => {
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('name required');
  if (name.length > NAME_MAX) throw new Error(`name too long (>${NAME_MAX})`);
  const description = (input.description ?? '').trim();
  if (description.length > DESCRIPTION_MAX) {
    throw new Error(`description too long (>${DESCRIPTION_MAX})`);
  }
  const body = input.body ?? '';
  if (body.length > BODY_MAX) throw new Error(`body too long (>${BODY_MAX})`);

  let slug = input.slug;
  if (slug !== undefined && !isValidSlug(slug)) {
    throw new Error(`invalid skill slug: ${slug}`);
  }
  if (!slug) {
    // Create — derive a fresh unique slug from the name.
    const base = slugify(name);
    let candidate = base;
    let n = 2;
    const root = rootForScope(input.scope, cwd);
    await mkdir(root, { recursive: true });
    // Reserve the directory before writing so concurrent creates cannot both
    // accept the same slug. Only a collision advances the suffix.
    while (true) {
      try {
        await mkdir(path.join(root, candidate));
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        if (n > 10000) throw new Error('No free skill name was found. Choose another name.');
        candidate = skillSlugCandidate(base, n++);
      }
    }
    slug = candidate;
  }

  const filePath = skillFilePath(input.scope, slug, cwd);
  if (input.scope === 'project') ensureProjectStateIgnore(cwd);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, renderSkillFile(name, description, body, input.operatorOnly), 'utf8');
  return {
    slug,
    name,
    description,
    scope: input.scope,
    path: filePath,
    ...(input.operatorOnly ? { operatorOnly: true } : {}),
  };
  });
}

// An editable copy of a built-in skill: an ordinary operator-only skill named
// "<name> (copy)" in the chosen scope. The built-in itself stays unchanged.
export async function copyBuiltinSkill(slug: string, scope: SkillScope, cwd: string): Promise<SkillSummary> {
  const builtin = readBuiltinSkill(slug);
  if (!builtin) throw new Error('built-in skill not found');
  const definition = listBuiltinSkills().find((s) => s.slug === slug);
  const thirdParty = THIRD_PARTY_SKILL_FILES.find((s) => s.slug === slug);
  const copy = await writeSkill({ scope, name: thirdParty ? builtin.name : `${builtin.name} (copy)`, description: builtin.description, body: builtin.body, operatorOnly: definition?.operatorOnly }, cwd);
  if (thirdParty) for (const [name, content] of Object.entries(thirdParty.files)) {
    if (name === 'SKILL.md') continue;
    const target = path.join(path.dirname(copy.path), name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, { mode: 0o644 });
  }
  return copy;
}

export async function deleteSkill(
  scope: SkillScope,
  slug: string,
  cwd: string,
): Promise<boolean> {
  return withSkillMutation(async () => {
  const filePath = skillFilePath(scope, slug, cwd);
  const dir = path.dirname(filePath);
  try {
    await rm(dir, { recursive: true, force: true });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
  });
}

// Manifest text injected into the primary's system prompt. Only name +
// description go into the prompt; the agent reads the full SKILL.md via
// its Read tool when it picks a skill. Static-shaped so prefix caches
// keep hitting across turns; content varies by skill set, which would
// invalidate any cache that already crossed the manifest boundary, but
// the manifest sits at the top of the system prompt where invalidation
// is rare in practice.
export function buildSkillsManifest(
  catalog: { project: SkillSummary[]; global: SkillSummary[]; builtin?: BuiltinSkillSummary[] },
): string {
  // DD8 — operator-only skills are withheld from the model manifest entirely.
  // The model is never told they exist; the operator inlines them on pick.
  // P8.6 — skills turned off are left out as well.
  const all = [...catalog.project, ...catalog.global, ...(catalog.builtin ?? []).filter((s): s is BuiltinSkillSummary & { path: string } => Boolean(s.path) && !s.replaced)].filter((s) => !s.operatorOnly && !s.off);
  if (all.length === 0) return '';
  const lines: string[] = [];
  lines.push('You have access to skills — short reusable playbooks for recurring tasks. Each entry below lists a skill\'s name, scope, and a one-line description. To apply a skill, use your Read tool on its `path` attribute to load the full SKILL.md, then follow it.');
  lines.push('');
  lines.push('<arco-skills>');
  for (const s of all) {
    const desc = s.description.replace(/[\r\n]+/g, ' ').trim();
    const escapedDesc = desc.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const escapedName = s.name.replace(/"/g, '&quot;');
    const escapedPath = s.path.replace(/"/g, '&quot;');
    lines.push(`  <skill name="${escapedName}" scope="${s.scope}" path="${escapedPath}">${escapedDesc}</skill>`);
  }
  lines.push('</arco-skills>');
  return lines.join('\n');
}

// DD8 — build the inline block for operator-picked skills. Unlike the manifest
// (name + description only, model reads the body on demand), a picked skill has
// its FULL body inlined directly into the turn prompt — no Read round-trip, and
// it works for operator-only skills the model was never told exist. Returns the
// block text plus its byte size so the caller can log the delta (fence: visible
// cost). Empty input ⇒ empty string (caller skips).
export function buildPickedSkillsBlock(
  skills: Array<{ name: string; scope: PickedSkillScope; body: string }>,
): { text: string; bytes: number } {
  if (skills.length === 0) return { text: '', bytes: 0 };
  const lines: string[] = [];
  lines.push('The operator attached the following skill(s) to this turn — apply them directly. The full playbook body is inlined below; you do not need to Read anything.');
  lines.push('');
  for (const s of skills) {
    const escapedName = s.name.replace(/"/g, '&quot;');
    lines.push(`<arco-skill name="${escapedName}" scope="${s.scope}">`);
    lines.push(s.body.trim());
    lines.push('</arco-skill>');
    lines.push('');
  }
  const text = lines.join('\n').trimEnd();
  return { text, bytes: Buffer.byteLength(text, 'utf8') };
}

export interface ResolvedPinnedSkills {
  skills: Array<{ slug: string; name: string; scope: SkillScope; body: string }>;
  missing: string[];
  truncated: string[];
}

// Resolve a complete replacement set for a tab pin. De-dupes stable refs,
// skips malformed / missing entries, and caps the aggregate body size before
// it can become standing per-turn prompt bloat. Project pins are an explicit
// operator action, so callers intentionally do not apply the project-trust
// discovery gate (same rule as one-shot SKILLS picks).
export async function resolvePinnedSkills(
  refs: SkillRef[],
  cwd: string,
): Promise<ResolvedPinnedSkills> {
  const skills: ResolvedPinnedSkills['skills'] = [];
  const missing: string[] = [];
  const truncated: string[] = [];
  const seen = new Set<string>();
  let bodyBytes = 0;

  for (const ref of refs.slice(0, MAX_PINNED_SKILLS)) {
    if ((ref.scope !== 'project' && ref.scope !== 'global') || !isValidSlug(ref.slug)) {
      missing.push(`${String(ref.scope)}:${String(ref.slug)}`);
      continue;
    }
    const key = `${ref.scope}:${ref.slug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let full: SkillFull | null = null;
    try {
      full = await readSkillBody(ref.scope, ref.slug, cwd);
    } catch {
      // Treat unreadable exactly like missing; pinning remains fail-safe and
      // the persisted acknowledgement tells the operator what was skipped.
    }
    if (!full) {
      missing.push(key);
      continue;
    }
    if ((await readSkillSidecar(path.dirname(full.path))).off) {
      missing.push(`${key} (off)`);
      continue;
    }
    const bytes = Buffer.byteLength(full.body, 'utf8');
    if (bodyBytes + bytes > MAX_PINNED_SKILLS_BYTES) {
      truncated.push(key);
      continue;
    }
    bodyBytes += bytes;
    skills.push({ slug: full.slug, name: full.name, scope: full.scope, body: full.body });
  }
  for (const ref of refs.slice(MAX_PINNED_SKILLS)) {
    truncated.push(`${String(ref.scope)}:${String(ref.slug)}`);
  }
  return { skills, missing, truncated };
}

// Standing variant of the one-shot block. This lives in the system-prompt
// path and is rebuilt every turn; the explicit wording prevents the agent
// from treating a pin as a single-task suggestion after compaction.
export function buildPinnedSkillsBlock(
  skills: Array<{ name: string; scope: SkillScope; body: string }>,
): { text: string; bytes: number } {
  if (skills.length === 0) return { text: '', bytes: 0 };
  const lines: string[] = [
    'The operator pinned the following standing skill(s) to this workflow. Apply them on every turn until the operator removes the pin. When a pinned playbook conflicts with the operator\'s current explicit request, follow the current request and call out the conflict.',
    '',
  ];
  for (const skill of skills) {
    const escapedName = skill.name.replace(/"/g, '&quot;');
    lines.push(`<arco-pinned-skill name="${escapedName}" scope="${skill.scope}">`);
    lines.push(skill.body.trim());
    lines.push('</arco-pinned-skill>', '');
  }
  const text = lines.join('\n').trimEnd();
  return { text, bytes: Buffer.byteLength(text, 'utf8') };
}
