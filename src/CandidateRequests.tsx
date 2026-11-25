import { useEffect, useState } from "react";
import { api } from "./api";

interface ContestOption {
  id: string;
  title: string;
}

interface CandidateRequest {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  requestedConstituencyCode: string;
  displayStatus: string;
  createdAt: string;
  organization?: { name: string; code: string };
  contests: ContestOption[];
}

export function CandidateRequests({ notify }: { notify: (msg: string) => void }) {
  const [requests, setRequests] = useState<CandidateRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [contestByRequest, setContestByRequest] = useState<Record<string, string>>({});
  const [rejectReason, setRejectReason] = useState<Record<string, string>>({});

  const load = async () => {
    try {
      setLoading(true);
      const rows = await api.get("/admin/candidate-requests");
      setRequests(rows);
      setContestByRequest((previous) => {
        const next = { ...previous };
        for (const row of rows as CandidateRequest[]) {
          if (!next[row.id] && row.contests[0]) next[row.id] = row.contests[0].id;
        }
        return next;
      });
    } catch (err: any) {
      notify(err.message || "Failed to load candidate requests");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const approve = async (request: CandidateRequest) => {
    const contestId = contestByRequest[request.id] || request.contests[0]?.id;
    if (!contestId) {
      notify("Select an eligible contest before approval.");
      return;
    }
    try {
      const res = await api.post(`/admin/candidate-requests/${request.id}/approve`, { contestId });
      notify(res.message);
      load();
    } catch (err: any) {
      notify(err.message || "Approval failed");
    }
  };

  const reject = async (request: CandidateRequest) => {
    const rejectionReason = (rejectReason[request.id] || "").trim();
    if (!rejectionReason) {
      notify("Enter a rejection reason.");
      return;
    }
    try {
      const res = await api.post(`/admin/candidate-requests/${request.id}/reject`, { rejectionReason });
      notify(res.message);
      load();
    } catch (err: any) {
      notify(err.message || "Rejection failed");
    }
  };

  return (
    <section className="ops-panel" style={{ marginTop: "1.5rem" }}>
      <div className="ops-panel-head">
        <div>
          <h2>Candidate Requests</h2>
          <p>Super Admin review of pending candidate registrations. Approval activates the Candidate account for the authorized party and constituency.</p>
        </div>
        <button className="button secondary" onClick={load} disabled={loading}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>
      <div className="ops-table-wrap">
        <table className="ops-table">
          <thead>
            <tr>
              <th>Applicant</th>
              <th>Party</th>
              <th>Constituency</th>
              <th>Status</th>
              <th>Contest</th>
              <th>Decision</th>
            </tr>
          </thead>
          <tbody>
            {requests.length === 0 && (
              <tr>
                <td colSpan={6}>{loading ? "Loading requests…" : "No pending candidate requests."}</td>
              </tr>
            )}
            {requests.map((request) => (
              <tr key={request.id}>
                <td>
                  <strong>{request.fullName}</strong>
                  <div style={{ fontSize: "0.8rem" }}>{request.email}</div>
                  <div style={{ fontSize: "0.8rem" }}>{request.phone}</div>
                </td>
                <td>{request.organization ? `${request.organization.name} (${request.organization.code})` : "—"}</td>
                <td>{request.requestedConstituencyCode}</td>
                <td>
                  <span className="badge badge-amber">{request.displayStatus}</span>
                </td>
                <td>
                  <select
                    value={contestByRequest[request.id] || request.contests[0]?.id || ""}
                    onChange={(e) => setContestByRequest((prev) => ({ ...prev, [request.id]: e.target.value }))}
                  >
                    <option value="">Select contest</option>
                    {request.contests.map((contest) => (
                      <option key={contest.id} value={contest.id}>
                        {contest.title}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                    <button className="button primary" type="button" onClick={() => approve(request)}>
                      Approve
                    </button>
                    <input
                      placeholder="Rejection reason"
                      value={rejectReason[request.id] || ""}
                      onChange={(e) => setRejectReason((prev) => ({ ...prev, [request.id]: e.target.value }))}
                    />
                    <button className="button secondary" type="button" onClick={() => reject(request)}>
                      Reject
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
