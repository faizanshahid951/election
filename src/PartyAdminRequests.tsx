import { useEffect, useState } from "react";
import { api } from "./api";
import { EmptyState } from "./ui";

interface PartyAdminRequest {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  partyCode: string;
  partyName: string;
  officialSymbol?: string | null;
  notes?: string | null;
  status: string;
  createdAt?: string;
  rejectionReason?: string | null;
  createdOrganization?: { status?: string } | null;
}

export function PartyAdminRequests({ notify }: { notify: (msg: string) => void }) {
  const [requests, setRequests] = useState<PartyAdminRequest[]>([]);
  const [history, setHistory] = useState<PartyAdminRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState<Record<string, string>>({});

  const load = async () => {
    try {
      setLoading(true);
      const [pending, past] = await Promise.all([
        api.get("/admin/party-admin-requests"),
        api.get("/admin/party-admin-requests/history").catch(() => []),
      ]);
      setRequests(pending);
      setHistory(past);
    } catch (err: any) {
      notify(err.message || "Failed to load Party Admin requests");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const approve = async (id: string) => {
    try {
      setBusyId(id);
      const res = await api.post(`/admin/party-admin-requests/${id}/approve`, {});
      notify(res.message);
      await load();
    } catch (err: any) {
      notify(err.message || "Approval failed");
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (id: string) => {
    const rejectionReason = (rejectReason[id] || "").trim();
    if (!rejectionReason) {
      notify("Enter a rejection reason.");
      return;
    }
    try {
      setBusyId(id);
      const res = await api.post(`/admin/party-admin-requests/${id}/reject`, { rejectionReason });
      notify(res.message);
      await load();
    } catch (err: any) {
      notify(err.message || "Rejection failed");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="sa-portal ops-panel">
      <div className="sa-portal-head">
        <div>
          <h2>Party Admin applications</h2>
          <p>Approve to create the party and an ACTIVE admin who can sign in with the password they registered.</p>
        </div>
        <div className="sa-head-actions">
          <button type="button" className="button secondary" onClick={load} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      <div className="ops-table-wrap sa-table-wrap">
        <table className="ops-table sa-table">
          <thead>
            <tr>
              <th>Applicant</th>
              <th>Party</th>
              <th>Requested</th>
              <th>Notes</th>
              <th>Decision</th>
            </tr>
          </thead>
          <tbody>
            {requests.length === 0 && (
              <tr>
                <td colSpan={5}>
                  <EmptyState title={loading ? "Loading" : "No pending requests"} body="New Party Admin applications appear here until Super Admin decides." />
                </td>
              </tr>
            )}
            {requests.map((request) => (
              <tr key={request.id}>
                <td>
                  <strong>{request.fullName}</strong>
                  <div className="sa-cell-meta">{request.email}</div>
                  {request.phone ? <div className="sa-cell-meta">{request.phone}</div> : null}
                </td>
                <td>
                  <strong>{request.partyCode}</strong>
                  <div className="sa-cell-meta">{request.partyName}</div>
                </td>
                <td>{request.createdAt ? new Date(request.createdAt).toLocaleString() : "—"}</td>
                <td>{request.notes || "—"}</td>
                <td>
                  <div className="sa-decision">
                    <button type="button" className="button primary small" disabled={busyId === request.id} onClick={() => approve(request.id)}>
                      {busyId === request.id ? "Working…" : "Approve"}
                    </button>
                    <input
                      className="sa-reject-input"
                      placeholder="Rejection reason"
                      value={rejectReason[request.id] || ""}
                      onChange={(e) => setRejectReason((prev) => ({ ...prev, [request.id]: e.target.value }))}
                    />
                    <button type="button" className="button secondary small" disabled={busyId === request.id} onClick={() => reject(request.id)}>
                      Reject
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="sa-section-title">
        <h3>History</h3>
      </div>
      <div className="ops-table-wrap sa-table-wrap">
        <table className="ops-table sa-table">
          <thead>
            <tr>
              <th>Applicant</th>
              <th>Party</th>
              <th>Status</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {history.length === 0 && (
              <tr>
                <td colSpan={4}>
                  <EmptyState title="No history yet" body="Approved and rejected applications are listed here." />
                </td>
              </tr>
            )}
            {history.map((row) => (
              <tr key={row.id}>
                <td>
                  {row.fullName}
                  <div className="sa-cell-meta">{row.email}</div>
                </td>
                <td>{row.partyName} ({row.partyCode})</td>
                <td>
                  <span className={`badge ${row.status === "APPROVED" ? "badge-green" : "badge-red"}`}>{row.status}</span>
                </td>
                <td>{row.createdOrganization?.status || row.rejectionReason || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
