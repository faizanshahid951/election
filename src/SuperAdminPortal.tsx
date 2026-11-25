import { useState, useEffect } from "react";
import { api } from "./api";
import { PartyAdminRequests } from "./PartyAdminRequests";

interface SuperAdminPortalProps {
  notify: (msg: string) => void;
}

export function SuperAdminPortal({ notify }: SuperAdminPortalProps) {
  const [parties, setParties] = useState<any[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [loading, setLoading] = useState(false);

  // Form states
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");

  const fetchParties = async () => {
    try {
      setLoading(true);
      const res = await api.get("/admin/parties");
      setParties(res);
    } catch (err: any) {
      notify(err.message || "Failed to load parties");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchParties();
  }, []);

  const handleCreateParty = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      const res = await api.post("/admin/parties", {
        code,
        name,
        officialSymbol: symbol || undefined,
        adminFullName: adminName,
        adminEmail,
        adminPassword,
      });
      notify(res.message);
      setShowModal(false);
      setCode("");
      setName("");
      setAdminName("");
      setAdminEmail("");
      setAdminPassword("");
      fetchParties();
    } catch (err: any) {
      notify(err.message || "Failed to create party");
    } finally {
      setLoading(false);
    }
  };

  const handleToggleStatus = async (partyId: string, currentStatus: string) => {
    try {
      const nextStatus = currentStatus === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
      const res = await api.patch(`/admin/parties/${partyId}/status`, {
        status: nextStatus,
      });
      notify(res.message);
      fetchParties();
    } catch (err: any) {
      notify(err.message || "Failed to update status");
    }
  };

  return (
    <>
    <PartyAdminRequests notify={notify} />
    <section className="ops-panel" style={{ marginTop: "1.5rem" }}>
      <div className="ops-panel-head">
        <div>
          <h2>Political Parties & Tenant Organizations</h2>
          <p>Super Administrator platform authority: Provision parties and manage tenant status.</p>
        </div>
        <button className="button primary" onClick={() => setShowModal(true)}>
          + Provision New Party
        </button>
      </div>

      <div className="ops-table-wrap">
        <table className="ops-table">
          <thead>
            <tr>
              <th>Party Code</th>
              <th>Organization Name</th>
              <th>Symbol</th>
              <th>Status</th>
              <th>Candidates</th>
              <th>Submissions</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {parties.map((p) => (
              <tr key={p.id}>
                <td><strong>{p.code}</strong></td>
                <td>{p.name} {p.isSynthetic && <span style={{ fontSize: "0.75rem", color: "#F59E0B" }}>(Synthetic Demo)</span>}</td>
                <td>{p.officialSymbol || "—"}</td>
                <td>
                  <span className={`badge ${p.status === "ACTIVE" ? "badge-green" : "badge-red"}`}>
                    {p.status}
                  </span>
                </td>
                <td>{p._count?.candidates || 0}</td>
                <td>{p._count?.resultSubmissions || 0}</td>
                <td>
                  <button
                    className="button secondary"
                    style={{ fontSize: "0.75rem", padding: "0.25rem 0.6rem" }}
                    onClick={() => handleToggleStatus(p.id, p.status)}
                  >
                    {p.status === "ACTIVE" ? "Suspend" : "Activate"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showModal && (
        <div className="wizard-layer">
          <div className="wizard-scrim" onClick={() => setShowModal(false)} />
          <div className="appointment-wizard" style={{ maxWidth: "520px" }}>
            <header>
              <div>
                <span>Platform Governance</span>
                <h2>Provision Political Party</h2>
              </div>
              <button className="icon-square" onClick={() => setShowModal(false)}>✕</button>
            </header>
            <form onSubmit={handleCreateParty} style={{ padding: "1.5rem" }}>
              <div className="form-grid">
                <label>
                  <span>Party Code (e.g. PRP)</span>
                  <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="PTI, PMLN, PPP" />
                </label>
                <label>
                  <span>Organization Name</span>
                  <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Full party name" />
                </label>
                <label className="full">
                  <span>Official Symbol</span>
                  <input value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="Bat, Tiger, Arrow, Lantern" />
                </label>
              </div>

              <div style={{ marginTop: "1rem", borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: "1rem" }}>
                <h4 style={{ margin: "0 0 0.75rem", color: "#F3F4F6", fontSize: "0.9rem" }}>Initial Party Admin Account</h4>
                <div className="form-grid">
                  <label className="full">
                    <span>Admin Full Name</span>
                    <input required value={adminName} onChange={(e) => setAdminName(e.target.value)} placeholder="Tariq Mehmood" />
                  </label>
                  <label>
                    <span>Admin Email</span>
                    <input type="email" required value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="admin@party.pk" />
                  </label>
                  <label>
                    <span>Admin Password</span>
                    <input type="password" required minLength={8} value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} />
                  </label>
                </div>
              </div>

              <div style={{ marginTop: "1.5rem", display: "flex", justifyContent: "flex-end", gap: "0.75rem" }}>
                <button type="button" className="button secondary" onClick={() => setShowModal(false)}>Cancel</button>
                <button type="submit" className="button primary" disabled={loading}>
                  {loading ? "Provisioning..." : "Create Party & Admin"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
    </>
  );
}
