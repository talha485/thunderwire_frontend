import { useEffect } from "react";
import { IconButton } from "./Icon";

// Dialog - a box in front of the page. Escape or a click beside it closes it.
function Dialog({ title, onClose, children, width = 420 }) {
  useEffect(() => {
    const escape = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose]);

  return (
    <div
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 20,
        backgroundColor: "rgba(0,0,0,0.55)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        role="dialog"
        aria-label={title}
        style={{
          width: `${width}px`,
          maxWidth: "92vw",
          maxHeight: "86vh",
          display: "flex",
          flexDirection: "column",
          backgroundColor: "var(--bg-main)",
          color: "var(--text-white)", // the call window around it may use another one
          border: "1px solid var(--border-color)",
          borderRadius: "14px",
          padding: "18px 20px",
          gap: "14px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="truncate" style={{ fontSize: "17px" }}>{title}</h2>
          <IconButton name="close" label="Close" onClick={onClose} />
        </div>
        {children}
      </div>
    </div>
  );
}

export default Dialog;
