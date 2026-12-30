import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import apiClient from '../services/apiClient';
import { Headphones, X } from 'lucide-react';
import { FACULTY_PORTAL_ENABLED } from '../config/features';
import './HomePortal.css';

export default function HomePortal() {
  const navigate = useNavigate();

  // Registration Modal State (kept for functionality)
  const [showRegPopup, setShowRegPopup] = useState(false);
  const [regFormData, setRegFormData] = useState({
    dept_id: "",
    faculty_id: "",
    name: "",
    email: "",
  });
  const [departments, setDepartments] = useState([]);
  const [isRegistering, setIsRegistering] = useState(false);

  useEffect(() => {
    const role = localStorage.getItem("role");
    if (role === "admin") {
      navigate("/admin-dashboard");
    } else if (role === "department") {
      const storedDeptId = localStorage.getItem("dept_id");
      if (storedDeptId) navigate(`/department-dashboard/${storedDeptId}`);
    }
  }, [navigate]);

  // Fetch departments on-demand only when the faculty registration modal opens
  useEffect(() => {
    if (!showRegPopup || departments.length > 0) return undefined;
    let isMounted = true;
    const fetchDepts = async (attempts = 2) => {
      try {
        const res = await apiClient.get("/departments");
        if (isMounted) setDepartments(res.data || []);
      } catch (err) {
        if (attempts > 1) {
          setTimeout(() => fetchDepts(attempts - 1), 2000);
        } else {
          console.warn("Could not load departments (Render cold start):", err?.message);
        }
      }
    };
    fetchDepts();
    return () => { isMounted = false; };
  }, [showRegPopup, departments.length]);

  useEffect(() => {
    if (!showRegPopup) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isRegistering) {
        setShowRegPopup(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showRegPopup, isRegistering]);

  const handleRegChange = (e) => {
    const { name, value } = e.target;
    setRegFormData({
      ...regFormData,
      [name]: name === 'faculty_id' ? value.toUpperCase() : value
    });
  };

  const closeRegModal = () => {
    if (isRegistering) return;
    setShowRegPopup(false);
  };

  const registerFaculty = async (e) => {
    if (e) e.preventDefault();
    if (!regFormData.dept_id || !regFormData.faculty_id.trim() || !regFormData.name.trim() || !regFormData.email.trim()) {
      return toast.error("Please fill in all required fields.");
    }
    try {
      setIsRegistering(true);
      const res = await apiClient.post("/faculty/register", regFormData);

      if (res.data.success) {
        toast.success(res.data.message || "Registered successfully!");
        setRegFormData({ dept_id: "", faculty_id: "", name: "", email: "" });
        setShowRegPopup(false);
      } else {
        toast.error(res.data.message || "Registration failed.");
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Network error");
    } finally {
      setIsRegistering(false);
    }
  };

  return (
    <div className="home-split-container">
      {/* LEFT PANEL HERO */}
      <div className="home-left-panel">
        <div className="home-left-overlay"></div>
        <div className="home-left-content">
          <div className="home-logo-section">
            <img src="/logo.jpeg" alt="MIT Mysore Logo" className="home-logo" />
            <div className="home-logo-text">
              <strong>Maharaja Institute of Technology. Mysore</strong>
              <span>Est. 2007</span>
            </div>
          </div>

          <div className="home-hero-text">
            <h1 style={{ letterSpacing: '-0.5px' }}>MITM ABHIPRAYA<br /><span style={{ fontSize: '0.75em', fontWeight: 600, opacity: 0.92, display: 'block', marginTop: '6px' }}>Faculty Feedback & Course Evaluation Portal</span></h1>
            <p>Your authentic voice shapes institutional academic excellence.</p>
          </div>

          <div className="home-quote-box">
            <div className="home-quote-icon">“</div>
            <p>Excellence in education is built on continuous insight and improvement.</p>
            <div className="home-quote-icon home-quote-icon-close">”</div>
          </div>
        </div>
      </div>

      {/* RIGHT PANEL LOGIN OPTIONS */}
      <div className="home-right-panel">


        <div className={`home-portal-grid${FACULTY_PORTAL_ENABLED ? '' : ' portal-grid-3'}`}>
          {/* Administrator Card */}
          <div className="home-portal-card portal-admin">
            <div className="portal-icon-wrapper">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="18" cy="15" r="3" />
                <circle cx="9" cy="7" r="4" />
                <path d="M10 15H6a4 4 0 0 0-4 4v2" />
                <path d="m21.7 16.4-.9-.3" />
                <path d="m15.2 13.9-.9-.3" />
                <path d="m16.6 18.7.3-.9" />
                <path d="m19.1 12.2.3-.9" />
                <path d="m19.6 18.7-.4-1" />
                <path d="m16.8 12.3-.4-1" />
                <path d="m14.3 16.6 1-.4" />
                <path d="m20.7 13.8 1-.4" />
              </svg>
            </div>
            <h3>Administrator</h3>
            <p>Manage system settings, users and overall platform.</p>
            <button className="portal-btn" onClick={() => navigate('/admin-login')}>
              Login as Admin <span>→</span>
            </button>
          </div>

          {/* Department Card */}
          <div className="home-portal-card portal-dept">
            <div className="portal-icon-wrapper">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
                <path d="M9 22v-4h6v4" />
                <path d="M8 6h.01" />
                <path d="M16 6h.01" />
                <path d="M12 6h.01" />
                <path d="M12 10h.01" />
                <path d="M12 14h.01" />
                <path d="M16 10h.01" />
                <path d="M16 14h.01" />
                <path d="M8 10h.01" />
                <path d="M8 14h.01" />
              </svg>
            </div>
            <h3>Department</h3>
            <p>Create sessions, manage subjects and students.</p>
            <button className="portal-btn" onClick={() => navigate('/department-login')}>
              Login as Department <span>→</span>
            </button>
          </div>

          {/* Faculty Card (Reversible via VITE_ENABLE_FACULTY_PORTAL) */}
          {FACULTY_PORTAL_ENABLED && (
            <div className="home-portal-card portal-faculty">
              <div className="portal-icon-wrapper">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 3h20" />
                  <path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3" />
                  <path d="m7 21 5-5 5 5" />
                </svg>
              </div>
              <h3>Faculty</h3>
              <p>View feedback analytics and student responses.</p>
              <button className="portal-btn" onClick={() => navigate('/faculty-login')}>
                Login as Faculty <span>→</span>
              </button>
            </div>
          )}

          {/* Student Card */}
          <div className="home-portal-card portal-student">
            <div className="portal-icon-wrapper">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
                <path d="M6 12v5c3 3 9 3 12 0v-5" />
              </svg>
            </div>
            <h3>Student</h3>
            <p>Submit feedback for your courses and faculty.</p>
            <button className="portal-btn" onClick={() => navigate('/student-login')}>
              Login as Student <span>→</span>
            </button>
          </div>
        </div>

        <div style={{ marginTop: "48px", color: "var(--text-secondary)", fontSize: "13px", textAlign: "center" }}>
          Designed and Developed by Suhas J. Sagar | Department of CSE
        </div>

        <div className="home-footer" style={{ marginTop: "16px", display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <Headphones size={15} style={{ color: "var(--text-secondary)" }} />
          <span>Need help? <a href="mailto:feedback.mitmysore@gmail.com" style={{ color: "var(--primary)", textDecoration: "none" }}>Contact System Administrator</a></span>
          <span style={{ margin: "0 10px", color: "var(--border-color)" }}>|</span>
          <span onClick={() => setShowRegPopup(true)} style={{ color: "var(--primary)", cursor: "pointer", fontWeight: 500 }}>
            New Faculty Registration
          </span>
        </div>
      </div>

      {/* Registration Modal Popup (Simple & Clean) */}
      {showRegPopup && (
        <div
          className="glass-modal-overlay faculty-reg-overlay"
          onClick={closeRegModal}
          role="dialog"
          aria-modal="true"
          aria-labelledby="faculty-reg-title"
        >
          <div className="glass-modal faculty-reg-modal" onClick={(e) => e.stopPropagation()}>
            <div className="faculty-reg-header">
              <div>
                <h2 id="faculty-reg-title" className="faculty-reg-title">New Faculty Registration</h2>
                <p className="faculty-reg-subtitle">Sent to your department for approval</p>
              </div>
              <button
                type="button"
                className="faculty-reg-close"
                onClick={closeRegModal}
                aria-label="Close registration modal"
                disabled={isRegistering}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={registerFaculty} className="faculty-reg-form">
              <div className="faculty-reg-field">
                <label className="faculty-reg-label" htmlFor="reg-dept">Department</label>
                <select
                  id="reg-dept"
                  name="dept_id"
                  onChange={handleRegChange}
                  value={regFormData.dept_id}
                  className="faculty-reg-input"
                  required
                >
                  <option value="">Select Department</option>
                  {departments.map(d => (
                    <option key={d.dept_id} value={d.dept_id}>
                      {d.dept_name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="faculty-reg-field">
                <label className="faculty-reg-label" htmlFor="reg-fid">Faculty ID</label>
                <input
                  id="reg-fid"
                  type="text"
                  name="faculty_id"
                  placeholder="e.g. FAC104"
                  value={regFormData.faculty_id}
                  onChange={handleRegChange}
                  className="faculty-reg-input"
                  style={{ textTransform: "uppercase" }}
                  required
                />
              </div>

              <div className="faculty-reg-field">
                <label className="faculty-reg-label" htmlFor="reg-name">Full Name</label>
                <input
                  id="reg-name"
                  type="text"
                  name="name"
                  placeholder="Enter full name"
                  value={regFormData.name}
                  onChange={handleRegChange}
                  className="faculty-reg-input"
                  required
                />
              </div>

              <div className="faculty-reg-field">
                <label className="faculty-reg-label" htmlFor="reg-email">Email</label>
                <input
                  id="reg-email"
                  type="email"
                  name="email"
                  placeholder="name@mitmysore.in"
                  value={regFormData.email}
                  onChange={handleRegChange}
                  className="faculty-reg-input"
                  required
                />
              </div>

              <div className="faculty-reg-actions">
                <button
                  type="button"
                  className="faculty-reg-btn-cancel"
                  onClick={closeRegModal}
                  disabled={isRegistering}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="faculty-reg-btn-submit"
                  disabled={isRegistering}
                >
                  {isRegistering ? "Submitting..." : "Register"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
