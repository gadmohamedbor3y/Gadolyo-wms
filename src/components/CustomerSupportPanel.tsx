import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Headphones,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  FulfillmentOrder,
  InventoryItem,
  ShipmentHoldEntry,
  SupportCategory,
  SupportPriority,
  SupportResolution,
  SupportStatus,
  SupportTicket,
  TenantRole,
} from '../types/wms';
import {
  addSupportTicketNote,
  addTrackingToHoldList,
  createSupportTicket,
  triggerTicketReshipOrder,
} from '../services/wmsService';

interface CustomerSupportPanelProps {
  tenantId: string;
  userUid: string;
  userName: string;
  role: TenantRole;
  orders: FulfillmentOrder[];
  inventory: InventoryItem[];
  tickets: SupportTicket[];
  holdItems: ShipmentHoldEntry[];
  searchQuery?: string;
}

const CATEGORIES: SupportCategory[] = [
  'Lost in Transit',
  'Damaged',
  'Wrong Item',
  'Late Delivery',
  'Address Hold',
  'Refund / Reship',
];
const PRIORITIES: SupportPriority[] = ['Normal', 'High', 'Urgent'];
const STATUSES: SupportStatus[] = ['Open', 'Investigating', 'Waiting Carrier', 'Resolved', 'Closed'];
const RESOLUTIONS: SupportResolution[] = ['None', 'Put On Hold', 'Reshipped', 'Refunded', 'Carrier Claim'];

