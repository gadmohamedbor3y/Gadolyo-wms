import type { ReactNode } from 'react';

export type StatusTone = 'emerald' | 'amber' | 'rose' | 'blue' | 'indigo' | 'slate';

const TONE_MAP: Record<StatusTone, string> = {
  emerald:
    'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-400 dark:border-emerald-900/70',
  amber:
    'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-400 dark:border-amber-900/70',
  rose:
    'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-400 dark:border-rose-900/70',
  blue:
    'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-400 dark:border-blue-900/70',
  indigo:
    'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-900/70',
  slate:
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700',
};

const DOT_MAP: Record<StatusTone, string> = {
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
  blue: 'bg-blue-500',
  indigo: 'bg-indigo-500',
  slate: 'bg-slate-400',
};

export function resolveStatusTone(value: string): StatusTone {
  switch (value) {
    case 'Online':
    case 'Active':
    case 'active':
    case 'Shipped':
    case 'Completed':
    case 'Available':
    case 'owner':
    case 'super_admin':
    case 'Paid':
      return 'emerald';
    case 'Packed':
      return 'indigo';
    case 'Picking':
    case 'Receiving':
    case 'Express':
    case 'manager':
    case 'operations_admin':
    case 'Growth':
    case 'Enterprise':
      return 'blue';
    case 'Maintenance':
    case 'Unallocated':
    case 'Pending':
    case 'pending':
    case 'Expected':
    case 'Occupied':
    case 'operator':
    case 'support_agent':
      return 'amber';
    case 'At Capacity':
    case 'Suspended':
    case 'suspended':
    case 'SLA Critical':
    case 'Locked':
    case 'revoked':
    case 'Overdue':
      return 'rose';
    case 'Void':
    default:
      return 'slate';
  }
}

interface StatusIndicatorProps {
  label: string;
  tone?: StatusTone;
  icon?: ReactNode;
  title?: string;
}

export function StatusIndicator({ label, tone, icon, title }: StatusIndicatorProps) {
  const resolved = tone ?? resolveStatusTone(label);
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap ${TONE_MAP[resolved]}`}
    >
      {icon ? icon : <span className={`w-1.5 h-1.5 rounded-sm ${DOT_MAP[resolved]}`} />}
      {label}
    </span>
  );
}
