import { useAppStore } from '../../stores/appStore';
import type { PendingAttachment } from '../../stores/appStore.types';

export function PendingAttachments({ jobId, pending }: { jobId: string; pending: PendingAttachment[] }) {
  const finish = useAppStore((s) => s.finishAttachmentUpload);
  return pending.map((item) => (
    <span key={item.id} className="display-font" style={{
      display: 'flex', alignItems: 'center', gap: '6px', maxWidth: '100%', minWidth: 0,
      padding: '3px 8px', borderRadius: '3px', fontSize: '10px',
      border: '1px solid var(--color-accent-secondary)', color: 'var(--color-accent-secondary-dim)',
    }}>
      {item.previewUrl && (
        <img src={item.previewUrl} alt="" style={{ width: '24px', height: '24px', objectFit: 'cover', borderRadius: '2px', flexShrink: 0 }} />
      )}
      <span title={item.filename} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.filename}</span>
      <span role="status">Uploading…</span>
      <button
        type="button"
        title="Remove attachment"
        aria-label={`Remove ${item.filename}`}
        onClick={() => finish(jobId, item)}
        style={{ border: 0, padding: '2px 4px', background: 'transparent', color: 'inherit', cursor: 'pointer' }}
      >
        ×
      </button>
    </span>
  ));
}
