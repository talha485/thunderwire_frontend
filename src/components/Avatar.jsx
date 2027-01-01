import { useState, useEffect } from "react";
import { getPhoto } from "../api";
import { initialsOf, colorFor } from "../utils";

// Photos that were already loaded: "user:version" -> promise of an address for <img>.
const photos = new Map();

function loadPhoto(userId, version) {
  const key = `${userId}:${version}`;
  if (!photos.has(key)) {
    const loading = getPhoto(userId).then((bytes) => URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" })));
    photos.set(key, loading);
    loading.catch(() => photos.delete(key));
  }
  return photos.get(key);
}

// Avatar - a round photo, or the initials on a color made from the name.
// user = { id, username, photo }; online: true/false shows a dot.
// The sign-in page has no user yet and gives initials and color itself.
function Avatar({ user, initials, color, size = 36, online }) {
  const [url, setUrl] = useState(null);
  const photo = user?.photo || 0;

  useEffect(() => {
    setUrl(null);
    if (!photo) return;
    let cancelled = false;
    loadPhoto(user.id, photo).then((loaded) => !cancelled && setUrl(loaded), () => {});
    return () => {
      cancelled = true;
    };
  }, [user?.id, photo]);

  const style = {
    width: `${size}px`,
    height: `${size}px`,
    borderRadius: "50%",
    backgroundColor: color ?? colorFor(user?.username),
    color: "white",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontWeight: "700",
    fontSize: `${size * 0.36}px`,
    objectFit: "cover",
  };

  return (
    <div style={{ position: "relative", flexShrink: 0 }}>
      {url ? <img src={url} alt="" style={style} /> : <div style={style}>{initials ?? initialsOf(user?.username)}</div>}
      {online !== undefined && (
        <span
          title={online ? "online" : "offline"}
          style={{
            position: "absolute",
            right: "-1px",
            bottom: "-1px",
            width: "11px",
            height: "11px",
            borderRadius: "50%",
            border: "2px solid var(--bg-sidebar)",
            backgroundColor: online ? "var(--green)" : "var(--text-gray)",
          }}
        />
      )}
    </div>
  );
}

export default Avatar;
