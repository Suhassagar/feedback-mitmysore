import React, { useState, useEffect } from "react";

const PORTAL_BOOT_STAGES = [
  "Connecting to MITM Abhipraya...",
  "Verifying secure channel...",
  "Preparing evaluation portal..."
];

/**
 * Universal Default Loading Component for MITM ABHIPRAYA
 * Sonar Crest Pulse + Wave design, responsive across mobile, tablet, and desktop.
 *
 * @param {string} message - Contextual status message (default: "Connecting to portal...")
 * @param {boolean} fullScreen - Whether to take full viewport (100dvh/100vh) or container bounds
 */
export default function LoadingFallback({
  message = "Connecting to portal...",
  fullScreen = true,
}) {
  const isDefaultPortalBoot = message === "Connecting to portal...";
  const [stageIndex, setStageIndex] = useState(0);

  useEffect(() => {
    if (!isDefaultPortalBoot) return undefined;
    const timer = setInterval(() => {
      setStageIndex((prev) => (prev + 1) % PORTAL_BOOT_STAGES.length);
    }, 2600);
    return () => clearInterval(timer);
  }, [isDefaultPortalBoot]);

  const activeMessage = isDefaultPortalBoot
    ? PORTAL_BOOT_STAGES[stageIndex]
    : message;

  return (
    <div
      className="mitm-universal-loader"
      role="status"
      aria-live="polite"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        minHeight: fullScreen ? "100vh" : "55vh",
        height: fullScreen ? "100dvh" : "auto",
        width: "100%",
        background: "#FFFFFF",
        color: "#0F172A",
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        padding: "clamp(16px, 4vw, 32px)",
        boxSizing: "border-box",
        position: fullScreen ? "fixed" : "relative",
        inset: fullScreen ? 0 : "auto",
        zIndex: fullScreen ? 99999 : 1,
        overflow: "hidden",
      }}
    >
      {/* Subtle Ambient Hue for Depth */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          overflow: "hidden",
          zIndex: 0,
        }}
        aria-hidden="true"
      >
        <div
          style={{
            position: "absolute",
            top: "28%",
            left: "34%",
            width: "clamp(260px, 40vw, 480px)",
            height: "clamp(260px, 40vw, 480px)",
            background: "radial-gradient(circle, rgba(2, 132, 199, 0.06) 0%, rgba(2, 132, 199, 0) 70%)",
            filter: "blur(70px)",
            WebkitFilter: "blur(70px)",
          }}
        />
        <div
          style={{
            position: "absolute",
            bottom: "28%",
            right: "30%",
            width: "clamp(240px, 34vw, 420px)",
            height: "clamp(240px, 34vw, 420px)",
            background: "radial-gradient(circle, rgba(217, 119, 6, 0.05) 0%, rgba(217, 119, 6, 0) 70%)",
            filter: "blur(70px)",
            WebkitFilter: "blur(70px)",
          }}
        />
      </div>

      {/* Main Loader Content */}
      <div
        style={{
          position: "relative",
          zIndex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          maxWidth: "100%",
        }}
      >
        {/* Dual Sonar Ripple + Stationary MITM Emblem */}
        <div
          style={{
            position: "relative",
            width: "clamp(124px, 18vw, 144px)",
            height: "clamp(124px, 18vw, 144px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            marginBottom: "clamp(14px, 2.8vw, 22px)",
          }}
        >
          <span className="mitm-sonar-ring mitm-sonar-azure" aria-hidden="true" />
          <span className="mitm-sonar-ring mitm-sonar-gold" aria-hidden="true" />

          <div
            style={{
              width: "clamp(76px, 11vw, 88px)",
              height: "clamp(76px, 11vw, 88px)",
              borderRadius: "50%",
              background: "#FFFFFF",
              padding: "5px",
              boxShadow: "0 10px 25px -4px rgba(15, 23, 42, 0.12), 0 4px 14px rgba(2, 132, 199, 0.08)",
              position: "relative",
              zIndex: 2,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              overflow: "hidden",
              border: "1.5px solid #E2E8F0",
              boxSizing: "border-box",
            }}
          >
            <img
              src="/logo.jpeg"
              alt="MIT Mysore Logo"
              loading="eager"
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                borderRadius: "50%",
                display: "block",
              }}
              onError={(e) => {
                e.target.onerror = null;
                e.target.src = "./logo.jpeg";
              }}
            />
          </div>
        </div>

        {/* Complete Institutional Title */}
        <div
          style={{
            fontSize: "clamp(12px, 3.2vw, 14px)",
            fontWeight: "800",
            letterSpacing: "1.3px",
            color: "#0F172A",
            lineHeight: "1.35",
            marginBottom: "4px",
            overflowWrap: "break-word",
            maxWidth: "min(92vw, 440px)",
          }}
        >
          MAHARAJA INSTITUTE OF TECHNOLOGY MYSORE
        </div>

        <div
          style={{
            fontSize: "11.5px",
            fontWeight: "700",
            letterSpacing: "1.1px",
            color: "#1E3A8A",
            marginBottom: "14px",
          }}
        >
          MITM ABHIPRAYA
        </div>

        {/* 4-Dot Bouncing Wave Bar */}
        <div className="mitm-wave-dots" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </div>

        {/* Contextual Status Message */}
        <div
          style={{
            fontSize: "clamp(12.5px, 3.3vw, 14px)",
            fontWeight: "500",
            color: "#475569",
            letterSpacing: "0.2px",
            marginTop: "12px",
            userSelect: "none",
            WebkitUserSelect: "none",
          }}
        >
          {activeMessage}
        </div>
      </div>

      {/* Embedded WebKit + Standard Keyframes & Reduced Motion Support */}
      <style>{`
        .mitm-sonar-ring {
          position: absolute;
          width: clamp(78px, 11.5vw, 90px);
          height: clamp(78px, 11.5vw, 90px);
          border-radius: 50%;
          pointer-events: none;
          z-index: 1;
          animation: mitmSonarRipple 2.4s cubic-bezier(0.15, 0.65, 0.35, 1) infinite;
          -webkit-animation: mitmSonarRipple 2.4s cubic-bezier(0.15, 0.65, 0.35, 1) infinite;
        }
        .mitm-sonar-azure {
          border: 2px solid rgba(2, 132, 199, 0.45);
        }
        .mitm-sonar-gold {
          border: 2px solid rgba(217, 119, 6, 0.45);
          animation-delay: 1.2s;
          -webkit-animation-delay: 1.2s;
        }
        @keyframes mitmSonarRipple {
          0% {
            transform: scale(0.95);
            -webkit-transform: scale(0.95);
            opacity: 0.85;
          }
          100% {
            transform: scale(1.95);
            -webkit-transform: scale(1.95);
            opacity: 0;
          }
        }
        @-webkit-keyframes mitmSonarRipple {
          0% {
            -webkit-transform: scale(0.95);
            opacity: 0.85;
          }
          100% {
            -webkit-transform: scale(1.95);
            opacity: 0;
          }
        }

        .mitm-wave-dots {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 7px;
        }
        .mitm-wave-dots span {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          display: inline-block;
          animation: mitmWaveBounce 1.1s ease-in-out infinite;
          -webkit-animation: mitmWaveBounce 1.1s ease-in-out infinite;
        }
        .mitm-wave-dots span:nth-child(1) {
          background: #0284C7;
          animation-delay: 0s;
          -webkit-animation-delay: 0s;
        }
        .mitm-wave-dots span:nth-child(2) {
          background: #1E3A8A;
          animation-delay: 0.15s;
          -webkit-animation-delay: 0.15s;
        }
        .mitm-wave-dots span:nth-child(3) {
          background: #D97706;
          animation-delay: 0.3s;
          -webkit-animation-delay: 0.3s;
        }
        .mitm-wave-dots span:nth-child(4) {
          background: #0F172A;
          animation-delay: 0.45s;
          -webkit-animation-delay: 0.45s;
        }
        @keyframes mitmWaveBounce {
          0%, 80%, 100% {
            transform: translateY(0);
            -webkit-transform: translateY(0);
            opacity: 0.45;
          }
          40% {
            transform: translateY(-6px);
            -webkit-transform: translateY(-6px);
            opacity: 1;
          }
        }
        @-webkit-keyframes mitmWaveBounce {
          0%, 80%, 100% {
            -webkit-transform: translateY(0);
            opacity: 0.45;
          }
          40% {
            -webkit-transform: translateY(-6px);
            opacity: 1;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .mitm-sonar-ring,
          .mitm-wave-dots span {
            animation: none !important;
            -webkit-animation: none !important;
            opacity: 0.8;
          }
        }
      `}</style>
    </div>
  );
}
