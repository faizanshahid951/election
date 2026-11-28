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

type AdminRow = PartyAdminUser & {
  organization?: { id: string; code: string; name: string; officialSymbol?: string | null; status: string };
};

const PAGE_SIZE = 20;

function setupStatus(status: string) {
  if (status === "INVITED") return { label: "Pending setup", tone: "amber" };
  if (status === "ACTIVE") return { label: "Active", tone: "green" };
  if (status === "SUSPENDED") return { label: "Suspended", tone: "red" };
  if (status === "DEACTIVATED") return { label: "Deactivated", tone: "red" };
  return { label: (status || "").replace(/_/g, " "), tone: "gray" };
}

interface SuperAdminPortalProps {
  notify: (msg: string) => void;
  mode?: "parties" | "party-admins" | "create-party";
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
  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resendId, setResendId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [selectedParty, setSelectedParty] = useState<PartyRow | null>(null);
  const [selectedAdmin, setSelectedAdmin] = useState<AdminRow | null>(null);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [orgs, adminRows] = await Promise.all([
        api.get("/admin/parties"),
        api.get("/admin/party-admins").catch(() => []),
      ]);
      setParties(Array.isArray(orgs) ? orgs : []);
      setAdmins(Array.isArray(adminRows) ? adminRows : []);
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
    if (!selectedUserId || !admins.length) return;
    const match = admins.find((row) => row.id === selectedUserId);
    if (match) setSelectedAdmin(match);
  }, [selectedUserId, admins]);

  const filteredParties = useMemo(() => {
    const q = search.trim().toLowerCase();
    return parties.filter((p) => {
      if (statusFilter && p.status !== statusFilter) return false;
      if (!q) return true;
      return [p.code, p.name, p.officialSymbol, p.partyAdmin?.email, p.partyAdmin?.fullName]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [parties, search, statusFilter]);

  const filteredAdmins = useMemo(() => {
    const q = search.trim().toLowerCase();
    return admins.filter((row) => {
      if (statusFilter && row.status !== statusFilter) return false;
      if (!q) return true;
      return [row.fullName, row.username, row.email, row.organization?.code, row.organization?.name]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [admins, search, statusFilter]);

  const list = mode === "party-admins" ? filteredAdmins : filteredParties;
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
          <h2>{mode === "party-admins" ? "Party Admin directory" : "Parties directory"}</h2>
          <p>
            {mode === "party-admins"
              ? "Party Admin accounts across organizations. Status is account setup, not election result."
              : "Provision political parties. The first Party Admin receives emailed credentials."}
          </p>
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
          <strong>{admins.length}</strong>
        </article>
      </div>

      <div className="sa-tabs" role="tablist">
        <Link role="tab" aria-selected={mode === "parties"} className={mode === "parties" ? "active" : ""} to="/super-admin/parties">
          Parties
        </Link>
        <Link
          role="tab"
          aria-selected={mode === "party-admins"}
          className={mode === "party-admins" ? "active" : ""}
          to="/super-admin/party-admins"
        >
          Party admins
        </Link>
      </div>

      <div className="ops-panel-head">
        <h2>{mode === "party-admins" ? "Party Admins" : "Parties"}</h2>
        <div className="ops-search">
          <input
            aria-label={mode === "party-admins" ? "Search party admins" : "Search parties"}
            placeholder={mode === "party-admins" ? "Search name, username, or party" : "Search code, name, or admin"}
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
          {mode === "party-admins" ? (
            <>
              <option value="INVITED">Pending setup</option>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
            </>
          ) : (
            <>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="DEACTIVATED">Deactivated</option>
            </>
          )}
        </select>
      </div>

      {loading ? <p role="status">Loading records…</p> : null}

      {mode === "parties" && (
        <div className="ops-table-wrap sa-table-wrap">
          <table className="ops-table sa-table">
            <thead>
              <tr>
                <th>Party</th>
                <th>Symbol</th>
                <th>Status</th>
                <th>Candidates</th>
                <th>Submissions</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {!loading && pageItems.length === 0 && (
                <tr>
                  <td colSpan={6}>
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

      {mode === "party-admins" && (
        <div className="ops-table-wrap sa-table-wrap">
          <table className="ops-table sa-table">
            <thead>
              <tr>
                <th>Admin</th>
                <th>Username</th>
                <th>Party</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {!loading && pageItems.length === 0 && (
                <tr>
                  <td colSpan={5}>
                    <EmptyState title="No matching Party Admins" body="Add a party to provision the first admin." />
                  </td>
                </tr>
              )}
              {(pageItems as AdminRow[]).map((row) => {
                const status = setupStatus(row.status);
                return (
                  <tr
                    key={row.id}
                    className={selectedAdmin?.id === row.id ? "is-selected" : undefined}
                    onClick={() => {
                      setSelectedAdmin(row);
                      navigate(`/super-admin/party-admins/${row.id}`);
                    }}
                    style={{ cursor: "pointer" }}
                  >
                    <td>
                      <strong>{row.fullName}</strong>
                      <div className="sa-cell-meta">{row.email}</div>
                    </td>
                    <td>{row.username || "—"}</td>
                    <td>
                      {row.organization ? `${row.organization.code} · ${row.organization.name}` : "—"}
                    </td>
                    <td>
                      <span className={`ops-badge ${status.tone}`}>{status.label}</span>
                    </td>
                    <td>
                      {row.status === "INVITED" && row.organization?.id ? (
                        <button
                          type="button"
                          className="button secondary small"
                          disabled={resendId === row.organization.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            resendAdmin(row.organization!.id);
                          }}
                        >
                          {resendId === row.organization.id ? "Sending…" : "Resend credentials"}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {mode === "parties" && selectedParty && (
        <div className="ops-panel">
          <div className="ops-panel-head">
            <h2>{selectedParty.code}</h2>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setSelectedParty(null);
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
              <dt>Status</dt>
              <dd>{selectedParty.status}</dd>
            </div>
            <div>
              <dt>Primary admin</dt>
              <dd>
                {selectedParty.partyAdmin
                  ? `${selectedParty.partyAdmin.fullName} · ${selectedParty.partyAdmin.email} · ${setupStatus(selectedParty.partyAdmin.status).label}`
                  : "—"}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {mode === "party-admins" && selectedAdmin && (
        <div className="ops-panel">
          <div className="ops-panel-head">
            <h2>{selectedAdmin.fullName}</h2>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setSelectedAdmin(null);
                navigate("/super-admin/party-admins");
              }}
            >
              Close
            </button>
          </div>
          <dl>
            <div>
              <dt>Username</dt>
              <dd>{selectedAdmin.username || "—"}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{selectedAdmin.email}</dd>
            </div>
            <div>
              <dt>Account setup</dt>
              <dd>{setupStatus(selectedAdmin.status).label}</dd>
            </div>
            <div>
              <dt>Party</dt>
              <dd>
                {selectedAdmin.organization
                  ? `${selectedAdmin.organization.code} · ${selectedAdmin.organization.name}`
                  : "—"}
              </dd>
            </div>
          </dl>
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
