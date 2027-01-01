import { useState, useEffect, useRef } from "react";
import Sidebar from "../components/Sidebar";
import Avatar from "../components/Avatar";
import ErrorBanner from "../components/ErrorBanner";
import { listUsers, getHistory, getCurrentUser, getToken, clearSession } from "../api";
import { useOutbox, sendMessage, retryMessage, confirmStored, mergeMessages, textTooLong } from "../outbox";
import { loadSeen, saveSeen, newestId, unreadFrom, sortByActivity } from "../unread";
import { initialsOf, colorFor, formatTime } from "../utils";

const POLL_MS = 2000;       // how often the open conversation is re-fetched
const USERS_POLL_MS = 10000; // how often the sidebar user list is refreshed

// Runs refresh now, and again `ms` after each run has finished, so slow answers
// never pile up or arrive in the wrong order. Returns the effect's cleanup.
function pollEvery(ms, refresh, onStop) {
  let timer;
  let stopped = false;
  const run = async () => {
    await refresh();
    if (!stopped) timer = setTimeout(run, ms);
  };
  run();
  return () => {
    stopped = true;
    clearTimeout(timer);
    onStop();
  };
}

// ChatPage - Screen 4
// This is the main page users see after logging in
function ChatPage({ navigate }) {
  const me = getCurrentUser();
  const [users, setUsers] = useState([]);
  const [activeUser, setActiveUser] = useState(null);
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState("");
  const [error, setError] = useState("");
  const [inputError, setInputError] = useState("");
  const outbox = useOutbox(); // messages this window sent over UCP
  const [inbox, setInbox] = useState([]); // my newest messages from all conversations
  const [seen, setSeen] = useState(() => loadSeen(me.id)); // see unread.js
  const [focused, setFocused] = useState(() => document.hasFocus());

  // Any API error. A 401 means our token died (expired / logged out elsewhere):
  // api.js already cleared it, so we just go back to the landing page.
  const handleError = (err) => {
    if (!getToken()) {
      navigate("landing");
      return;
    }
    setError(err.message);
  };

  // --- load + poll the user list -------------------------------------------
  useEffect(() => {
    let cancelled = false;
    const refresh = () =>
      listUsers()
        .then((data) => {
          if (cancelled) return;
          setUsers(data);
          setError("");
        })
        .catch((err) => !cancelled && handleError(err));

    return pollEvery(USERS_POLL_MS, refresh, () => (cancelled = true));
  }, []);

  // --- unread messages -------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    let notifiedUpTo = null; // no notifications for what was there before
    const refresh = () =>
      getHistory()
        .then((data) => {
          if (cancelled) return;
          setInbox(data);
          setSeen((current) => current ?? { all: newestId(data) });
          if (notifiedUpTo !== null && !document.hasFocus()) {
            const fresh = data.filter((m) => m.id > notifiedUpTo && m.sender.id !== me.id);
            // one notification per person, with the latest message
            for (const m of new Map(fresh.map((m) => [m.sender.id, m])).values()) {
              window.desktop?.notify({ peer: m.sender, text: m.content });
            }
          }
          notifiedUpTo = newestId(data);
        })
        .catch((err) => !cancelled && handleError(err));
    return pollEvery(POLL_MS, refresh, () => (cancelled = true));
  }, []);

  useEffect(() => {
    const update = () => setFocused(document.hasFocus());
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    const stopOpen = window.desktop?.onOpenChat((peer) => selectUser(peer)); // notification clicked
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
      stopOpen?.();
    };
  }, []);

  // The open conversation counts as read while the window is in front.
  useEffect(() => {
    if (!seen || !activeUser || !focused) return;
    const newest = newestId([...messages, ...inbox].filter((m) => m.sender.id === activeUser.id));
    if (newest > Math.max(seen.all, seen[activeUser.id] ?? 0)) setSeen({ ...seen, [activeUser.id]: newest });
  }, [seen, activeUser, focused, messages, inbox]);

  useEffect(() => {
    if (seen) saveSeen(me.id, seen);
  }, [seen]);

  const unread = {};
  for (const m of seen ? unreadFrom(inbox, seen, me.id) : []) unread[m.sender.id] = (unread[m.sender.id] ?? 0) + 1;

  // --- load + poll the open conversation -----------------------------------
  // Runs again every time activeUser changes. The cleanup function stops the
  // previous interval so we never poll two conversations at once.
  useEffect(() => {
    if (!activeUser) return;
    let cancelled = false;
    setMessages([]);

    const refresh = () =>
      getHistory(activeUser.id)
        .then((data) => {
          if (cancelled) return;
          setMessages(data);
          confirmStored(data);
          setError("");
        })
        .catch((err) => !cancelled && handleError(err));

    return pollEvery(POLL_MS, refresh, () => (cancelled = true));
  }, [activeUser]);

  // A half-typed message must not end up with the wrong person.
  const activeId = useRef(null); // selectUser also runs from a listener that sees old state
  const selectUser = (user) => {
    if (user.id === activeId.current) return;
    activeId.current = user.id;
    setInputText("");
    setInputError("");
    setActiveUser(user);
  };

  // When user presses Enter or clicks Send
  const handleSend = () => {
    const text = inputText.trim();
    if (!text || !activeUser) return;
    if (textTooLong(text)) {
      setInputError("This message is too long for one UCP packet. Please split it.");
      return;
    }
    setInputText("");
    trackSend((token) => sendMessage({ me, recipient: activeUser, text, token }));
  };

  // The bubble shows every other outcome; only a dead session needs more.
  // The token check matters: the answer may arrive after a new sign-in.
  const trackSend = async (send) => {
    const token = getToken();
    const result = await send(token);
    if (result.errorCode === 2 && getToken() === token) {
      clearSession();
      navigate("landing");
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) handleSend();
  };

  return (
    <div style={{ display: "flex", height: "100vh", backgroundColor: "var(--bg-main)" }}>
      {/* LEFT - Sidebar */}
      <Sidebar
        users={sortByActivity(users, inbox)}
        unread={unread}
        activeUserId={activeUser?.id}
        onSelectUser={selectUser}
        currentUser={me}
        navigate={navigate}
      />

      {/* RIGHT - Chat area */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        <ChatHeader user={activeUser} />

        <div style={{ padding: "10px 20px 0" }}>
          <ErrorBanner message={inputError || error} />
        </div>

        {!activeUser ? (
          <EmptyState hasUsers={users.length > 0} />
        ) : (
          <MessageList
            key={activeUser.id}
            messages={mergeMessages(messages, outbox, me.id, activeUser.id)}
            myId={me.id}
            onRetry={(msgId) => trackSend((token) => retryMessage(msgId, token))}
          />
        )}

        {/* Message input bar at the bottom */}
        <MessageInput
          value={inputText}
          onChange={(e) => {
            setInputText(e.target.value);
            setInputError("");
          }}
          onKeyDown={handleKeyDown}
          onSend={handleSend}
          disabled={!activeUser}
          placeholder={activeUser ? `Message ${activeUser.username}...` : "Select a person first"}
        />
      </div>
    </div>
  );
}

