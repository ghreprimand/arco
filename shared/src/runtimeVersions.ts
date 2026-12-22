// The installed engine a feed entry has to match. `platform` uses the feed's
// names (linux-x86_64, windows-x86_64, macos-arm64); `backend` and `variant`
// narrow further only when the feed has entries for them.
export interface StrataEngineTarget { platform?: string; backend?: string; variant?: string }

// Node's platform and architecture in the feed's naming. An unfamiliar pair
// keeps its own name, so it matches nothing rather than another system.
export function strataPlatform(platform: string, arch: string): string {
  const os = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : platform;
  const cpu = arch === 'x64' ? 'x86_64' : arch;
  return `${os}-${cpu}`;
}

// Since 0.2 the release tag identifies the app, while engine packages keep
// their own version. Display-only metadata; this never installs a feed asset.
// With a target platform, only that platform's packages count: engine
// versions differ between systems, and another system's newer package is not
// an update for this one.
export function strataEngineReleaseVersion(feed: unknown, release: unknown, target: StrataEngineTarget = {}): string | undefined {
  type Pkg = { version?: unknown; platform?: unknown; backend?: unknown; variant?: unknown };
  const f = feed as { schema_version?: number; feed?: string; engine?: { packages?: Pkg[] } } | null;
  const numeric = (s: unknown): s is string => typeof s === 'string' && /^\d+\.\d+\.\d+(?:\.\d+)?$/.test(s);
  if (f?.schema_version === 1 && f.feed === 'strata-updates' && Array.isArray(f.engine?.packages)) {
    let packages = f.engine.packages.filter((p): p is Pkg => !!p && typeof p === 'object');
    if (target.platform) {
      packages = packages.filter((p) => p.platform === target.platform);
      if (!packages.length) return undefined;
      for (const key of ['backend', 'variant'] as const) {
        const wanted = target[key];
        if (wanted === undefined) continue;
        const narrowed = packages.filter((p) => p[key] === wanted);
        if (narrowed.length) packages = narrowed;
      }
    }
    const versions = packages.map((p) => p.version).filter(numeric);
    versions.sort((a, b) => {
      const aa = a.split('.').map(Number), bb = b.split('.').map(Number);
      for (let i = 0; i < Math.max(aa.length, bb.length); i++) { const delta = (bb[i] ?? 0) - (aa[i] ?? 0); if (delta) return delta; }
      return 0;
    });
    if (versions.length) return versions[0];
    if (target.platform) return undefined;
  }
  const r = release as { tag_name?: unknown; body?: unknown } | null;
  const stated = typeof r?.body === 'string' ? r.body.match(/\bEngine package version\s+v?(\d+\.\d+\.\d+(?:\.\d+)?)/i)?.[1] : undefined;
  if (stated) return stated;
  // Legacy 0.1 releases used the engine version as the overall tag. A new
  // app tag without engine metadata must stay unknown, never be compared.
  const tag = typeof r?.tag_name === 'string' ? r.tag_name.replace(/^v/, '') : '';
  return /^0\.1\.\d+(?:\.\d+)?$/.test(tag) ? tag : undefined;
}

// llama.cpp changed its semantic-version format without resetting build order.
// Release tags are bNNNNN; old binaries expose NNNNN (commit), newer ones
// include an explicit build field. Never substitute semver for a missing build.
export function llamacppBuild(version: string): number | undefined {
  const value = /\bbuild[ \t]*[:=]?[ \t]*(\d+)\b/i.exec(version)?.[1]
    ?? /^(?:b|v)?(\d+)(?:\s*\(|\s*$)/i.exec(version.trim())?.[1];
  const build = value === undefined ? undefined : Number(value);
  return build !== undefined && Number.isSafeInteger(build) ? build : undefined;
}

export function compareLlamacppBuild(a: string, b: string): number | undefined {
  const aa = llamacppBuild(a), bb = llamacppBuild(b);
  return aa === undefined || bb === undefined ? undefined : aa < bb ? -1 : aa > bb ? 1 : 0;
}

// Cursor uses a date plus a build hash, not semver. A different hash on the
// same date has no reliable ordering; leave that comparison unknown.
export function compareCursorVersions(a: string, b: string): number | undefined {
  const date = (value: string): string | undefined => {
    const stamp = /^(\d{4}\.\d{2}\.\d{2})-[a-f0-9]{6,40}$/i.exec(value)?.[1];
    if (!stamp) return undefined;
    const iso = stamp.replaceAll('.', '-');
    const parsed = new Date(`${iso}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(iso) ? stamp : undefined;
  };
  const aa = date(a), bb = date(b);
  return !aa || !bb ? undefined : aa < bb ? -1 : aa > bb ? 1 : a === b ? 0 : undefined;
}
