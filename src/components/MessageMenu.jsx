import { useEffect, useLayoutEffect, useRef, useState } from "react";

// MessageMenu - what can be done with one message. at: { x, y } on the screen.
// items: [{ label, action, danger }]. It closes with Escape, a click or scrolling.
function MessageMenu({ at, items, onClose }) {
  const panel = useRef(null);
  const [place, setPlace] = useState({ left: at.x, top: at.y });

  // Never outside the window.
  useLayoutEffect(() => {
    const { width, height } = panel.current.getBoundingClientRect();
    setPlace({
      left: Math.max(8, Math.min(at.x, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(at.y, window.innerHeight - height - 8)),
    });
  }, [at]);

  useEffect(() => {
    const escape = (e) => e.key === "Escape" && onClose();
    const outside = (e) => !panel.current?.contains(e.target) && onClose();
    window.addEventListener("keydown", escape);
    window.addEventListener("mousedown", outside);
    window.addEventListener("wheel", onClose);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("mousedown", outside);
      window.removeEventListener("wheel", onClose);
    };
  });

  return (
    <div ref={panel} role="menu" className="menu" style={place}>
      {items.map(({ label, action, danger }) => (
        <button key={label} role="menuitem" style={{ color: danger ? "var(--red)" : undefined }} onClick={() => { onClose(); action(); }}>
          {label}
        </button>
      ))}
    </div>
  );
}

export default MessageMenu;
