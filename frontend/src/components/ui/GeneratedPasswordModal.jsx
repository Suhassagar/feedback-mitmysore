import { useState } from "react";
import { KeyRound, Copy, Check, X } from "lucide-react";

export default function GeneratedPasswordModal({
  isOpen,
  title = "Temporary Credentials Generated",
  accountLabel,
  identifier,
  password,
  note = "Save or share this one-time temporary password securely. It cannot be retrieved again after closing.",
  onClose
}) {
  const [copied, setCopied] = useState(false);

  if (!isOpen || !password) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored if clipboard permission unavailable
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10050,
        backgroundColor: "rgba(15, 23, 42, 0.6)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px"
      }}
    >
      <div
        className="card"
        style={{
          width: "100%",
          maxWidth: "430px",
          padding: "24px",
          display: "flex",
          flexDirection: "column",
          gap: "16px",
          boxShadow: "0 25px 50px -12px rgba(0,0,0,0.25)"
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div
              style={{
                width: "36px",
                height: "36px",
                borderRadius: "10px",
                background: "rgba(22, 163, 74, 0.12)",
                color: "#16A34A",
                display: "flex",
                alignItems: "center",
                justifyContent: "center"
              }}
            >
              <KeyRound size={18} />
            </div>
            <h3 style={{ margin: 0, fontSize: "16px", fontWeight: "700", color: "var(--text-primary)" }}>
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-secondary)" }}
            aria-label="Close credentials dialog"
          >
            <X size={18} />
          </button>
        </div>

        {(accountLabel || identifier) && (
          <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
            {accountLabel && <div style={{ fontWeight: "600", color: "var(--text-primary)" }}>{accountLabel}</div>}
            {identifier && <div>Login ID: <strong style={{ fontFamily: "monospace" }}>{identifier}</strong></div>}
          </div>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "10px",
            padding: "12px 14px",
            borderRadius: "10px",
            background: "#F8FAFC",
            border: "1px solid #CBD5E1"
          }}
        >
          <code style={{ fontSize: "15px", fontWeight: "700", color: "#0F172A", letterSpacing: "0.5px" }}>
            {password}
          </code>
          <button
            type="button"
            className="btn"
            onClick={handleCopy}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "6px 12px",
              fontSize: "12px",
              background: copied ? "#DCFCE7" : "#FFFFFF",
              border: `1px solid ${copied ? "#86EFAC" : "#CBD5E1"}`,
              color: copied ? "#166534" : "#0F172A",
              fontWeight: "600"
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>

        <p style={{ margin: 0, fontSize: "12.5px", color: "#B45309", background: "#FFFBEB", padding: "10px 12px", borderRadius: "8px", border: "1px solid #FDE68A" }}>
          {note}
        </p>

        <button
          type="button"
          className="btn btn-primary"
          onClick={onClose}
          style={{ width: "100%", padding: "10px" }}
        >
          I Have Saved This Password
        </button>
      </div>
    </div>
  );
}
