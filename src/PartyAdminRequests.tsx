import { useEffect, useState } from "react";
import { api } from "./api";
import { EmptyState, PageHeader } from "./ui";

interface PartyAdminRequest {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  partyCode: string;
  partyName: string;
  officialSymbol?: string | null;
  notes?: string | null;
  status: string;
}

export function PartyAdminRequests({ notify }: { notify: (msg: string) => void }) {
  const [requests, setRequests] = useState<PartyAdminRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [rejectReason, setRejectReason] = useState<Record<string, string>>({});
  const [lastToken, setLastToken] = useState<string>("");
  const [history, setHistory] = useState<any[]>([]);

  const load = async () => {
    try {
      setLoading(true);
      setRequests(await api.get("/admin/party-admin-requests"));
      setHistory(await api.get("/admin/party-admin-requests/history").catch(() => []));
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
      const res = await api.post(`/admin/party-admin-requests/${id}/approve`, {});
      setLastToken(res.activationUrl || res.invitationToken || "");
      notify(res.message);
      load();
    } catch (err: any) {
      notify(err.message || "Approval failed");
    }
  };

  const reject = async (id: string) => {
    const rejectionReason = (rejectReason[id] || "").trim();
    if (!rejectionReason) {
      notify("Enter a rejection reason.");
      return;
    }
    try {
      const res = await api.post(`/admin/party-admin-requests/${id}/reject`, { rejectionReason });
      notify(res.message);
      load();
    } catch (err: any) {
      notify(err.message || "Rejection failed");
    }
  };

  return (
    <section className="ops-panel" style={{ marginTop: "1.5rem" }}>
      <PageHeader
        title="Party Admin Requests"
        description="Review applicant-driven Party Admin onboarding. Approval creates the party and lets the applicant sign in with the password they registered."
        actions={
          <button className="button secondary" onClick={load} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        }
      />
      {lastToken ? (
        <p className="empty-state" style={{ marginBottom: "1rem" }}>
          Activation token (share once): <code>{lastToken}</code>
        </p>
      ) : null}
      <div className="ops-table-wrap">
        <table className="ops-table">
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
                  <div style={{ fontSize: "0.8rem" }}>{request.email}</div>
                  <div style={{ fontSize: "0.8rem" }}>{request.phone}</div>
                </td>
                <td>
                  {request.partyName} ({request.partyCode})
                </td>
                <td>{new Date((request as any).createdAt).toLocaleString()}</td>
                <td>{request.notes || "—"}</td>
                <td>
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                    <button className="button primary" type="button" onClick={() => approve(request.id)}>
                      Approve
                    </button>
                    <input
                      placeholder="Rejection reason"
                      value={rejectReason[request.id] || ""}
                      onChange={(e) => setRejectReason((prev) => ({ ...prev, [request.id]: e.target.value }))}
                    />
                    <button className="button secondary" type="button" onClick={() => reject(request.id)}>
                      Reject
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 style={{ marginTop: "1.5rem" }}>Approval history</h3>
      <div className="ops-table-wrap">
        <table className="ops-table">
          <thead>
            <tr>
              <th>Applicant</th>
              <th>Party</th>
              <th>Status</th>
              <th>Activation</th>
            </tr>
          </thead>
          <tbody>
            {history.map((row) => (
              <tr key={row.id}>
                <td>{row.fullName}<div style={{ fontSize: "0.8rem" }}>{row.email}</div></td>
                <td>{row.partyName} ({row.partyCode})</td>
                <td>{row.status}</td>
                <td>{row.createdOrganization?.status || row.rejectionReason || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
