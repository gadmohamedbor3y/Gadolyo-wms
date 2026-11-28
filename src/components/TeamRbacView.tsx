import { useState } from 'react';
import { Check, Copy, KeyRound, ShieldAlert, UserPlus } from 'lucide-react';
import { getCopy } from '../i18n';
import { createTenantInvite, revokeTenantInvite, updateMemberRoleOrStatus } from '../services/wmsService';
import type { InviteRole, Language, Tenant, TenantInvite, TenantMember } from '../types/wms';
import { Avatar } from './Avatar';
import { StatusIndicator } from './StatusIndicator';

interface TeamRbacViewProps {
  lang: Language;
  tenant: Tenant;
  currentUid: string;
  currentName: string;
  canManage: boolean;
  canOwn: boolean;
  members: TenantMember[];
  invites: TenantInvite[];
}

export function TeamRbacView({
  lang,
  tenant,
  currentUid,
  currentName,
  canManage,
  canOwn,
  members,
  invites,
}: TeamRbacViewProps) {
  const t = getCopy(lang);
  const [inviteRole, setInviteRole] = useState<InviteRole>('operator');
  const [creating, setCreating] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  async function handleGenerateInvite() {
    setCreating(true);
    setErrorMsg('');
    try {
      await createTenantInvite({
        tenantId: tenant.tenantId,
        tenantName: tenant.name,
        tenantSlug: tenant.slug,
        tenantOwnerUid: tenant.ownerUid,
        role: inviteRole,
        createdByUid: currentUid,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate invite code.');
    } finally {
      setCreating(false);
    }
  }

  function copyInviteLink(code: string) {
    const url = `${window.location.origin}/?invite=${code}`;
    void navigator.clipboard.writeText(url);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  }

  async function handleRoleChange(member: TenantMember, nextRole: 'manager' | 'operator' | 'viewer') {
    setErrorMsg('');
    try {
      await updateMemberRoleOrStatus({
        tenantId: tenant.tenantId,
        memberUid: member.uid,
        memberName: member.displayName,
        role: nextRole,
        status: member.status,
        actorUid: currentUid,
        actorName: currentName,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update member role.');
    }
  }

  async function handleToggleSuspend(member: TenantMember) {
    if (member.role === 'owner') return;
    setErrorMsg('');
    try {
      await updateMemberRoleOrStatus({
        tenantId: tenant.tenantId,
        memberUid: member.uid,
        memberName: member.displayName,
        role: member.role,
        status: member.status === 'active' ? 'suspended' : 'active',
        actorUid: currentUid,
        actorName: currentName,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update member status.');
    }
  }

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Invite Generator */}
      {canManage && (
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                  {lang === 'ar' ? 'دعوة أعضاء جدد للمؤسسة' : 'Invite Team Members (Single-Use Cloud Tokens)'}
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'ar'
                  ? 'أنشئ رمز دعوة أو انسخ رابط الدعوة المباشر لإضافته لصلاحيات هذا المستأجر فقط.'
                  : 'Generate a cryptographic single-use invite token and share the join URL with warehouse staff.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as InviteRole)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium"
              >
                <option value="manager">Manager (CRUD Ops)</option>
                <option value="operator">Operator (Pick/Pack/Receive)</option>
                <option value="viewer">Viewer (Read-Only)</option>
              </select>
              <button
                type="button"
                disabled={creating}
                onClick={() => void handleGenerateInvite()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {t.generateInvite}
              </button>
            </div>
          </div>

          {invites.length > 0 && (
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2">
              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                {lang === 'ar' ? 'رموز الدعوة الصادرة' : 'Issued Invite Tokens'}
              </div>
              <div className="grid sm:grid-cols-2 gap-2.5">
                {invites.map((inv) => (
                  <div
                    key={inv.inviteCode}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-xs text-slate-900 dark:text-white">
                          {inv.inviteCode}
                        </span>
                        <StatusIndicator label={inv.role} />
                        <StatusIndicator
                          label={inv.status}
                          tone={inv.status === 'active' ? 'emerald' : inv.status === 'used' ? 'slate' : 'rose'}
                        />
                      </div>
                    </div>
                    {inv.status === 'active' && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => copyInviteLink(inv.inviteCode)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium hover:bg-slate-100"
                        >
                          {copiedCode === inv.inviteCode ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-500" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              Link
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void revokeTenantInvite(inv.inviteCode)}
                          className="px-2 py-1 rounded border border-rose-200 dark:border-rose-900 text-[11px] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          Revoke
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Members RBAC Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
            {lang === 'ar' ? 'أعضاء المؤسسة والصلاحيات (RBAC)' : 'Tenant Team Directory & RBAC'}
          </h3>
          <span className="font-mono text-xs tabular-nums text-slate-500">{members.length} members</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 text-start">Member</th>
                <th className="py-3 px-4 text-start">Role</th>
                <th className="py-3 px-4 text-start">Status</th>
                <th className="py-3 px-4 text-end">Governance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {members.map((m) => (
                <tr key={m.uid} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-3">
                      <Avatar name={m.displayName} size="sm" />
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {m.displayName}
                          {m.uid === currentUid && (
                            <span className="ms-2 text-[10px] font-mono text-blue-600 dark:text-blue-400">(You)</span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{m.email}</div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5 px-4">
                    {canOwn && m.role !== 'owner' && m.uid !== currentUid ? (
                      <select
                        value={m.role}
                        onChange={(e) =>
                          void handleRoleChange(m, e.target.value as 'manager' | 'operator' | 'viewer')
                        }
                        className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium"
                      >
                        <option value="manager">manager</option>
                        <option value="operator">operator</option>
                        <option value="viewer">viewer</option>
                      </select>
                    ) : (
                      <StatusIndicator label={m.role} />
                    )}
                  </td>
                  <td className="py-3.5 px-4">
                    <StatusIndicator label={m.status} />
                  </td>
                  <td className="py-3.5 px-4 text-end">
                    {canOwn && m.role !== 'owner' && m.uid !== currentUid ? (
                      <button
                        type="button"
                        onClick={() => void handleToggleSuspend(m)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <ShieldAlert className="w-3 h-3" />
                        {m.status === 'active' ? 'Suspend' : 'Activate'}
                      </button>
                    ) : (
                      <span className="text-[11px] font-mono text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