// ChatHeader - the top bar of the chat area, shows who you're talking to
function ChatHeader({ user }) {
  const headerStyle = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "14px 20px",
    borderBottom: "1px solid var(--border-color)",
    backgroundColor: "var(--bg-main)",
    flexShrink: 0,
    minHeight: "63px",
  };

  return (
    <div style={headerStyle}>
      <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
        {user ? (
          <>
            <Avatar initials={initialsOf(user.username)} color={colorFor(user.username)} size={34} />
            <div style={{ minWidth: 0 }}>
              <div className="truncate" style={{ fontWeight: "700", fontSize: "16px" }}>{user.username}</div>
              <div style={{ fontSize: "12px", color: "var(--text-gray)" }}>direct message</div>
            </div>
          </>
        ) : (
          <div style={{ fontWeight: "700", fontSize: "16px", color: "var(--text-gray)" }}>
            ThunderWire
          </div>
        )}
      </div>
    </div>
  );
}

// EmptyState - shown before a conversation is picked
function EmptyState({ hasUsers }) {
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        color: "var(--text-gray)",
        gap: "8px",
      }}
    >
      <div style={{ fontSize: "40px" }}>💬</div>
      <div style={{ fontSize: "15px" }}>
        {hasUsers ? "Pick someone on the left to start chatting" : "Waiting for other users to join"}
      </div>
    </div>
  );
}

// MessageList - scrollable list. It follows the newest message, except while the
// user has scrolled up to read older ones; then a button offers to jump down.
function MessageList({ messages, myId, onRetry }) {
  const listRef = useRef(null);
  const following = useRef(true);
  const [hasNew, setHasNew] = useState(false);
  const last = messages.at(-1);

  const jumpDown = () => {
    listRef.current.scrollTop = listRef.current.scrollHeight;
  };
  const handleScroll = () => {
    const { scrollHeight, scrollTop, clientHeight } = listRef.current;
    following.current = scrollHeight - scrollTop - clientHeight < 40;
    if (following.current) setHasNew(false);
  };

  // The number of messages is no sign of a new one: the server sends at most 50.
  useEffect(() => {
    if (following.current || last?.sender.id === myId) jumpDown();
    else setHasNew(true);
  }, [last?.msg_id]);

  // Ticks and errors can make the list a little longer.
  useEffect(() => {
    if (following.current) jumpDown();
  });

  return (
    <div style={{ flex: 1, minHeight: 0, position: "relative", display: "flex" }}>
      {hasNew && (
        <button
          onClick={jumpDown}
          style={{
            position: "absolute",
            bottom: "12px",
            left: "50%",
            transform: "translateX(-50%)",
            backgroundColor: "var(--orange)",
            color: "white",
            border: "none",
            borderRadius: "16px",
            padding: "8px 16px",
            fontSize: "12px",
            fontWeight: "600",
            cursor: "pointer",
          }}
        >
          ↓ New message
        </button>
      )}
      <div ref={listRef} onScroll={handleScroll} style={{ flex: 1, overflowY: "auto", padding: "12px 20px 16px" }}>
        {messages.length === 0 && (
          <p style={{ textAlign: "center", color: "var(--text-gray)", fontSize: "13px", marginTop: "20px" }}>
            No messages yet. Say hi.
          </p>
        )}
        {messages.map((msg) => (
          <MessageBubble key={msg.msg_id} msg={msg} isMe={msg.sender.id === myId} onRetry={onRetry} />
        ))}
      </div>
    </div>
  );
}

