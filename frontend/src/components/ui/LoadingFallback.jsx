import React from "react";

/**
 * Universal Default Loading Component for MITM ABHIPRAYA
 * Fully responsive & compatible across all device types (Mobile, Tablet, Desktop, iOS Safari, Android Chrome).
 *
 * @param {string} message - Contextual status message (default: "Connecting to portal...")
 * @param {boolean} fullScreen - Whether to take full viewport (100dvh/100vh) or container bounds
 */
export default function LoadingFallback({
  message = "Connecting to portal...",
  fullScreen = true,
}) {
  return (
    <div
      className="mitm-universal-loader"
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
            top: "30%",
            left: "35%",
            width: "clamp(300px, 40vw, 500px)",
            height: "clamp(300px, 40vw, 500px)",
            background: "radial-gradient(circle, rgba(2, 132, 199, 0.06) 0%, rgba(2, 132, 199, 0) 70%)",
            filter: "blur(80px)",
            WebkitFilter: "blur(80px)",
          }}
        />
        <div
          style={{
            position: "absolute",
            bottom: "30%",
            right: "32%",
            width: "clamp(260px, 35vw, 440px)",
            height: "clamp(260px, 35vw, 440px)",
            background: "radial-gradient(circle, rgba(37, 99, 235, 0.05) 0%, rgba(37, 99, 235, 0) 70%)",
            filter: "blur(80px)",
            WebkitFilter: "blur(80px)",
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
        }}
      >
        {/* Orbital Crest Animation */}
        <div
          style={{
            position: "relative",
            width: "clamp(124px, 18vw, 140px)",
            height: "clamp(124px, 18vw, 140px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            marginBottom: "clamp(16px, 3vw, 24px)",
          }}
        >
          {/* Azure Orbit Ring */}
          <div
            className="mitm-orbit-ring"
            style={{
              position: "absolute",
              width: "clamp(118px, 17vw, 132px)",
              height: "clamp(118px, 17vw, 132px)",
              borderRadius: "50%",
              border: "2.5px solid transparent",
              borderTopColor: "#0284C7",
              borderRightColor: "rgba(2, 132, 199, 0.35)",
              filter: "drop-shadow(0 0 6px rgba(2, 132, 199, 0.35))",
              WebkitFilter: "drop-shadow(0 0 6px rgba(2, 132, 199, 0.35))",
              animation: "mitmSpinOrbit 1.8s linear infinite",
              WebkitAnimation: "mitmSpinOrbit 1.8s linear infinite",
              zIndex: 1,
            }}
          />

          {/* 50% Circular College Emblem Badge */}
          <div
            style={{
              width: "clamp(78px, 11vw, 88px)",
              height: "clamp(78px, 11vw, 88px)",
              borderRadius: "50%",
              background: "#FFFFFF",
              padding: "5px",
              boxShadow: "0 10px 25px -4px rgba(15, 23, 42, 0.1), 0 4px 14px rgba(2, 132, 199, 0.08)",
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
                // Graceful fallback if path is relative or different origin
                e.target.onerror = null;
                e.target.src = "./logo.jpeg";
              }}
            />
          </div>
        </div>

        {/* Animated Contextual Status Text */}
        <div
          style={{
            fontSize: "clamp(13px, 3.5vw, 14.5px)",
            fontWeight: "500",
            color: "#475569",
            letterSpacing: "0.25px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "2px",
            userSelect: "none",
            WebkitUserSelect: "none",
          }}
        >
          <span>{message}</span>
          <span className="mitm-pulse-dots" aria-hidden="true">
            <span>.</span>
            <span>.</span>
            <span>.</span>
          </span>
        </div>
      </div>

      {/* Embedded High-Performance Keyframes */}
      <style>{`
        @keyframes mitmSpinOrbit {
          0% {
            transform: rotate(0deg);
            -webkit-transform: rotate(0deg);
          }
          100% {
            transform: rotate(360deg);
            -webkit-transform: rotate(360deg);
          }
        }
        @-webkit-keyframes mitmSpinOrbit {
          0% {
            -webkit-transform: rotate(0deg);
          }
          100% {
            -webkit-transform: rotate(360deg);
          }
        }
        .mitm-pulse-dots span {
          animation: mitmBlinkDots 1.4s infinite;
          -webkit-animation: mitmBlinkDots 1.4s infinite;
          opacity: 0;
          color: #0284C7;
          font-weight: 700;
          display: inline-block;
          font-size: 1.1em;
        }
        .mitm-pulse-dots span:nth-child(1) { animation-delay: 0s; -webkit-animation-delay: 0s; }
        .mitm-pulse-dots span:nth-child(2) { animation-delay: 0.2s; -webkit-animation-delay: 0.2s; }
        .mitm-pulse-dots span:nth-child(3) { animation-delay: 0.4s; -webkit-animation-delay: 0.4s; }
        @keyframes mitmBlinkDots {
          0%, 100% { opacity: 0; }
          50% { opacity: 1; }
        }
        @-webkit-keyframes mitmBlinkDots {
          0%, 100% { opacity: 0; }
          50% { opacity: 1; }
        }
      `}</style>
    </div>
  );
}
