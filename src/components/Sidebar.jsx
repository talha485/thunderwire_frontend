import { useEffect, useState } from "react";
import Logo from "./Logo";
import Avatar from "./Avatar";
import { IconButton } from "./Icon";
import { GroupSign } from "./Groups";
import Typing from "./Typing";
import { joinGroup, searchMessages } from "../api";
import { byActivity, chatOf, findChat, openChat, openMessage, refresh, typingNames, useStore } from "../store";
import { formatTime } from "../utils";

const SEARCH_DELAY_MS = 300;

// Sidebar - the left panel: search, channels and groups, people, and my own row.
function Sidebar({ me, onSettings, onNewGroup }) {
  const store = useStore();
  const [search, setSearch] = useState("");
  const [found, setFound] = useState([]); // messages that contain the search words
  const [problem, setProblem] = useState("");
  const words = search.trim();

  useEffect(() => {
    setFound([]);
    if (words.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      searchMessages(words).then((messages) => !cancelled && setFound(messages), () => {});
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [words]);

  const join = async (group) => {
    setProblem("");
    try {
      await joinGroup(group.id);
      await refresh();
      openChat(`g${group.id}`);
    } catch (err) {
      setProblem(err.message);
    }
  };

  const matches = (name) => name.toLowerCase().includes(words.toLowerCase());
  const users = store.users.filter((u) => matches(u.username)).sort(byActivity);
  const groups = store.groups.filter((g) => matches(g.name));
  const joined = groups.filter((g) => g.joined).sort(byActivity);
  const others = groups.filter((g) => !g.joined);

  return (
    <div
      style={{
        width: "270px",
        backgroundColor: "var(--bg-sidebar)",
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        borderRight: "1px solid var(--border-color)",
        flexShrink: 0,
      }}
    >
      <div style={{ padding: "14px 16px", borderBottom: "1px solid var(--border-color)" }}>
        <Logo size="small" />
      </div>

      <div style={{ padding: "10px 12px" }}>
        <input
          className="text-input"
          placeholder="🔍 Search people and messages..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ fontSize: "13px", padding: "8px 12px" }}
        />
        {!store.live && store.loaded && window.live && (
          <div className="hint" style={{ padding: "8px 4px 0" }}>Connecting to the server...</div>
        )}
        {problem && <div style={{ color: "var(--red)", fontSize: "12px", padding: "8px 4px 0" }}>{problem}</div>}
      </div>

      <div style={{ flex: 1, overflowY: "auto", paddingBottom: "12px" }}>
        <SectionTitle title="Channels and groups">
          <IconButton name="plus" label="New channel or group" size={15} onClick={onNewGroup} style={{ padding: "3px" }} />
        </SectionTitle>
        {joined.map((group) => (
          <ChatRow key={group.id} name={group.name} unread={group.unread} typing={typingNames(`g${group.id}`)} active={store.active === `g${group.id}`} onClick={() => openChat(`g${group.id}`)}>
            <GroupSign isPublic={group.is_public} size={28} />
          </ChatRow>
        ))}
        {others.map((group) => (
          <ChatRow key={group.id} name={group.name} muted onClick={() => join(group)} action="Join">
            <GroupSign isPublic size={28} />
          </ChatRow>
        ))}
        {groups.length === 0 && <p className="hint" style={{ padding: "2px 16px 6px" }}>{words ? "No match." : "None yet. Press + to create one."}</p>}

        <SectionTitle title="Direct messages">
          <span style={{ fontWeight: "400" }}>{users.length}</span>
        </SectionTitle>
        {users.map((user) => (
          <ChatRow key={user.id} name={user.username} unread={user.unread} typing={typingNames(`u${user.id}`)} direct active={store.active === `u${user.id}`} onClick={() => openChat(`u${user.id}`)}>
            <Avatar user={user} size={32} online={user.online} />
          </ChatRow>
        ))}
        {users.length === 0 && store.loaded && (
          <p className="hint" style={{ padding: "2px 16px" }}>{words ? "No match." : "No other users yet. Register a second account."}</p>
        )}

        {found.length > 0 && <SectionTitle title="Messages" />}
        {found.map((message) => {
          const key = chatOf(message, me.id);
          return (
            <div key={message.id} className="row" style={{ padding: "8px 16px", display: "block" }} onClick={() => openMessage(key, message.id)}>
              <div className="hint truncate">
                {message.sender.username} in {findChat(store, key)?.name ?? "a chat"} · {formatTime(message.timestamp)}
              </div>
              <div className="truncate" style={{ fontSize: "13px" }}>{excerpt(message.content, words)}</div>
            </div>
          );
        })}
      </div>

      <div className="row" onClick={onSettings} style={{ padding: "12px 14px", borderTop: "1px solid var(--border-color)" }}>
        <Avatar user={me} size={34} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="truncate" style={{ fontSize: "13px", fontWeight: "600" }}>{me.username}</div>
          <div className="hint truncate" style={{ fontSize: "11px" }}>{me.status || "Settings"}</div>
        </div>
        <span style={{ color: "var(--text-gray)" }}>⚙</span>
      </div>
    </div>
  );
}

// The part of a long message around the words that were found.
function excerpt(text, words) {
  const at = text.toLowerCase().indexOf(words.toLowerCase());
  return at > 20 ? `...${text.slice(at - 15)}` : text;
}

function SectionTitle({ title, children }) {
  return (
    <div
      style={{
        fontSize: "11px",
        fontWeight: "700",
        color: "var(--text-gray)",
        letterSpacing: "0.8px",
        textTransform: "uppercase",
        padding: "12px 16px 6px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      <span>{title}</span>
      {children}
    </div>
  );
}

function ChatRow({ name, unread, typing = [], direct, active, muted, action, onClick, children }) {
  return (
    <div
      className="row"
      onClick={onClick}
      style={{
        padding: "6px 16px",
        backgroundColor: active ? "rgba(249,115,22,0.15)" : undefined,
        borderLeft: `3px solid ${active ? "var(--orange)" : "transparent"}`,
        opacity: muted ? 0.75 : 1,
      }}
    >
      {children}
      <div style={{ flex: 1, minWidth: 0 }}>
        <span
          className="truncate"
          title={name}
          style={{
            display: "block",
            color: active || unread ? "var(--text-white)" : "var(--text-light)",
            fontWeight: active || unread ? "600" : "400",
          }}
        >
          {name}
        </span>
        {typing.length > 0 && <div className="truncate" style={{ fontSize: "11px" }}><Typing names={direct ? [] : typing} /></div>}
      </div>
      {action && <span style={{ color: "var(--orange)", fontSize: "12px", fontWeight: "600" }}>{action}</span>}
      {unread > 0 && (
        <span
          title={`${unread} unread`}
          style={{ backgroundColor: "var(--orange)", color: "white", borderRadius: "10px", padding: "1px 7px", fontSize: "11px", fontWeight: "700" }}
        >
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </div>
  );
}

export default Sidebar;
