import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "./api";
import { EmptyState, SetupBadge, SetupPager, DetailLayout, DetailSection, DetailGrid } from "./ui";
import { AddPartyForm } from "./AddPartyForm";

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
  if (status === "INVITED") return { label: "Pending setup", tone: "amber" };
  if (status === "ACTIVE") return { label: "Active", tone: "green" };
  if (status === "SUSPENDED") return { label: "Suspended", tone: "red" };
  if (status === "DEACTIVATED") return { label: "Deactivated", tone: "red" };
  return { label: (status || "").replace(/_/g, " "), tone: "gray" };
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
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [selectedParty, setSelectedParty] = useState<PartyRow | null>(null);
  const [selectedAdminId, setSelectedAdminId] = useState<string | null>(selectedUserId || null);

  const fetchData = async () => {
    try {
      setLoading(true);
      const orgs = await api.get("/admin/parties");
      const rows = Array.isArray(orgs) ? orgs : [];
      setParties(rows);
      setSelectedParty((current) => (current ? rows.find((party: PartyRow) => party.id === current.id) || current : current));
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Failed to load parties");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (mode === "create-party") return;
    fetchData();
  }, [mode]);

  useEffect(() => {
    if (!selectedPartyId || !parties.length) return;
    const match = parties.find((p) => p.id === selectedPartyId);
    if (match) setSelectedParty(match);
  }, [selectedPartyId, parties]);

  useEffect(() => {
    if (!selectedUserId || !parties.length) return;
    const party = parties.find((row) => partyAdmins(row).some((admin) => admin.id === selectedUserId));
    if (!party) return;
    setSelectedParty(party);
    setSelectedAdminId(selectedUserId);
  }, [selectedUserId, parties]);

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
  const adminCount = parties.reduce((total, party) => total + partyAdmins(party).length, 0);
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

  async function resendAdmin(orgId: string) {
    try {
      setResendId(orgId);
      const res = await api.post(`/admin/parties/${orgId}/resend-admin-credentials`);
      notify(res.message || "Replacement credentials emailed.");
      await fetchData();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Could not resend credentials.");
    } finally {
      setResendId(null);
    }
  }

  if (mode === "create-party") {
    return <AddPartyForm notify={notify} />;
  }

  const activeParties = parties.filter((p) => p.status === "ACTIVE").length;
  function openParty(party: PartyRow, admins = false) {
    setSelectedParty(party);
    setSelectedAdminId(null);
    navigate(`/super-admin/parties/${party.id}`);
    if (admins) {
      window.setTimeout(() => document.getElementById("party-admins")?.scrollIntoView({ block: "start" }), 0);
    }
  }

  if (selectedPartyId) {
    const partyStatus = selectedParty ? setupStatus(selectedParty.status) : null;
    const tone = selectedParty?.status === "ACTIVE" ? "green" : selectedParty?.status === "SUSPENDED" ? "red" : "gray";
    return (
      <DetailLayout
        title={selectedParty?.name || "Party"}
        subtitle={selectedParty?.code}
        onBack={() => {
          setSelectedParty(null);
          setSelectedAdminId(null);
          navigate("/super-admin/parties");
        }}
        badge={partyStatus ? <SetupBadge tone={tone}>{partyStatus.label}</SetupBadge> : undefined}
        actions={
          selectedParty ? (
            <button
              type="button"
              className="button secondary"
              disabled={busyId === selectedParty.id}
              onClick={() => handleToggleStatus(selectedParty.id, selectedParty.status)}
            >
              {busyId === selectedParty.id ? "Updating…" : selectedParty.status === "ACTIVE" ? "Suspend" : "Activate"}
            </button>
          ) : null
        }
      >
        {loading && !selectedParty ? <p role="status">Loading party…</p> : null}
        {!loading && !selectedParty ? <p role="alert">This party could not be found.</p> : null}
        {selectedParty ? (
          <>
            <DetailSection title="Party identity">
              <DetailGrid
                items={[
                  { label: "Name", value: selectedParty.name },
                  { label: "Code", value: selectedParty.code },
                  { label: "Election symbol", value: selectedParty.officialSymbol || "—" },
                  { label: "Status", value: partyStatus?.label || selectedParty.status },
                  { label: "Dataset", value: selectedParty.isSynthetic ? "Demonstration" : "Reference" },
                ]}
              />
            </DetailSection>
            <DetailSection title="Party Admins">
              <div className="setup-table-wrap" id="party-admins">
                <table className="setup-table">
                  <thead>
                    <tr>
                      <th>Admin</th>
                      <th>Username</th>
                      <th>Account</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {partyAdmins(selectedParty).length === 0 ? (
                      <tr>
                        <td colSpan={4}>No Party Admin is associated with this party.</td>
                      </tr>
                    ) : (
                      partyAdmins(selectedParty).map((admin) => {
                        const status = setupStatus(admin.status);
                        return (
                          <tr key={admin.id}>
                            <td>
                              <strong>{admin.fullName}</strong>
                              <div className="sa-cell-meta">{admin.email}</div>
                            </td>
                            <td>{admin.username || "—"}</td>
                            <td>
                              <SetupBadge tone={status.tone === "green" || status.tone === "amber" || status.tone === "red" ? status.tone : "gray"}>
                                {status.label}
                              </SetupBadge>
                            </td>
                            <td>
                              {admin.status === "INVITED" ? (
                                <button
                                  type="button"
                                  className="button secondary small"
                                  disabled={resendId === selectedParty.id}
                                  onClick={() => resendAdmin(selectedParty.id)}
                                >
                                  {resendId === selectedParty.id ? "Sending…" : "Resend setup link"}
                                </button>
                              ) : (
                                "—"
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </DetailSection>
          </>
        ) : null}
      </DetailLayout>
    );
  }

  return (
    <section className="setup-page">
      <div className="setup-heading">
        <h1>Parties</h1>
        <div className="setup-actions">
          <button type="button" className="button secondary" onClick={fetchData} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <Link className="button primary" to="/super-admin/parties/create">
            Add Party
          </Link>
        </div>
      </div>

      <div className="setup-stats">
        <article className="setup-stat">
          <span>Total Parties</span>
          <strong>{parties.length}</strong>
        </article>
        <article className="setup-stat">
          <span>Active Parties</span>
          <strong>{activeParties}</strong>
        </article>
        <article className="setup-stat">
          <span>Party Admins</span>
          <strong>{adminCount}</strong>
        </article>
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
                <th>Election Symbol</th>
                <th>Status</th>
                <th>Party Admins</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {!loading && pageItems.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <EmptyState title="No matching parties" body="Add a party or adjust search and filters." />
                  </td>
                </tr>
              ) : null}
              {pageItems.map((party) => {
                const tone = party.status === "ACTIVE" ? "green" : party.status === "SUSPENDED" ? "red" : "gray";
                return (
                  <tr key={party.id}>
                    <td>
                      <strong className="setup-clip" title={party.name}>
                        {party.name}
                      </strong>
                      <span className="setup-meta">
                        {party.code}
                        {party.isSynthetic ? <span className="setup-flag">Demonstration</span> : null}
                      </span>
                    </td>
                    <td>{party.officialSymbol || "—"}</td>
                    <td>
                      <SetupBadge tone={tone}>{setupStatus(party.status).label}</SetupBadge>
                    </td>
                    <td>{partyAdmins(party).length}</td>
                    <td>
                      <div className="setup-row-actions">
                        <button type="button" className="button secondary small" onClick={() => openParty(party)}>
                          View
                        </button>
                        <button type="button" className="button secondary small" onClick={() => openParty(party, true)}>
                          Manage admins
                        </button>
                        <button
                          type="button"
                          className="button secondary small"
                          disabled={busyId === party.id}
                          onClick={() => handleToggleStatus(party.id, party.status)}
                        >
                          {busyId === party.id ? "Updating…" : party.status === "ACTIVE" ? "Suspend" : "Activate"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <SetupPager page={page} pages={totalPages} total={list.length} onPage={setPage} />
      </section>
    </section>
  );
}
