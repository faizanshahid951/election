import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "./api";
import { EmptyState, SetupBadge, SetupPager } from "./ui";
import { AddPartyForm } from "./AddPartyForm";
import { BulkImportButton } from "./BulkImportDialog";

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

function setupStatus(status: string) {
  if (status === "INVITED") return { label: "Pending setup", tone: "amber" as const };
  if (status === "ACTIVE") return { label: "Active", tone: "green" as const };
  if (status === "SUSPENDED") return { label: "Suspended", tone: "red" as const };
  if (status === "DEACTIVATED") return { label: "Deactivated", tone: "red" as const };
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
  const [parties, setParties] = useState<PartyRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resendId, setResendId] = useState<string | null>(null);
  const [addingAdmin, setAddingAdmin] = useState(false);
  const [editingParty, setEditingParty] = useState(false);
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPhone, setAdminPhone] = useState("");
  const [adminError, setAdminError] = useState("");
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);

  const fetchData = async () => {
    try {
      setLoading(true);
      const orgs = await api.get("/admin/parties");
      setParties(Array.isArray(orgs) ? orgs : []);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Failed to load parties");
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
  }, [navigate]);

  useEffect(() => {
    if (!adding && !detailRequested && !editingParty) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (editingParty) {
        setEditingParty(false);
        return;
      }
      closeDrawer();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [adding, closeDrawer, detailRequested, editingParty]);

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

  const handleToggleStatus = async (partyId: string, currentStatus: string) => {
    const nextStatus = currentStatus === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
    const verb = nextStatus === "SUSPENDED" ? "Suspend" : "Activate";
    if (!window.confirm(`${verb} this party?`)) return;
    try {
      setBusyId(partyId);
      const res = await api.patch(`/admin/parties/${partyId}/status`, { status: nextStatus });
      notify(res.message);
      await fetchData();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Failed to update status");
    } finally {
      setBusyId(null);
    }
  };

  async function resendAdmin(orgId: string, userId: string) {
    try {
      setResendId(userId);
      const res = await api.post(`/admin/parties/${orgId}/resend-admin-credentials`, { userId });
      notify(res.message || "Replacement credentials emailed.");
      await fetchData();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Could not resend credentials.");
    } finally {
      setResendId(null);
    }
  }

  async function inviteAdmin(event: FormEvent) {
    event.preventDefault();
    if (!drawerParty || savingAdmin) return;
    if (!adminName.trim()) {
      setAdminError("Admin full name is required.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) {
      setAdminError("Enter a valid admin email.");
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
      notify(res.message || "Party Admin invited.");
      setAddingAdmin(false);
      setAdminName("");
      setAdminEmail("");
      setAdminPhone("");
      await fetchData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not invite the Party Admin.";
      setAdminError(message);
      notify(message);
    } finally {
      setSavingAdmin(false);
    }
  }

  const partyStatus = drawerParty ? setupStatus(drawerParty.status) : null;

  return (
    <section className="setup-page">
      <div className="setup-heading">
        <h1>Parties</h1>
        <div className="setup-actions">
          <button type="button" className="button secondary" onClick={fetchData} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <BulkImportButton module="parties" onImported={() => void fetchData()} />
          <Link className="button primary" to="/super-admin/parties/create">
            Add Party
          </Link>
        </div>
      </div>

      <section className="setup-panel">
        <div className="setup-toolbar">
          <input
            aria-label="Search Parties"
            placeholder="Search Parties"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <select
            aria-label="Status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="DEACTIVATED">Deactivated</option>
          </select>
        </div>

        {loading ? <p role="status">Loading records…</p> : null}
        <div className="setup-table-wrap">
          <table className="setup-table">
            <thead>
              <tr>
                <th>Party</th>
                <th>Code</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {!loading && pageItems.length === 0 ? (
                <tr>
                  <td colSpan={4}>
                    <EmptyState title="No matching parties" body="Add a party or adjust search and filters." />
                  </td>
                </tr>
              ) : null}
              {pageItems.map((party) => {
                const tone = setupStatus(party.status).tone;
                return (
                  <tr key={party.id}>
                    <td>
                      <strong className="setup-clip" title={party.name}>
                        {party.name}
                      </strong>
                    </td>
                    <td>{party.code}</td>
                    <td>
                      <SetupBadge tone={tone}>{setupStatus(party.status).label}</SetupBadge>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="button secondary small"
                        onClick={() => navigate(`/super-admin/parties/${party.id}`)}
                      >
                        Open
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
          <button type="button" className="agent-drawer-scrim" aria-label="Close add party" onClick={closeDrawer} />
          <aside className="agent-drawer" role="dialog" aria-modal="true" aria-labelledby="add-party-title">
            <header className="agent-drawer-head">
              <h2 id="add-party-title">Add party</h2>
              <button type="button" className="button secondary" onClick={closeDrawer}>
                Close
              </button>
            </header>
            <AddPartyForm
              notify={notify}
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
          <button type="button" className="agent-drawer-scrim" aria-label="Close party details" onClick={closeDrawer} />
          <aside className="agent-drawer party-detail-drawer" role="dialog" aria-modal="true" aria-labelledby="party-detail-title">
            <header className="agent-drawer-head">
              <h2 id="party-detail-title">{drawerParty?.name || "Party"}</h2>
              <button type="button" className="button secondary" onClick={closeDrawer}>
                Close
              </button>
            </header>
            <div className="party-detail-body">
              {loading && !drawerParty ? <p role="status">Loading party…</p> : null}
              {!loading && !drawerParty ? (
                <p role="alert">
                  {selectedUserId && !selectedPartyId ? "This party admin could not be found." : "This party could not be found."}
                </p>
              ) : null}
              {drawerParty && partyStatus ? (
                <>
                  <dl>
                    <div>
                      <dt>Code</dt>
                      <dd>{drawerParty.code}</dd>
                    </div>
                    <div>
                      <dt>Symbol</dt>
                      <dd>{drawerParty.officialSymbol || "—"}</dd>
                    </div>
                    <div>
                      <dt>Status</dt>
                      <dd>
                        <SetupBadge tone={partyStatus.tone}>{partyStatus.label}</SetupBadge>
                      </dd>
                    </div>
                  </dl>
                  <div className="party-detail-actions">
                    <button type="button" className="button secondary" onClick={() => setEditingParty(true)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busyId === drawerParty.id}
                      onClick={() => handleToggleStatus(drawerParty.id, drawerParty.status)}
                    >
                      {busyId === drawerParty.id ? "Updating…" : drawerParty.status === "ACTIVE" ? "Suspend" : "Activate"}
                    </button>
                  </div>
                  <div className="party-detail-admins-head">
                    <h3 id="party-admins">Party admins</h3>
                    <button
                      type="button"
                      className="button secondary small"
                      onClick={() => {
                        setAddingAdmin((open) => !open);
                        setAdminError("");
                      }}
                    >
                      Add Party Admin
                    </button>
                  </div>
                  {addingAdmin ? (
                    <form className="party-admin-invite" onSubmit={inviteAdmin} noValidate>
                      <label>
                        <span>Admin full name</span>
                        <input required value={adminName} onChange={(event) => setAdminName(event.target.value)} autoComplete="name" />
                      </label>
                      <label>
                        <span>Admin email</span>
                        <input required type="email" value={adminEmail} onChange={(event) => setAdminEmail(event.target.value)} autoComplete="email" />
                      </label>
                      <label>
                        <span>Admin phone (optional)</span>
                        <input type="tel" value={adminPhone} onChange={(event) => setAdminPhone(event.target.value)} />
                      </label>
                      {adminError ? <p role="alert">{adminError}</p> : null}
                      <button type="submit" className="button primary" disabled={savingAdmin}>
                        {savingAdmin ? "Sending…" : "Send invitation"}
                      </button>
                    </form>
                  ) : null}
                  {partyAdmins(drawerParty).length === 0 ? <p>No Party Admin is associated with this party.</p> : null}
                  {partyAdmins(drawerParty).length ? (
                    <ul className="party-detail-admins">
                      {partyAdmins(drawerParty).map((admin) => {
                        const status = setupStatus(admin.status);
                        return (
                          <li key={admin.id} className={admin.id === selectedUserId ? "is-selected" : undefined}>
                            <strong>{admin.fullName}</strong>
                            <span>{admin.email}</span>
                            <span>{admin.username || "—"}</span>
                            <SetupBadge tone={status.tone}>{status.label}</SetupBadge>
                            {admin.status === "INVITED" ? (
                              <button
                                type="button"
                                className="button secondary small"
                                disabled={resendId === admin.id}
                                onClick={() => resendAdmin(drawerParty.id, admin.id)}
                              >
                                {resendId === admin.id ? "Sending…" : "Resend setup link"}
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
          <button type="button" className="agent-drawer-scrim" aria-label="Close edit party" onClick={() => setEditingParty(false)} />
          <aside className="agent-drawer" role="dialog" aria-modal="true" aria-labelledby="edit-party-title">
            <header className="agent-drawer-head">
              <h2 id="edit-party-title">Edit party</h2>
              <button type="button" className="button secondary" onClick={() => setEditingParty(false)}>
                Close
              </button>
            </header>
            <AddPartyForm
              key={drawerParty.id}
              party={drawerParty}
              notify={notify}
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
