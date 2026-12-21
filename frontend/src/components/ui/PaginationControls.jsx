import { ChevronLeft, ChevronRight } from "lucide-react";

/**
 * Builds a compact page sequence with ellipsis for larger page counts.
 */
function buildPageNumbers(currentPage, totalPages) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const pages = [1];
  const start = Math.max(2, currentPage - 1);
  const end = Math.min(totalPages - 1, currentPage + 1);

  if (start > 2) pages.push("...");
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < totalPages - 1) pages.push("...");
  pages.push(totalPages);

  return pages;
}

/**
 * Reusable 15-per-page pagination bar for Admin & Department tables.
 */
export default function PaginationControls({
  page = 1,
  totalPages = 1,
  totalItems = 0,
  pageSize = 15,
  itemLabel = "records",
  loading = false,
  onPageChange
}) {
  const safeTotalPages = Math.max(1, totalPages || 1);
  const safePage = Math.min(Math.max(1, page || 1), safeTotalPages);

  const startItem = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endItem = totalItems === 0 ? 0 : Math.min(safePage * pageSize, totalItems);
  const pageNumbers = buildPageNumbers(safePage, safeTotalPages);

  if (totalItems === 0 && safeTotalPages <= 1) {
    return null;
  }

  const goTo = (nextPage) => {
    if (loading || !onPageChange) return;
    if (nextPage < 1 || nextPage > safeTotalPages || nextPage === safePage) return;
    onPageChange(nextPage);
  };

  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "12px",
        padding: "14px 18px",
        borderTop: "1px solid #E2E8F0",
        background: "#FAFAFA"
      }}
    >
      <span style={{ fontSize: "13px", color: "#64748B" }}>
        Showing <strong>{startItem}</strong>–<strong>{endItem}</strong> of <strong>{totalItems}</strong> {itemLabel}
        {safeTotalPages > 1 ? ` (Page ${safePage} of ${safeTotalPages})` : ""}
      </span>

      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
        <button
          type="button"
          onClick={() => goTo(safePage - 1)}
          disabled={loading || safePage <= 1}
          className="btn hoverable"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
            padding: "6px 12px",
            fontSize: "13px",
            fontWeight: "600",
            borderRadius: "8px",
            border: "1px solid #CBD5E1",
            background: "#FFFFFF",
            color: "#1E293B",
            cursor: loading || safePage <= 1 ? "not-allowed" : "pointer",
            opacity: loading || safePage <= 1 ? 0.5 : 1
          }}
        >
          <ChevronLeft size={15} /> Previous
        </button>

        {safeTotalPages > 1 && pageNumbers.map((item, idx) => (
          item === "..." ? (
            <span key={`ellipsis-${idx}`} style={{ padding: "0 6px", fontSize: "13px", color: "#94A3B8" }}>
              …
            </span>
          ) : (
            <button
              key={`page-${item}`}
              type="button"
              onClick={() => goTo(item)}
              disabled={loading}
              style={{
                minWidth: "32px",
                height: "32px",
                padding: "0 8px",
                borderRadius: "8px",
                fontSize: "13px",
                fontWeight: item === safePage ? "700" : "500",
                border: item === safePage ? "1px solid var(--primary, #2563EB)" : "1px solid #CBD5E1",
                background: item === safePage ? "var(--primary, #2563EB)" : "#FFFFFF",
                color: item === safePage ? "#FFFFFF" : "#334155",
                cursor: loading ? "not-allowed" : "pointer"
              }}
            >
              {item}
            </button>
          )
        ))}

        <button
          type="button"
          onClick={() => goTo(safePage + 1)}
          disabled={loading || safePage >= safeTotalPages}
          className="btn hoverable"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
            padding: "6px 12px",
            fontSize: "13px",
            fontWeight: "600",
            borderRadius: "8px",
            border: "1px solid #CBD5E1",
            background: "#FFFFFF",
            color: "#1E293B",
            cursor: loading || safePage >= safeTotalPages ? "not-allowed" : "pointer",
            opacity: loading || safePage >= safeTotalPages ? 0.5 : 1
          }}
        >
          Next <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}
