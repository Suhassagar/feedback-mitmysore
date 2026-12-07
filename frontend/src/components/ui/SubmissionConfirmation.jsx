import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, ShieldCheck } from "lucide-react";
import PageTransition from "../PageTransition";
import "./SubmissionConfirmation.css";

/**
 * Full-screen institutional confirmation view shown after student feedback submission.
 * Plays the Celestial Crest Seal + Checkmark animation, fills the progress bar, and
 * automatically redirects to the Home Portal upon completion.
 */
export default function SubmissionConfirmation({
  onComplete,
  durationMs = 4000,
  cycleLabel = null
}) {
  const navigate = useNavigate();
  const didRedirectRef = useRef(false);
  const [logoFailed, setLogoFailed] = useState(false);

  const handleFinish = () => {
    if (didRedirectRef.current) return;
    didRedirectRef.current = true;
    if (typeof onComplete === "function") {
      onComplete();
    } else {
      navigate("/", { replace: true });
    }
  };

  useEffect(() => {
    const timer = setTimeout(handleFinish, durationMs);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [durationMs]);

  const fillDurationMs = Math.max(800, durationMs - 800);

  return (
    <PageTransition>
      <div className="mitm-confirm-page" role="status" aria-live="polite">
        <div className="mitm-confirm-card">
          <div className="mitm-confirm-crest-zone" aria-hidden="true">
            <div className="mitm-confirm-pulse mitm-confirm-pulse-1" />
            <div className="mitm-confirm-pulse mitm-confirm-pulse-2" />

            <div className="mitm-confirm-logo-ring">
              {logoFailed ? (
                <ShieldCheck size={42} color="#1E3A8A" />
              ) : (
                <img
                  src="/logo.jpeg"
                  alt="MIT Mysore Crest"
                  onError={() => setLogoFailed(true)}
                />
              )}
            </div>

            <div className="mitm-confirm-check-badge">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <path
                  className="mitm-confirm-check-path"
                  d="M5 13l4 4L19 7"
                  stroke="#ffffff"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          </div>

          <h1 className="mitm-confirm-title">Feedback Submitted Successfully!</h1>
          <p className="mitm-confirm-subtitle">
            <strong>Your feedback matters more to us.</strong> Thank you for helping elevate
            teaching &amp; learning at Maharaja Institute of Technology Mysore.
          </p>

          <div className="mitm-confirm-pills">
            <span className="mitm-confirm-pill">✓ 100% Anonymous</span>
            <span className="mitm-confirm-pill mitm-confirm-pill-gold">★ Encrypted Audit</span>
            {cycleLabel && (
              <span className="mitm-confirm-pill">{cycleLabel}</span>
            )}
          </div>

          <div className="mitm-confirm-progress-track">
            <div
              className="mitm-confirm-progress-fill"
              style={{ "--mitm-fill-duration": `${fillDurationMs}ms` }}
            />
          </div>
          <div className="mitm-confirm-redirect-note">
            Returning to home portal automatically...
          </div>

          <button
            type="button"
            className="mitm-confirm-btn"
            onClick={handleFinish}
          >
            <span>Return to Home Now</span>
            <ArrowRight size={15} />
          </button>
        </div>
      </div>
    </PageTransition>
  );
}
