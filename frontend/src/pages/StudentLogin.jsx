import { useState } from "react";
import apiClient from "../services/apiClient";
import { useNavigate } from "react-router-dom";
import PageTransition from "../components/PageTransition";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { getCycleName } from "../utils/cycleLabels";

export default function StudentLogin() {
  const [usn, setUsn] = useState("");
  const [session_id, setSessionId] = useState("");
  const [error, setError] = useState("");
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const navigate = useNavigate();
  const { login } = useAuth();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setIsLoggingIn(true);

    const cleanUsn = usn.trim().toUpperCase();
    const cleanSessionId = session_id.trim();

    try {
      const res = await apiClient.post(
        "/auth/student-login",
        { usn: cleanUsn, session_id: cleanSessionId },
        { withCredentials: true }
      );

      if (res.data.success) {
        if (res.data.session?.is_already_done) {
          const cyc = res.data.session.current_cycle || 1;
          const tot = res.data.session.total_cycles || 4;
          setError(`You have already submitted your feedback evaluation for Cycle ${cyc} (${getCycleName(cyc, tot)}).`);
          return;
        }

        // Dual-Layer Auth: Store token in sessionStorage for iOS / Safari ITP resilience
        if (res.data.token) {
          sessionStorage.setItem('student_auth_token', res.data.token);
        }
        sessionStorage.removeItem('feedback_student_seed');
        sessionStorage.removeItem('feedback_anonymity_acknowledged');
        sessionStorage.setItem('student_usn', cleanUsn);
        sessionStorage.setItem('active_feedback_session_id', cleanSessionId);
        if (res.data.session?.current_cycle) {
          sessionStorage.setItem('session_current_cycle', res.data.session.current_cycle);
        }
        if (res.data.session?.total_cycles) {
          sessionStorage.setItem('session_total_cycles', res.data.session.total_cycles);
        }

        // Synchronously establish AuthContext state so ProtectedRoute never sees user == null
        if (typeof login === 'function') {
          login({
            role: 'student',
            usn: cleanUsn,
            name: res.data.student?.name || cleanUsn,
            dept_id: res.data.student?.dept_id,
            session_id: cleanSessionId,
            sem: res.data.session?.sem,
            section: res.data.session?.section
          });
        }

        navigate("/feedback", { state: { session_id: cleanSessionId, usn: cleanUsn } });
      } else {
        setError(res.data.message || "Invalid credentials");
      }
    } catch (err) {
      if (err.response?.status === 409 && err.response?.data?.code === 'CYCLE_ALREADY_SUBMITTED') {
        const cyc = err.response.data.current_cycle || 1;
        const tot = err.response.data.total_cycles || 4;
        setError(`You have already submitted your feedback evaluation for Cycle ${cyc} (${getCycleName(cyc, tot)}).`);
      } else if (err.response?.status === 429) {
        setError(err.response.data?.message || "Too many failed login attempts for this student ID. Please wait 15 minutes before trying again.");
      } else if (err.response?.data?.message) {
        setError(err.response.data.message);
      } else {
        setError("Network error - unable to connect to server");
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  return (
    <PageTransition>
      <div className="flex-center container flex-col" style={{ minHeight: "100vh", height: "auto", padding: "24px 16px" }}>
        <div className="login-split-card theme-student">
          <div className="login-left-panel">
            {/* Student/Graduation Cap SVG */}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 10v6M2 10l10-5 10 5-10 5z"/>
              <path d="M6 12v5c3 3 9 3 12 0v-5"/>
            </svg>
          </div>
          
          <div className="login-right-panel">
            <div className="login-header">
              <div className="login-icon-badge">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 14c4 0 7-3 7-7s-3-7-7-7-7 3-7 7 3 7 7 7z"/>
                  <path d="M3 21v-2a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v2"/>
                </svg>
              </div>
              <h2>Student Login</h2>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="login-form-group">
                <label className="field-label">USN / Register Number</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Enter your USN"
                  value={usn}
                  onChange={(e) => setUsn(e.target.value)}
                  required
                />
              </div>

              <div className="login-form-group">
                <label className="field-label">Session ID</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Enter session ID"
                  value={session_id}
                  onChange={(e) => setSessionId(e.target.value)}
                  required
                />
              </div>

              {error && <p style={{ color: "var(--danger)", margin: "12px 0", fontWeight: "500", fontSize: "14px" }}>{error}</p>}
              
              <button type="submit" className="btn btn-primary" style={{ width: "100%" }} disabled={isLoggingIn}>
                {isLoggingIn ? "Signing In..." : "Sign In"}
              </button>
            </form>

            <a href="#" className="login-back-link" onClick={(e) => { e.preventDefault(); navigate("/"); }} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "6px" }}>
              <ArrowLeft size={16} /> Back to Portal
            </a>
          </div>
        </div>
      </div>
    </PageTransition>
  );
}
