import { useState, useEffect } from "react";
import { api, authStorage } from "./api";

interface CandidatePortalProps {
  notify: (msg: string) => void;
}

export function CandidatePortal({ notify }: CandidatePortalProps) {
  const [stationId, setStationId] = useState("");
  const [contestId, setContestId] = useState("");
  const [emailOrPhone, setEmailOrPhone] = useState("");
  const [generatedInvite, setGeneratedInvite] = useState<any | null>(null);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  const user = authStorage.getUser();

  const fetchAssignments = async () => {
    try {
      setLoading(true);
      const res = await api.get("/agents/assignments");
      setAssignments(res);
    } catch (err: any) {
      // Graceful fallback
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAssignments();
    if (user?.candidateProfile?.assignedContestId) {
      setContestId(user.candidateProfile.assignedContestId);
    }
  }, []);

  const handleInviteAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      const res = await api.post("/agents/invite", {
        emailOrPhone,
        pollingStationId: stationId || "default-station",
        contestId: contestId || user?.candidateProfile?.assignedContestId || "default-contest",
      });
      notify(res.message);
      setGeneratedInvite(res);
      setEmailOrPhone("");
      fetchAssignments();
    } catch (err: any) {
      notify(err.message || "Failed to issue agent invitation");
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="ops-panel" style={{ marginTop: "1.5rem" }}>
      <div className="ops-panel-head">
        <div>
          <h2>Candidate Operational Command</h2>
          <p>
            Candidate: <strong>{user?.fullName}</strong> · Contest: {user?.candidateProfile?.assignedContestId ? "Assigned" : "General Contest"}
          </p>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1.5rem", padding: "1.25rem" }}>
        {/* Agent Invitation Form */}
        <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: "10px", padding: "1.25rem" }}>
          <h3 style={{ margin: "0 0 0.5rem", color: "#F3F4F6", fontSize: "1rem" }}>Invite Polling Agent</h3>
          <p style={{ margin: "0 0 1rem", color: "#9CA3AF", fontSize: "0.85rem" }}>
            Generate a secure, single-use, 48-hour expiring invitation token for your assigned contest station.
          </p>
          <form onSubmit={handleInviteAgent}>
            <label style={{ display: "block", marginBottom: "0.75rem" }}>
              <span style={{ display: "block", fontSize: "0.8rem", color: "#9CA3AF", marginBottom: "0.25rem" }}>Agent Email or Phone</span>
              <input
                required
                value={emailOrPhone}
                onChange={(e) => setEmailOrPhone(e.target.value)}
                placeholder="agent@polling.pk or 03001234567"
                style={{ width: "100%", padding: "0.5rem 0.75rem", background: "#111827", border: "1px solid #374151", borderRadius: "6px", color: "#fff" }}
              />
            </label>
            <label style={{ display: "block", marginBottom: "0.75rem" }}>
              <span style={{ display: "block", fontSize: "0.8rem", color: "#9CA3AF", marginBottom: "0.25rem" }}>Polling Station ID / Code</span>
              <input
                value={stationId}
                onChange={(e) => setStationId(e.target.value)}
                placeholder="Leave blank for auto-default station"
                style={{ width: "100%", padding: "0.5rem 0.75rem", background: "#111827", border: "1px solid #374151", borderRadius: "6px", color: "#fff" }}
              />
            </label>
            <button className="button primary" style={{ width: "100%", marginTop: "0.5rem" }} disabled={loading}>
              {loading ? "Generating..." : "Generate Invitation Token"}
            </button>
          </form>

          {generatedInvite && (
            <div style={{ marginTop: "1rem", padding: "1rem", background: "rgba(16, 185, 129, 0.1)", border: "1px solid rgba(16, 185, 129, 0.3)", borderRadius: "8px" }}>
              <strong style={{ display: "block", color: "#34D399", fontSize: "0.85rem", marginBottom: "0.25rem" }}>
                ✓ Single-Use Invitation Generated
              </strong>
              <div style={{ fontSize: "0.8rem", color: "#D1D5DB", wordBreak: "break-all" }}>
                Token: <code style={{ color: "#FBBF24" }}>{generatedInvite.invitationToken}</code>
              </div>
              <small style={{ display: "block", color: "#9CA3AF", marginTop: "0.5rem" }}>
                Deliver this token to the agent. It expires on: {new Date(generatedInvite.expiresAt).toLocaleString()}
              </small>
            </div>
          )}
        </div>

        {/* Assigned Agents Roster */}
        <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: "10px", padding: "1.25rem" }}>
          <h3 style={{ margin: "0 0 0.5rem", color: "#F3F4F6", fontSize: "1rem" }}>Station Agents Roster</h3>
          <p style={{ margin: "0 0 1rem", color: "#9CA3AF", fontSize: "0.85rem" }}>
            Activated polling agents assigned to your contest polling stations.
          </p>
          {assignments.length === 0 ? (
            <div style={{ color: "#6B7280", fontSize: "0.85rem", textAlign: "center", padding: "2rem 0" }}>
              No activated polling agents recorded yet.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
              {assignments.map((a) => (
                <div key={a.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0.5rem 0.75rem", background: "#111827", borderRadius: "6px" }}>
                  <div>
                    <strong style={{ display: "block", color: "#F3F4F6", fontSize: "0.85rem" }}>{a.user?.fullName}</strong>
                    <small style={{ color: "#9CA3AF" }}>{a.user?.email || a.user?.phone} · Station {a.pollingStation?.stationNumber}</small>
                  </div>
                  <span className="badge badge-green">ACTIVE</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
