import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, FastForward, RotateCcw, Mail, Archive } from "lucide-react";
import { getCycleName } from "../../utils/cycleLabels";

/**
 * Viewport-aware 3-dot overflow menu rendered via portal to avoid table overflow clipping.
 */
export default function SessionActionsMenu({
  session,
  isActive,
  currentCycle,
  totalCycles,
  canAdvance,
  canRevert,
  hasMaxCycles,
  isNotifying,
  onAdvance,
  onRevert,
  onNotify,
  onArchive,
  buttonHeight = "31px"
}) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0, openUpward: false });
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const MENU_WIDTH = 224;
  const ESTIMATED_HEIGHT = currentCycle > 1 ? 196 : 156;

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < ESTIMATED_HEIGHT && rect.top > ESTIMATED_HEIGHT;
    const rawLeft = rect.right - MENU_WIDTH;
    const clampedLeft = Math.max(12, Math.min(rawLeft, window.innerWidth - MENU_WIDTH - 12));
    const top = openUpward ? Math.max(12, rect.top - 6) : rect.bottom + 6;

    setMenuPos({ top, left: clampedLeft, openUpward });
  }, [ESTIMATED_HEIGHT]);

  useEffect(() => {
    if (!open) return;

    updatePosition();

    const handleOutside = (e) => {
      if (
        triggerRef.current?.contains(e.target) ||
        menuRef.current?.contains(e.target)
      ) {
        return;
      }
      setOpen(false);
    };

    const handleEscape = (e) => {
      if (e.key === "Escape") setOpen(false);
    };

    const handleScrollOrResize = () => {
      setOpen(false);
    };

    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);

    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [open, updatePosition]);

  const advanceTitle = !isActive
    ? "Activate session to advance evaluation cycle"
    : hasMaxCycles
      ? `Maximum cycles (${totalCycles}) reached`
      : `Advance to Cycle ${currentCycle + 1} (${getCycleName(currentCycle + 1, totalCycles)})`;

  const revertTitle = !isActive
    ? "Activate session to revert evaluation cycle"
    : `Revert back to Cycle ${currentCycle - 1} (${getCycleName(currentCycle - 1, totalCycles)})`;

  const itemBaseStyle = {
    width: "100%",
    padding: "9px 11px",
    border: "none",
    background: "transparent",
    borderRadius: "8px",
    fontSize: "12.5px",
    fontWeight: "600",
    display: "flex",
    alignItems: "center",
    gap: "9px",
    textAlign: "left",
    transition: "background 0.14s ease"
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="btn hoverable"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More actions for session ${session.session_id}`}
        title="More session actions"
        onClick={() => setOpen((prev) => !prev)}
        style={{
          height: buttonHeight,
          width: buttonHeight === "36px" ? "38px" : "32px",
          padding: 0,
          borderRadius: buttonHeight === "36px" ? "8px" : "6px",
          border: open ? "1px solid var(--primary)" : "1px solid var(--border-color)",
          background: open ? "var(--bg-light, #EFF6FF)" : "#ffffff",
          color: open ? "var(--primary)" : "var(--text-secondary)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
          flexShrink: 0
        }}
      >
        <MoreHorizontal size={16} />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{
              position: "fixed",
              top: `${menuPos.top}px`,
              left: `${menuPos.left}px`,
              transform: menuPos.openUpward ? "translateY(-100%)" : "none",
              width: `${MENU_WIDTH}px`,
              background: "var(--card-bg, #ffffff)",
              border: "1px solid var(--border-color, #E2E8F0)",
              borderRadius: "12px",
              boxShadow: "0 16px 36px rgba(15, 23, 42, 0.16)",
              padding: "6px",
              zIndex: 99999
            }}
          >
            <button
              type="button"
              role="menuitem"
              disabled={!canAdvance}
              title={advanceTitle}
              onClick={() => {
                if (!canAdvance) return;
                setOpen(false);
                onAdvance();
              }}
              style={{
                ...itemBaseStyle,
                color: canAdvance ? "#1D4ED8" : "#94A3B8",
                cursor: canAdvance ? "pointer" : "not-allowed",
                opacity: canAdvance ? 1 : 0.65
              }}
              onMouseEnter={(e) => {
                if (canAdvance) e.currentTarget.style.background = "#EFF6FF";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
              }}
            >
              <FastForward size={14} />
              <span>
                {hasMaxCycles ? `Max Cycles (${totalCycles})` : `Next Cycle (C${currentCycle + 1})`}
              </span>
            </button>

            {currentCycle > 1 && (
              <button
                type="button"
                role="menuitem"
                disabled={!canRevert}
                title={revertTitle}
                onClick={() => {
                  if (!canRevert) return;
                  setOpen(false);
                  onRevert();
                }}
                style={{
                  ...itemBaseStyle,
                  color: canRevert ? "#C2410C" : "#94A3B8",
                  cursor: canRevert ? "pointer" : "not-allowed",
                  opacity: canRevert ? 1 : 0.65
                }}
                onMouseEnter={(e) => {
                  if (canRevert) e.currentTarget.style.background = "#FFF7ED";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                }}
              >
                <RotateCcw size={14} />
                <span>Revert Cycle (C{currentCycle - 1})</span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              disabled={isNotifying}
              onClick={() => {
                setOpen(false);
                onNotify();
              }}
              style={{
                ...itemBaseStyle,
                color: "var(--text-primary, #0F172A)",
                cursor: isNotifying ? "wait" : "pointer",
                opacity: isNotifying ? 0.7 : 1
              }}
              onMouseEnter={(e) => {
                if (!isNotifying) e.currentTarget.style.background = "var(--hover-bg, #F1F5F9)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
              }}
            >
              <Mail size={14} color="var(--primary)" />
              <span>{isNotifying ? "Sending Emails..." : "Email Students"}</span>
            </button>

            <div style={{ height: "1px", background: "var(--border-color, #E2E8F0)", margin: "4px 4px" }} />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onArchive();
              }}
              style={{
                ...itemBaseStyle,
                color: "#B45309",
                cursor: "pointer"
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "#FFFBEB";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
              }}
            >
              <Archive size={14} />
              <span>Archive Session</span>
            </button>
          </div>,
          document.body
        )}
    </>
  );
}
