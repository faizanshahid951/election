import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "./api";
import { EmptyState } from "./ui";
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
    try {
      setBusyId(partyId);
      const nextStatus = currentStatus === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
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

  return (
    <section className="sa-portal ops-panel">
      <div className="sa-portal-head">
        <div>
          <h2>Parties directory</h2>
          <p>Provision political parties and manage the Party Admin accounts associated with each party.</p>
        </div>
        <div className="sa-head-actions">
          <button type="button" className="button secondary" onClick={fetchData} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <Link className="button primary" to="/super-admin/parties/create">
            + Add party
          </Link>
        </div>
      </div>

      <div className="sa-stat-row">
        <article>
          <span>Organizations</span>
          <strong>{parties.length}</strong>
        </article>
        <article>
          <span>Active parties</span>
          <strong>{activeParties}</strong>
        </article>
        <article>
          <span>Party Admins</span>
          <strong>{adminCount}</strong>
        </article>
      </div>

      <div className="ops-panel-head">
        <h2>Parties</h2>
        <div className="ops-search">
          <input
            aria-label="Search parties"
            placeholder="Search code, name, or Party Admin"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>
      <div className="ops-context-bar">
        <select
          aria-label="Filter by status"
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

      {(
        <div className="ops-table-wrap sa-table-wrap">
          <table className="ops-table sa-table">
            <thead>
              <tr>
                <th>Party</th>
                <th>Symbol</th>
                <th>Status</th>
                <th>Party Admins</th>
                <th>Candidates</th>
                <th>Submissions</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {!loading && pageItems.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    <EmptyState title="No matching parties" body="Add a party or adjust search and filters." />
                  </td>
                </tr>
              )}
              {(pageItems as PartyRow[]).map((p) => (
                <tr
                  key={p.id}
                  className={selectedParty?.id === p.id ? "is-selected" : undefined}
                  onClick={() => {
                    setSelectedParty(p);
                    navigate(`/super-admin/parties/${p.id}`);
                  }}
                  style={{ cursor: "pointer" }}
                >
                  <td>
                    <strong>{p.code}</strong>
                    <div className="sa-cell-meta">
                      {p.name}
                      {p.isSynthetic ? " · Synthetic" : ""}
                    </div>
                  </td>
                  <td>{p.officialSymbol || "—"}</td>
                  <td>
                    <span className={`badge ${p.status === "ACTIVE" ? "badge-green" : "badge-red"}`}>{p.status}</span>
                  </td>
                  <td>{partyAdmins(p).length}</td>
                  <td>{p._count?.candidates ?? 0}</td>
                  <td>{p._count?.resultSubmissions ?? 0}</td>
                  <td>
                    <button
                      type="button"
                      className="button secondary small"
                      disabled={busyId === p.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleStatus(p.id, p.status);
                      }}
                    >
                      {busyId === p.id ? "Updating…" : p.status === "ACTIVE" ? "Suspend" : "Activate"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selectedParty && (
        <div className="ops-panel">
          <div className="ops-panel-head">
            <h2>{selectedParty.code}</h2>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setSelectedParty(null);
                setSelectedAdminId(null);
                navigate("/super-admin/parties");
              }}
            >
              Close
            </button>
          </div>
          <dl>
            <div>
              <dt>Name</dt>
              <dd>{selectedParty.name}</dd>
            </div>
            <div>
              <dt>Symbol</dt>
              <dd>{selectedParty.officialSymbol || "—"}</dd>
            </div>
            <div>
              <dt>Party status</dt>
              <dd>{selectedParty.status}</dd>
            </div>
          </dl>
          <h3>Party Admins</h3>
          <div className="ops-table-wrap sa-table-wrap">
            <table className="ops-table sa-table">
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
                      <tr key={admin.id} className={selectedAdminId === admin.id ? "is-selected" : undefined}>
                        <td>
                          <strong>{admin.fullName}</strong>
                          <div className="sa-cell-meta">{admin.email}</div>
                        </td>
                        <td>{admin.username || "—"}</td>
                        <td>
                          <span className={`ops-badge ${status.tone}`}>{status.label}</span>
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
        </div>
      )}

      <div className="ops-panel-head">
        <button type="button" className="button secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
          Previous
        </button>
        <span>
          Page {page} of {totalPages} · {list.length} records
        </span>
        <button
          type="button"
          className="button secondary"
          disabled={page >= totalPages}
          onClick={() => setPage(page + 1)}
        >
          Next
        </button>
      </div>
    </section>
  );
}
