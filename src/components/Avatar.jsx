// Avatar component - the colored circle with initials
// Used in sidebar, chat messages, and profile settings
function Avatar({ initials, color = "#f97316", size = 36 }) {
  const avatarStyle = {
    width: size,
    height: size,
    borderRadius: "50%",
    backgroundColor: color,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: "white",
    fontWeight: "700",
    fontSize: size * 0.35,
    flexShrink: 0,
    position: "relative",
  };

  return (
    <div style={avatarStyle}>
      {initials}
    </div>
  );
}

export default Avatar;
