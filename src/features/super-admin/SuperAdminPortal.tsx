import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../../shared/api/api";
import { useShell } from "../../app/layout/shellContext";
import { EmptyState, SetupBadge, SetupPager } from "../../shared/components/ui";
import { fill, sharedText } from "../../shared/language/sharedLabels";
import { pageDir } from "../../shared/language/uiText";
import type { Language } from "../../shared/language/language";
import { AddPartyForm } from "./AddPartyForm";
import { BulkImportButton } from "../imports/BulkImportDialog";
import { partyText } from "./partyLabels";
import { useDialogFocus } from "../../shared/a11y/useDialogFocus";

type PartyAdminUser = {
  id: string;
  fullName: string;
  username?: string | null;
  email: string;
  status: string;
};

type PartyRow = {
  id: string;
  code: string;
  name: string;
  officialSymbol?: string | null;
  status: string;
  isSynthetic?: boolean;
  partyAdmin?: PartyAdminUser | null;
  partyAdmins?: PartyAdminUser[];
  _count?: { candidates?: number; resultSubmissions?: number; users?: number };
};

const PAGE_SIZE = 20;

function partyAdmins(party: PartyRow) {
  if (party.partyAdmins?.length) return party.partyAdmins;
  return party.partyAdmin ? [party.partyAdmin] : [];
}

function setupStatus(status: string, language: Language) {
  const labels = sharedText(language);
  if (status === "INVITED") return { label: labels.invited, tone: "amber" as const };
  if (status === "ACTIVE") return { label: labels.active, tone: "green" as const };
  if (status === "SUSPENDED") return { label: labels.suspended, tone: "red" as const };
  if (status === "DEACTIVATED") return { label: labels.deactivated, tone: "red" as const };
  return { label: (status || "").replace(/_/g, " "), tone: "gray" as const };
}

interface SuperAdminPortalProps {
  notify: (msg: string) => void;
  mode?: "parties" | "create-party";
  selectedPartyId?: string;
  selectedUserId?: string;
}