// MessageBubble - renders a single message from the API:
// { msg_id, sender:{id,username}, recipient:{...}, content, delivery_status, timestamp }
// isMe = true means the logged-in user sent it (shown on right, orange)
function MessageBubble({ msg, isMe, onRetry }) {
  const wrapperStyle = {
    display: "flex",
    flexDirection: isMe ? "row-reverse" : "row",
    alignItems: "flex-end",
    gap: "10px",
    padding: "6px 6px",
  };

  const bubbleStyle = {
    maxWidth: "55%",
    padding: "12px 16px",
    borderRadius: isMe ? "18px 18px 4px 18px" : "18px 18px 18px 4px",
    backgroundColor: isMe ? "var(--orange)" : "var(--bg-card)",
    color: isMe ? "white" : "var(--text-white)",
    fontSize: "14px",
    lineHeight: "1.5",
    border: isMe ? "none" : "1px solid var(--border-color)",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  };

  const metaStyle = {
    fontSize: "11px",
    color: "var(--text-gray)",
    marginTop: "4px",
    textAlign: isMe ? "right" : "left",
    paddingLeft: isMe ? "0" : "44px",
    paddingRight: isMe ? "44px" : "0",
    overflowWrap: "anywhere",
  };

  return (
    <div>
      <div style={wrapperStyle}>
        {!isMe && (
          <Avatar initials={initialsOf(msg.sender.username)} color={colorFor(msg.sender.username)} size={34} />
        )}
        <div style={bubbleStyle}>{msg.content}</div>
        {isMe && <div style={{ width: 34 }} />}
      </div>

      <div style={metaStyle}>
        {formatTime(msg.timestamp)} · {isMe ? "You" : msg.sender.username}
        {isMe && <DeliveryStatus msg={msg} onRetry={onRetry} />}
      </div>
    </div>
  );
}

// DeliveryStatus - what UCP reported for one of my messages.
// 0 = waiting for the ACK, 1 = acknowledged by the server, 2 = not delivered
function DeliveryStatus({ msg, onRetry }) {
  const style = { marginLeft: "6px" };
  if (msg.delivery_status === 0) return <span style={style}>🕓 sending...</span>;
  if (msg.delivery_status === 1) {
    return (
      <span style={{ ...style, color: "var(--tick)" }} title="Stored and acknowledged by the server">
        ✓✓{msg.attempts > 1 && ` after ${msg.attempts} attempts`}
      </span>
    );
  }
  return (
    <span style={{ ...style, color: "var(--red)" }}>
      ⚠ {msg.error || "Not delivered"}{" "}
      <button
        onClick={() => onRetry(msg.msg_id)}
        style={{ background: "none", border: "none", color: "var(--orange)", cursor: "pointer", fontSize: "11px" }}
      >
        Retry
      </button>
    </span>
  );
}

// MessageInput - the text box at the bottom of the chat
function MessageInput({ value, onChange, onKeyDown, onSend, disabled, placeholder }) {
  const containerStyle = {
    padding: "12px 20px 20px",
    borderTop: "1px solid var(--border-color)",
  };

  const inputBarStyle = {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    backgroundColor: "var(--bg-card)",
    border: "1px solid var(--border-color)",
    borderRadius: "12px",
    padding: "10px 14px",
    opacity: disabled ? 0.6 : 1,
  };

  return (
    <div style={containerStyle}>
      <div style={inputBarStyle}>
        <input
          value={value}
          onChange={onChange}
          onKeyDown={onKeyDown}
          disabled={disabled}
          placeholder={placeholder}
          style={{
            flex: 1,
            background: "none",
            border: "none",
            outline: "none",
            color: "var(--text-white)",
            fontSize: "14px",
          }}
        />
        <button
          onClick={onSend}
          disabled={disabled}
          style={{
            backgroundColor: "var(--orange)",
            border: "none",
            borderRadius: "8px",
            color: "white",
            padding: "6px 14px",
            cursor: disabled ? "not-allowed" : "pointer",
            fontWeight: "600",
            fontSize: "13px",
          }}
        >
          Send
        </button>
      </div>
      <p style={{ fontSize: "11px", color: "var(--text-gray)", marginTop: "6px", paddingLeft: "4px" }}>
        Press Enter to send
      </p>
    </div>
  );
}

export default ChatPage;
