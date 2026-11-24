import { useState, useEffect } from "react";
import { api, authStorage } from "./api";

interface PartyAdminPortalProps {
  notify: (msg: string) => void;
}

export function PartyAdminPortal({ notify }: PartyAdminPortalProps) {
  const [pendingRequests, setPendingRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const user = authStorage.getUser();

  const fetchPending = async () => {
    try {
      setLoading(true);
      const res = await api.get("/party/candidates/pending");
      setPendingRequests(res);
    } catch (err: any) {
      notify(err.message || "Failed to load pending candidates");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPending();
  }, []);

  const handleApprove = async (requestId: string) => {
    try {
      // In development, approve against available contest
      const res = await api.post(`/party/candidates/${requestId}/approve`, {
        contestId: "any",
        electoralSymbol: "Kite",
      });
      notify(res.message);
      fetchPending();
    } catch (err: any) {
      notify(err.message || "Failed to approve candidate");
    }
  };

  const handleReject = async (requestId: string) => {
    try {
      const res = await api.post(`/party/candidates/${requestId}/reject`, {
        rejectionReason: "Incomplete documentation or unverified affiliation.",
      });
      notify(res.message);
      fetchPending();
    } catch (err: any) {
      notify(err.message || "Failed to reject candidate");
    }
  };

  return (
    <section className="ops-panel" style={{ marginTop: "1.5rem" }}>
      <div className="ops-panel-head">
        <div>
          <h2>Candidate Endorsement Applications</h2>
          <p>Review candidate applications requesting {user?.organizationName || "Party"} nomination.</p>
        </div>
        <button className="button secondary" onClick={fetchPending} disabled={loading}>
          {loading ? "Refreshing..." : "Refresh applications"}
        </button>
      </div>

      <div className="candidate-directory">
        {pendingRequests.length === 0 ? (
          <div style={{ padding: "2rem", textAlign: "center", color: "#9CA3AF" }}>
            No pending candidate registration applications for this party.
          </div>
        ) : (
          pendingRequests.map((req) => (
            <article key={req.id}>
              <div className="candidate-card-head">
                <div className="candidate-photo small">
                  {req.fullName.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <h3>{req.fullName}</h3>
                  <p>Constituency requested: <strong>{req.requestedConstituencyCode}</strong></p>
                </div>
              </div>
              <dl style={{ padding: "0 1.25rem 1rem", fontSize: "0.85rem", color: "#9CA3AF" }}>
                <div>
                  <dt style={{ color: "#6B7280" }}>Contact</dt>
                  <dd style={{ color: "#F3F4F6" }}>{req.email} · {req.phone}</dd>
                </div>
                <div style={{ marginTop: "0.5rem" }}>
                  <dt style={{ color: "#6B7280" }}>Submitted</dt>
                  <dd style={{ color: "#F3F4F6" }}>{new Date(req.createdAt).toLocaleString()}</dd>
                </div>
              </dl>
              <div style={{ padding: "0.75rem 1.25rem", borderTop: "1px solid rgba(255,255,255,0.06)", display: "flex", gap: "0.5rem", justifyContent: "flex-end" }}>
                <button
                  className="button secondary"
                  style={{ fontSize: "0.8rem", padding: "0.35rem 0.75rem" }}
                  onClick={() => handleReject(req.id)}
                >
                  Reject
                </button>
                <button
                  className="button primary"
                  style={{ fontSize: "0.8rem", padding: "0.35rem 0.75rem" }}
                  onClick={() => handleApprove(req.id)}
                >
                  Approve Nomination
                </button>
              </div>
            </article>
          ))
        )}
      </div>
    </section>
  );
}
