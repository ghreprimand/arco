import { useEffect, useState } from 'react';
import { DEFAULT_CLAUDE_NATIVE_ACCOUNT, type ClaudeCatalogSnapshot } from '@arco/shared';
import { useAppStore } from '../stores/appStore';
import { nativeAccountStatus } from '../utils/claudeAuth';

export function useClaudeNativeCatalogFor(accountRef?: string): ClaudeCatalogSnapshot | null {
  const isDefault = !accountRef || accountRef === DEFAULT_CLAUDE_NATIVE_ACCOUNT;
  const catalog = useAppStore(s => s.claudeNativeCatalog);
  const status = useAppStore(s => nativeAccountStatus(s.authStatus?.claude, accountRef));
  const revision = status?.binding.revision;
  const [result, setResult] = useState<{ ref: string; revision?: string; catalog: ClaudeCatalogSnapshot }>();
  useEffect(() => {
    if (isDefault || !accountRef) return;
    const controller = new AbortController();
    fetch(`/api/claude-native/catalog?account=${encodeURIComponent(accountRef)}`, { signal: controller.signal })
      .then(async response => {
        if (response.ok) {
          const next = await response.json() as ClaudeCatalogSnapshot;
          if (!controller.signal.aborted) setResult({ ref: accountRef, revision, catalog: next });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [accountRef, isDefault, revision]);
  return isDefault ? catalog : result && result.ref === accountRef && result.revision === revision ? result.catalog : null;
}