export const CustomerSupportPanel: React.FC<CustomerSupportPanelProps> = ({
  tenantId,
  userUid,
  userName,
  role,
  orders,
  inventory,
  tickets,
  holdItems,
  searchQuery = '',
}) => {
  const canOperate = role === 'owner' || role === 'manager' || role === 'operator';
  const [statusFilter, setStatusFilter] = useState<'All' | SupportStatus>('All');
  const [localSearch, setLocalSearch] = useState('');
  const [selectedTicketId, setSelectedTicketId] = useState<string>('');
  const [showNewModal, setShowNewModal] = useState(false);

  // New ticket form
  const [linkedOrderId, setLinkedOrderId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerContact, setCustomerContact] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [category, setCategory] = useState<SupportCategory>('Late Delivery');
  const [priority, setPriority] = useState<SupportPriority>('High');
  const [subject, setSubject] = useState('');
  const [initialNote, setInitialNote] = useState('');

  // Detail reply state
  const [noteInput, setNoteInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const filteredTickets = useMemo(() => {
    const q = (localSearch || searchQuery).trim().toLowerCase();
    return [...tickets]
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
      .filter((t) => (statusFilter === 'All' ? true : t.status === statusFilter))
      .filter((t) => {
        if (!q) return true;
        return (
          t.ticketNumber.toLowerCase().includes(q) ||
          t.customerName.toLowerCase().includes(q) ||
          t.orderNumber.toLowerCase().includes(q) ||
          t.trackingNumber.toLowerCase().includes(q) ||
          t.subject.toLowerCase().includes(q)
        );
      });
  }, [tickets, statusFilter, localSearch, searchQuery]);

  const activeTicket = useMemo(() => {
    return filteredTickets.find((t) => t.id === selectedTicketId) || filteredTickets[0] || null;
  }, [filteredTickets, selectedTicketId]);

  const handleOrderLinkChange = (orderId: string) => {
    setLinkedOrderId(orderId);
    const ord = orders.find((o) => o.id === orderId);
    if (ord) {
      setCustomerName(ord.customerName);
      setTrackingNumber(ord.trackingNumber || '');
      if (!subject) setSubject(`${ord.orderNumber} delivery inquiry`);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate || !customerName.trim() || !subject.trim()) return;
    setBusy(true);
    try {
      const ord = orders.find((o) => o.id === linkedOrderId);
      const id = await createSupportTicket({
        tenantId,
        orderId: ord?.id || '',
        orderNumber: ord?.orderNumber || '',
        trackingNumber: trackingNumber || ord?.trackingNumber || '',
        customerName,
        customerContact,
        category,
        priority,
        subject,
        initialNote,
        actorUid: userUid,
        actorName: userName,
      });
      setSelectedTicketId(id);
      setShowNewModal(false);
      setLinkedOrderId('');
      setCustomerName('');
      setCustomerContact('');
      setTrackingNumber('');
      setSubject('');
      setInitialNote('');
      setFeedback('Support ticket created and linked to fulfillment workspace.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddNoteOrStatus = async (
    nextStatus?: SupportStatus,
    nextResolution?: SupportResolution
  ) => {
    if (!activeTicket || !canOperate) return;
    if (!noteInput.trim() && !nextStatus && !nextResolution) return;
    setBusy(true);
    try {
      await addSupportTicketNote({
        tenantId,
        ticket: activeTicket,
        noteText: noteInput.trim(),
        nextStatus,
        nextResolution,
        actorUid: userUid,
        actorName: userName,
      });
      setNoteInput('');
    } finally {
      setBusy(false);
    }
  };

  const handlePutOrderOnHold = async () => {
    if (!activeTicket || !canOperate) return;
    const code = activeTicket.trackingNumber || activeTicket.orderNumber;
    if (!code) {
      setFeedback('Ticket has no tracking number or order number to place on Hold List.');
      return;
    }
    setBusy(true);
    try {
      await addTrackingToHoldList({
        tenantId,
        trackingNumber: code,
        orderId: activeTicket.orderId,
        orderNumber: activeTicket.orderNumber,
        category: 'CS Request',
        reason: `CS Ticket ${activeTicket.ticketNumber}: ${activeTicket.subject}`,
        actorUid: userUid,
        actorName: userName,
      });
      await addSupportTicketNote({
        tenantId,
        ticket: activeTicket,
        noteText: `Placed ${code} onto Dispatch Hold List.`,
        nextStatus: 'Investigating',
        nextResolution: 'Put On Hold',
        actorUid: userUid,
        actorName: userName,
      });
      setFeedback(`${code} added to Dispatch Hold List — outbound scanning will strictly block it.`);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateReship = async () => {
    if (!activeTicket || !canOperate) return;
    const sourceOrder = orders.find(
      (o) =>
        (activeTicket.orderId && o.id === activeTicket.orderId) ||
        (activeTicket.orderNumber && o.orderNumber === activeTicket.orderNumber)
    );
    if (!sourceOrder) {
      setFeedback('Link a valid fulfillment order to issue an automatic SLA reshipment.');
      return;
    }
    setBusy(true);
    try {
      await triggerTicketReshipOrder({
        tenantId,
        ticket: activeTicket,
        sourceOrder,
        inventory,
        actorUid: userUid,
        actorName: userName,
      });
      setFeedback(`Created SLA Critical replacement reship order for ${sourceOrder.orderNumber}.`);
    } finally {
      setBusy(false);
    }
  };

  const openCount = tickets.filter((t) => t.status === 'Open' || t.status === 'Investigating').length;
  const urgentCount = tickets.filter((t) => t.priority === 'Urgent' && t.status !== 'Closed' && t.status !== 'Resolved').length;
  const carrierWaitCount = tickets.filter((t) => t.status === 'Waiting Carrier').length;
  const resolvedCount = tickets.filter((t) => t.status === 'Resolved' || t.status === 'Closed').length;

  const isTicketHeld = activeTicket
    ? holdItems.some(
        (h) =>
          h.status === 'Active' &&
          ((activeTicket.trackingNumber && h.trackingNumber.toUpperCase() === activeTicket.trackingNumber.toUpperCase()) ||
            (activeTicket.orderNumber && h.orderNumber.toUpperCase() === activeTicket.orderNumber.toUpperCase()))
      )
    : false;

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Open & Active Claims</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">{openCount}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Urgent SLA Escalations</p>
          <p className="text-2xl font-bold text-rose-600 dark:text-rose-400 mt-1 tabular-nums">{urgentCount}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Waiting Carrier Response</p>
          <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1 tabular-nums">{carrierWaitCount}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Resolved / Closed</p>
          <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">{resolvedCount}</p>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 px-4 py-3 text-xs text-indigo-800 dark:text-indigo-200 flex items-center justify-between">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Search ticket #, tracking, customer..."
              className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white w-60"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'All' | SupportStatus)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200"
          >
            <option value="All">All Statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        {canOperate && (
          <button
            type="button"
            onClick={() => setShowNewModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            New Customer Service Ticket
          </button>
        )}
      </div>

      {/* Master-Detail Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Ticket Queue */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Headphones className="w-3.5 h-3.5 text-indigo-500" />
              Support Queue ({filteredTickets.length})
            </span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
            {filteredTickets.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No customer support tickets match your filter.
              </div>
            ) : (
              filteredTickets.map((t) => {
                const selected = activeTicket?.id === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTicketId(t.id)}
                    className={`w-full text-left p-4 transition-colors ${
                      selected
                        ? 'bg-indigo-50/70 dark:bg-indigo-950/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                        {t.ticketNumber}
                      </span>
                      <span
                        className={`font-semibold ${
                          t.priority === 'Urgent'
                            ? 'text-rose-600 dark:text-rose-400'
                            : t.priority === 'High'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-500'
                        }`}
                      >
                        {t.priority} · {t.status}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white mt-1 truncate">
                      {t.subject}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono">
                      {t.customerName}
                      {t.orderNumber ? ` · ${t.orderNumber}` : ''}
                      {t.trackingNumber ? ` · ${t.trackingNumber}` : ''}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Ticket Detail & Actions */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          {!activeTicket ? (
            <div className="h-72 flex flex-col items-center justify-center text-xs text-slate-400 gap-2">
              <Headphones className="w-8 h-8 opacity-40" />
              Select a ticket from the queue or create a new customer support ticket.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-mono text-indigo-600 dark:text-indigo-400">
                    <span>{activeTicket.ticketNumber}</span>
                    <span>·</span>
                    <span>{activeTicket.category}</span>
                    {isTicketHeld && (
                      <span className="text-rose-600 dark:text-rose-400 font-bold">· ON HOLD LIST</span>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1">
                    {activeTicket.subject}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Customer: <strong className="text-slate-800 dark:text-slate-200">{activeTicket.customerName}</strong>
                    {activeTicket.customerContact ? ` (${activeTicket.customerContact})` : ''}
                    {activeTicket.orderNumber ? ` · Order ${activeTicket.orderNumber}` : ''}
                    {activeTicket.trackingNumber ? ` · Tracking ${activeTicket.trackingNumber}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {canOperate && (
                    <>
                      <button
                        type="button"
                        disabled={busy || isTicketHeld}
                        onClick={handlePutOrderOnHold}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-40"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        {isTicketHeld ? 'Already Held' : 'Hold Shipment'}
                      </button>
                      <button
                        type="button"
                        disabled={busy || activeTicket.resolution === 'Reshipped'}
                        onClick={handleCreateReship}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold disabled:opacity-40"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Reship Order
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Status & Resolution Controls */}
              {canOperate && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-950/60 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Ticket Workflow Status</label>
                    <select
                      value={activeTicket.status}
                      onChange={(e) => handleAddNoteOrStatus(e.target.value as SupportStatus, undefined)}
                      className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                    >
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Final Resolution Outcome</label>
                    <select
                      value={activeTicket.resolution}
                      onChange={(e) => handleAddNoteOrStatus(undefined, e.target.value as SupportResolution)}
                      className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                    >
                      {RESOLUTIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* Activity & Notes Thread */}
              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                {activeTicket.notes.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">No agent notes logged yet.</p>
                ) : (
                  activeTicket.notes.map((n, i) => (
                    <div
                      key={`${n.createdAtIso}-${i}`}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">{n.authorName}</span>
                        <span className="font-mono flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {new Date(n.createdAtIso).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-slate-800 dark:text-slate-200">{n.text}</p>
                    </div>
                  ))
                )}
              </div>

              {canOperate && (
                <div className="flex gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <input
                    type="text"
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="Add investigation note, carrier ticket ref, or customer update..."
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={busy || !noteInput.trim()}
                    onClick={() => handleAddNoteOrStatus()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-40"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Log Note
                  </button>
                  {activeTicket.status !== 'Resolved' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleAddNoteOrStatus('Resolved', activeTicket.resolution)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Resolve
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* New Support Ticket Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateTicket}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <MessageSquarePlus className="w-4 h-4 text-indigo-500" />
                Open Customer Service Ticket
              </h3>
              <button type="button" onClick={() => setShowNewModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Link Existing Order (Optional)
              </label>
              <select
                value={linkedOrderId}
                onChange={(e) => handleOrderLinkChange(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                <option value="">-- Select Order --</option>
                {orders.slice(0, 60).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.orderNumber} · {o.customerName} {o.trackingNumber ? `(${o.trackingNumber})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Customer Name *
                </label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Phone / Email Contact
                </label>
                <input
                  type="text"
                  value={customerContact}
                  onChange={(e) => setCustomerContact(e.target.value)}
                  placeholder="phone or email"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Tracking #</label>
                <input
                  type="text"
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Issue Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as SupportCategory)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Priority</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as SupportPriority)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Subject *</label>
              <input
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. Package delayed at courier hub — hold or reship"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Initial Note</label>
              <textarea
                rows={3}
                value={initialNote}
                onChange={(e) => setInitialNote(e.target.value)}
                placeholder="Details from customer or carrier..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
              >
                Create Ticket
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
