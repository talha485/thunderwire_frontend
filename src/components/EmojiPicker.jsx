import { useEffect, useRef } from "react";

export const QUICK = ["👍", "❤️", "😂", "🎉", "😮", "🙏"];

const ALL = [...(
  "😀 😃 😄 😁 😅 😂 🤣 😊 🙂 😉 😍 😘 😋 😎 🤩 🥳 🤔 🤨 😐 🙄 😏 😮 😲 😴 😌 😜 😢 😭 😤 😡 🤯 😱 😳 🥺 🤗 🤭 🤫 😇 🤝 👍 👎 👏 🙌 🙏 💪 👋 " +
  "👌 🤞 👀 🧠 ❤️ 🧡 💚 💙 💜 💔 🔥 ✨ ⭐ ⚡ 💯 ✅ ❌ ❓ ❗ ⚠️ 🎉 🎁 🏆 🚀 💡 📌 📎 📅 📞 💻 🔒 🔑 🐛 ☕ 🍕 🍔 🎂 🌹 🌙 ☀️ 🌧️ ⚽ 🏏 🎮 🎵 🚗 ✈️ 🏠"
).split(" ")];

// EmojiPicker - a small panel. It closes with Escape or a click outside.
function EmojiPicker({ onPick, onClose, style }) {
  const panel = useRef(null);
  useEffect(() => {
    const outside = (e) => !panel.current?.contains(e.target) && onClose();
    const escape = (e) => e.key === "Escape" && onClose();
    // After the click that opened it.
    const timer = setTimeout(() => window.addEventListener("click", outside));
    window.addEventListener("keydown", escape);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("click", outside);
      window.removeEventListener("keydown", escape);
    };
  }, []);

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label="Emoji"
      style={{
        position: "absolute",
        zIndex: 5,
        width: "300px",
        maxHeight: "210px",
        overflowY: "auto",
        padding: "8px",
        backgroundColor: "var(--bg-card)",
        border: "1px solid var(--border-color)",
        borderRadius: "12px",
        boxShadow: "0 8px 24px rgba(0,0,0,0.3)",
        display: "grid",
        gridTemplateColumns: "repeat(8, 1fr)",
        ...style,
      }}
    >
      {ALL.map((emoji) => (
        <button key={emoji} className="icon-button" onClick={() => onPick(emoji)} style={{ fontSize: "19px", padding: "4px" }}>
          {emoji}
        </button>
      ))}
    </div>
  );
}

export default EmojiPicker;
