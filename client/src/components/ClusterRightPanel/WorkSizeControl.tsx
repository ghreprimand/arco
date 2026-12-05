import { useId, useState } from 'react';
import { isClusterDirector, MEMBER_TIERS, type ClusterStatePayload, type MemberTier } from '@arco/shared';
import { useAppStore } from '../../stores/appStore';
import './workSize.css';

const OPTIONS = [...MEMBER_TIERS, 'unset'] as const;
type Option = (typeof OPTIONS)[number];
const DESCRIPTIONS: Record<Option, string> = {
  light: 'One small deliverable.',
  standard: 'One coherent milestone.',
  heavy: 'The complete approved outcome, its checks and one handoff for review.',
  unset: 'The Director chooses the assignment boundary.',
};

export function WorkSizeOptions({ memberName, value, onChange }: {
  memberName: string;
  value?: MemberTier;
  onChange: (value: MemberTier | null) => void;
}) {
  const id = useId();
  const [hovered, setHovered] = useState<Option>();
  const [focused, setFocused] = useState<Option>();
  const [helpOpen, setHelpOpen] = useState(false);
  const hint = hovered ?? focused;

  return (
    <div className="cluster-work-size-options" role="group" aria-label={`Work size for ${memberName}`}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setHelpOpen(false);
          setHovered(undefined);
          setFocused(undefined);
        }
      }}>
      <div className="cluster-work-size-buttons">
        {OPTIONS.map((option) => {
          const active = (value ?? 'unset') === option;
          const isUnset = option === 'unset';
          return (
            <button key={option} type="button" aria-pressed={active} aria-disabled={option === 'unset' && active ? true : undefined}
              aria-describedby={`${id}-${option}`}
              className="display-font cluster-work-size-option"
              data-help={isUnset ? 'cluster.right-panel.tier-unset' : 'cluster.right-panel.tier-pill'}
              onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHovered(option); }}
              onPointerLeave={() => setHovered(undefined)}
              onFocus={() => setFocused(option)}
              onBlur={() => setFocused(undefined)}
              onClick={() => {
                if (option === 'unset' && active) return;
                onChange(option === 'unset' || active ? null : option);
              }}>
              {option.toUpperCase()}
            </button>
          );
        })}
        <button type="button" className="cluster-work-size-option" aria-label="Work size help"
          aria-expanded={helpOpen} aria-controls={`${id}-help`} data-help="cluster.right-panel.tier-pill"
          onClick={() => setHelpOpen((open) => !open)}>?</button>
      </div>
      <dl id={`${id}-help`} className="cluster-work-size-help arco-field-help" hidden={!helpOpen}>
        {OPTIONS.map((option) => (
          <div key={option}>
            <dt>{option.toUpperCase()}</dt>
            <dd id={`${id}-${option}`}>{DESCRIPTIONS[option]}</dd>
          </div>
        ))}
      </dl>
      {!helpOpen && hint && <p className="cluster-work-size-hint arco-field-help" aria-hidden="true">{DESCRIPTIONS[hint]}</p>}
    </div>
  );
}

export function WorkSizeControl({ cluster, onSetTier }: {
  cluster: ClusterStatePayload;
  onSetTier: (clusterId: string, workflowId: string, tier: MemberTier | null) => void;
}) {
  const focusedId = useAppStore((state) => state.clusterFocusedMember[cluster.clusterId]);
  const [pickedId, setPickedId] = useState('');
  const workers = cluster.members.filter((member) => !isClusterDirector(member.role));
  const target = workers.find((member) => member.workflowId === pickedId)
    ?? workers.find((member) => member.workflowId === focusedId)
    ?? (workers.length === 1 ? workers[0] : undefined);

  if (!workers.length) return null;
  return (
    <div className="cluster-work-size-row">
      <label className="display-font cluster-work-size-target" data-help="cluster.right-panel.work-size-target">
        WORK SIZE
        <select className="arco-field" aria-label="Work size worker"
          value={target?.workflowId ?? ''} onChange={(event) => setPickedId(event.target.value)}>
          <option value="" disabled>Select worker</option>
          {workers.map((member) => <option key={member.workflowId} value={member.workflowId}>{member.displayName}</option>)}
        </select>
      </label>
      {target && <WorkSizeOptions key={target.workflowId} memberName={target.displayName} value={target.tier}
        onChange={(tier) => onSetTier(cluster.clusterId, target.workflowId, tier)} />}
    </div>
  );
}