export function SuperAdminPortal({
  notify,
  mode = "parties",
  selectedPartyId,
  selectedUserId,
}: SuperAdminPortalProps) {
  const navigate = useNavigate();
  const { reloadLive, language } = useShell();
  const text = partyText(language);
  const shared = sharedText(language);
  const [parties, setParties] = useState<PartyRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"status" | "delete" | null>(null);
  const [resendId, setResendId] = useState<string | null>(null);
  const [addingAdmin, setAddingAdmin] = useState(false);
  const [editingParty, setEditingParty] = useState(false);
  const [addingBusy, setAddingBusy] = useState(false);
  const [editingBusy, setEditingBusy] = useState(false);
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPhone, setAdminPhone] = useState("");
  const [adminError, setAdminError] = useState("");
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);

  const fetchData = async () => {
    try {
      setLoading(true);
      const orgs = await api.get("/admin/parties");
      setParties(Array.isArray(orgs) ? orgs : []);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : text.loadFailed);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [mode]);

  useEffect(() => {
    setAddingAdmin(false);
    setEditingParty(false);
    setAdminName("");
    setAdminEmail("");
    setAdminPhone("");
    setAdminError("");
  }, [selectedPartyId, selectedUserId]);

  const adding = mode === "create-party";
  const detailRequested = !adding && Boolean(selectedPartyId || selectedUserId);
  const addDrawerRef = useRef<HTMLElement>(null);
  const detailDrawerRef = useRef<HTMLElement>(null);
  const editDrawerRef = useRef<HTMLElement>(null);
  const drawerParty = useMemo(() => {
    if (!detailRequested) return null;
    if (selectedPartyId) return parties.find((party) => party.id === selectedPartyId) || null;
    return parties.find((party) => partyAdmins(party).some((admin) => admin.id === selectedUserId)) || null;
  }, [detailRequested, parties, selectedPartyId, selectedUserId]);

  const closeDrawer = useCallback(() => {
    setEditingParty(false);
    setAddingAdmin(false);
    setAdminName("");
    setAdminEmail("");
    setAdminPhone("");
    setAdminError("");
    navigate("/super-admin/parties");
    setDeleteError("");
  }, [navigate]);
  useDialogFocus({ open: adding, containerRef: addDrawerRef, onClose: closeDrawer, canClose: !addingBusy });
  useDialogFocus({ open: detailRequested && !editingParty, containerRef: detailDrawerRef, onClose: closeDrawer });
  useDialogFocus({ open: editingParty, containerRef: editDrawerRef, onClose: () => setEditingParty(false), canClose: !editingBusy });

  const filteredParties = useMemo(() => {
    const q = search.trim().toLowerCase();
    return parties.filter((p) => {
      if (statusFilter && p.status !== statusFilter) return false;
      if (!q) return true;
      const admins = partyAdmins(p);
      return [p.code, p.name, p.officialSymbol, ...admins.flatMap((admin) => [admin.fullName, admin.username, admin.email])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [parties, search, statusFilter]);

  const list = filteredParties;
  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const pageItems = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const partyCounts = useMemo(() => ({
    total: parties.length,
    active: parties.filter((party) => party.status === "ACTIVE").length,
    suspended: parties.filter((party) => party.status === "SUSPENDED").length,
  }), [parties]);

  const handleToggleStatus = async (partyId: string, currentStatus: string) => {
    const nextStatus = currentStatus === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
    if (!window.confirm(nextStatus === "SUSPENDED" ? text.confirmSuspend : text.confirmActivate)) return;
    try {
      setBusyId(partyId);
      setBusyAction("status");
      const res = await api.patch(`/admin/parties/${partyId}/status`, { status: nextStatus });
      notify(res.message);
      await fetchData();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : text.statusFailed);
    } finally {
      setBusyId(null);
      setBusyAction(null);
    }
  };

  const handleDeleteParty = async (partyId: string, partyName: string) => {
    if (!window.confirm(fill(text.confirmDelete, { name: partyName }))) return;
    try {
      setBusyId(partyId);
      setBusyAction("delete");
      setDeleteError("");
      const res = await api.delete(`/admin/parties/${partyId}`);
      notify(res.message);
      closeDrawer();
      await fetchData();
      reloadLive();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : text.deleteFailed;
      setDeleteError(message);
      notify(message);
    } finally {
      setBusyId(null);
      setBusyAction(null);
    }
  };

  async function resendAdmin(orgId: string, userId: string) {
    try {
      setResendId(userId);
      const res = await api.post(`/admin/parties/${orgId}/resend-admin-credentials`, { userId });
      notify(res.message || text.credentialsResent);
      await fetchData();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : text.credentialsFailed);
    } finally {
      setResendId(null);
    }
  }

  async function inviteAdmin(event: FormEvent) {
    event.preventDefault();
    if (!drawerParty || savingAdmin) return;
    if (!adminName.trim()) {
      setAdminError(text.adminNameRequired);
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) {
      setAdminError(text.adminEmailInvalid);
      return;
    }
    setAdminError("");
    setSavingAdmin(true);
    try {
      const res = await api.post(`/admin/parties/${drawerParty.id}/admins`, {
        adminFullName: adminName.trim(),
        adminEmail: adminEmail.trim().toLowerCase(),
        adminPhone: adminPhone.trim() || undefined,
      });
      notify(res.message || text.adminInvited);
      setAddingAdmin(false);
      setAdminName("");
      setAdminEmail("");
      setAdminPhone("");
      await fetchData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : text.adminInviteFailed;
      setAdminError(message);
      notify(message);
    } finally {
      setSavingAdmin(false);
    }
  }

  const partyStatus = drawerParty ? setupStatus(drawerParty.status, language) : null;

  return (
    <section className="setup-page party-setup-page" dir={pageDir(language)}>
      <div className="setup-heading">
        <h1>{text.title}</h1>
        <div className="setup-actions">
          <button type="button" className="button secondary" onClick={fetchData} disabled={loading}>
            {loading ? text.refreshing : text.refresh}
          </button>
          <BulkImportButton module="parties" onImported={() => void fetchData()} />
          <Link className="button primary" to="/super-admin/parties/create">
            {text.addParty}
          </Link>
        </div>
      </div>

      <div className="party-summary" role="group" aria-label={text.filterParties}>
        <button
          type="button"
          className="is-total"
          aria-pressed={statusFilter === ""}
          onClick={() => {
            setStatusFilter("");
            setPage(1);
          }}
        >
          <PartyIcon />
          <div>
            <span>{text.totalParties}</span>
            <strong>{partyCounts.total}</strong>
          </div>
        </button>
        <button
          type="button"
          className="is-active"
          aria-pressed={statusFilter === "ACTIVE"}
          onClick={() => {
            setStatusFilter("ACTIVE");
            setPage(1);
          }}
        >
          <CheckCircleIcon />
          <div>
            <span>{text.activeParties}</span>
            <strong>{partyCounts.active}</strong>
          </div>
        </button>
        <button
          type="button"
          className="is-suspended"
          aria-pressed={statusFilter === "SUSPENDED"}
          onClick={() => {
            setStatusFilter("SUSPENDED");
            setPage(1);
          }}
        >
          <PauseCircleIcon />
          <div>
            <span>{text.suspendedParties}</span>
            <strong>{partyCounts.suspended}</strong>
          </div>
        </button>
      </div>

      <section className="setup-panel">
        <div className="setup-toolbar">
          <input
            aria-label={text.search}
            placeholder={text.search}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <select
            aria-label={text.status}
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{text.allStatuses}</option>
            <option value="ACTIVE">{shared.active}</option>
            <option value="SUSPENDED">{shared.suspended}</option>
            <option value="DEACTIVATED">{shared.deactivated}</option>
          </select>
        </div>

        <p className="party-match-count">{list.length === 1 ? text.matchingOne : fill(text.matchingMany, { count: list.length })}</p>
        {loading ? <p role="status">{shared.loadingRecords}</p> : null}
        <div className="setup-table-wrap">
          <table className="setup-table">
            <thead>
              <tr>
                <th>{text.party}</th>
                <th>{text.code}</th>
                <th>{text.status}</th>
                <th>{text.actions}</th>
              </tr>
            </thead>
            <tbody>
              {!loading && pageItems.length === 0 ? (
                <tr>
                  <td colSpan={4}>
                    <EmptyState title={text.empty} body={text.emptyBody} />
                  </td>
                </tr>
              ) : null}
              {pageItems.map((party) => {
                const tone = setupStatus(party.status, language).tone;
                return (
                  <tr key={party.id}>
                    <td data-label={text.party}>
                      <strong className="setup-clip" title={party.name}>
                        {party.name}
                      </strong>
                    </td>
                    <td data-label={text.code} dir="ltr">{party.code}</td>
                    <td data-label={text.status}>
                      <SetupBadge tone={tone}>{setupStatus(party.status, language).label}</SetupBadge>
                    </td>
                    <td data-label={text.actions}>
                      <button
                        type="button"
                        className="button secondary small"
                        onClick={() => navigate(`/super-admin/parties/${party.id}`)}
                      >
                        {text.open}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <SetupPager page={page} pages={totalPages} total={list.length} onPage={setPage} />
      </section>

      {adding ? (
        <div className="agent-drawer-layer">
          <button type="button" className="agent-drawer-scrim" aria-label={text.closeAdd} onClick={() => { if (!addingBusy) closeDrawer(); }} />
          <aside ref={addDrawerRef} className="agent-drawer" role="dialog" aria-modal="true" aria-labelledby="add-party-title" dir={pageDir(language)}>
            <header className="agent-drawer-head">
              <h2 id="add-party-title">{text.addPartyTitle}</h2>
              <button type="button" className="button secondary" onClick={closeDrawer} disabled={addingBusy}>
                {shared.close}
              </button>
            </header>
            <AddPartyForm
              notify={notify}
              onBusyChange={setAddingBusy}
              onCreated={() => {
                closeDrawer();
                void fetchData();
              }}
            />
          </aside>
        </div>
      ) : null}

      {detailRequested ? (
        <div className="agent-drawer-layer">
          <button type="button" className="agent-drawer-scrim" aria-label={text.closeDetails} onClick={closeDrawer} />
          <aside ref={detailDrawerRef} className="agent-drawer party-detail-drawer" role="dialog" aria-modal="true" aria-labelledby="party-detail-title" dir={pageDir(language)}>
            <header className="agent-drawer-head">
              <h2 id="party-detail-title">{drawerParty?.name || text.party}</h2>
              <button type="button" className="button secondary" onClick={closeDrawer}>
                {shared.close}
              </button>
            </header>
            <div className="party-detail-body">
              {loading && !drawerParty ? <p role="status">{text.loadingParty}</p> : null}
              {!loading && !drawerParty ? (
                <p role="alert">
                  {selectedUserId && !selectedPartyId ? text.adminNotFound : text.partyNotFound}
                </p>
              ) : null}
              {drawerParty && partyStatus ? (
                <>
                  <dl>
                    <div>
                      <dt>{text.code}</dt>
                      <dd dir="ltr">{drawerParty.code}</dd>
                    </div>
                    <div>
                      <dt>{text.symbol}</dt>
                      <dd>{drawerParty.officialSymbol || "—"}</dd>
                    </div>
                    <div>
                      <dt>{text.status}</dt>
                      <dd>
                        <SetupBadge tone={partyStatus.tone}>{partyStatus.label}</SetupBadge>
                      </dd>
                    </div>
                  </dl>
                  <div className="party-detail-actions">
                    <button type="button" className="button secondary" onClick={() => setEditingParty(true)}>
                      {shared.edit}
                    </button>
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busyId === drawerParty.id}
                      onClick={() => handleToggleStatus(drawerParty.id, drawerParty.status)}
                    >
                      {busyId === drawerParty.id && busyAction === "status" ? text.updating : drawerParty.status === "ACTIVE" ? text.suspend : text.activate}
                    </button>
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busyId === drawerParty.id}
                      onClick={() => void handleDeleteParty(drawerParty.id, drawerParty.name)}
                    >
                      {busyId === drawerParty.id && busyAction === "delete" ? text.deleting : text.delete}
                    </button>
                  </div>
                  {deleteError ? <p role="alert">{deleteError}</p> : null}
                  <div className="party-detail-admins-head">
                    <h3 id="party-admins">{text.partyAdmins}</h3>
                    <button
                      type="button"
                      className="button secondary small"
                      onClick={() => {
                        setAddingAdmin((open) => !open);
                        setAdminError("");
                      }}
                    >
                      {text.addPartyAdmin}
                    </button>
                  </div>
                  {addingAdmin ? (
                    <form className="party-admin-invite" onSubmit={inviteAdmin} noValidate>
                      <label>
                        <span>{text.adminFullName}</span>
                        <input required value={adminName} onChange={(event) => setAdminName(event.target.value)} autoComplete="name" />
                      </label>
                      <label>
                        <span>{text.adminEmail}</span>
                        <input required type="email" value={adminEmail} onChange={(event) => setAdminEmail(event.target.value)} autoComplete="email" dir="ltr" />
                      </label>
                      <label>
                        <span>{text.adminPhone}</span>
                        <input type="tel" value={adminPhone} onChange={(event) => setAdminPhone(event.target.value)} dir="ltr" />
                      </label>
                      {adminError ? <p role="alert">{adminError}</p> : null}
                      <button type="submit" className="button primary" disabled={savingAdmin}>
                        {savingAdmin ? text.sending : text.sendInvitation}
                      </button>
                    </form>
                  ) : null}
                  {partyAdmins(drawerParty).length === 0 ? <p>{text.noAdmin}</p> : null}
                  {partyAdmins(drawerParty).length ? (
                    <ul className="party-detail-admins">
                      {partyAdmins(drawerParty).map((admin) => {
                        const status = setupStatus(admin.status, language);
                        return (
                          <li key={admin.id} className={admin.id === selectedUserId ? "is-selected" : undefined}>
                            <strong>{admin.fullName}</strong>
                            <span dir="ltr">{admin.email}</span>
                            <span dir="ltr">{admin.username || "—"}</span>
                            <SetupBadge tone={status.tone}>{status.label}</SetupBadge>
                            {admin.status === "INVITED" ? (
                              <button
                                type="button"
                                className="button secondary small"
                                disabled={resendId === admin.id}
                                onClick={() => resendAdmin(drawerParty.id, admin.id)}
                              >
                                {resendId === admin.id ? text.sending : text.resendSetup}
                              </button>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </>
              ) : null}
            </div>
          </aside>
        </div>
      ) : null}

      {editingParty && drawerParty ? (
        <div className="agent-drawer-layer">
          <button type="button" className="agent-drawer-scrim" aria-label={text.closeEdit} onClick={() => { if (!editingBusy) setEditingParty(false); }} />
          <aside ref={editDrawerRef} className="agent-drawer" role="dialog" aria-modal="true" aria-labelledby="edit-party-title" dir={pageDir(language)}>
            <header className="agent-drawer-head">
              <h2 id="edit-party-title">{text.editParty}</h2>
              <button type="button" className="button secondary" onClick={() => setEditingParty(false)} disabled={editingBusy}>
                {shared.close}
              </button>
            </header>
            <AddPartyForm
              key={drawerParty.id}
              party={drawerParty}
              notify={notify}
              onBusyChange={setEditingBusy}
              onCreated={() => {
                setEditingParty(false);
                void fetchData();
              }}
            />
          </aside>
        </div>
      ) : null}
    </section>
  );
}

function PartyIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" d="M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8 1a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM3.5 19v-1.2A3.3 3.3 0 0 1 6.8 14.5h2.4a3.3 3.3 0 0 1 3.3 3.3V19M14 19v-1a3 3 0 0 1 3-3h1.2A2.8 2.8 0 0 1 21 17.8V19" />
    </svg>
  );
}

function CheckCircleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" d="m8.5 12.2 2.3 2.3 4.7-5" />
    </svg>
  );
}

function PauseCircleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" d="M10 9v6M14 9v6" />
    </svg>
  );
}
