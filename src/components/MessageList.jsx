import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Attachment from "./Attachment";
import Avatar from "./Avatar";
import EmojiPicker, { QUICK } from "./EmojiPicker";
import { IconButton } from "./Icon";
import MessageMenu from "./MessageMenu";
import { deleteMessage, hideMessage, react } from "../api";
import { jumpDone, loadOlder, openMessage, refresh, removeMessage } from "../store";
import { formatDay, formatTime, splitLinks } from "../utils";

// MessageList - the scrollable messages of one chat. It follows the newest message,
// except while the user reads older ones; then a button offers to jump down.
function MessageList({ chat, messages, hasOlder, jump, me, onReply, onEdit, onRetry, onDiscard, onError }) {
  const listRef = useRef(null);
  const following = useRef(true);
  const [hasNew, setHasNew] = useState(false);
  const [foundId, setFoundId] = useState(null);
  const last = messages.at(-1);
  const firstId = messages[0]?.msg_id;

  const jumpDown = () => {
    listRef.current.scrollTop = listRef.current.scrollHeight;
  };
  const handleScroll = () => {
    const { scrollHeight, scrollTop, clientHeight } = listRef.current;
    following.current = scrollHeight - scrollTop - clientHeight < 40;
    if (following.current) setHasNew(false);
    if (scrollTop < 200 && hasOlder) loadOlder(chat.key);
  };

  // Older messages are put in above: keep what the user was looking at in place.
  const before = useRef({ firstId, height: 0 });
  useLayoutEffect(() => {
    const list = listRef.current;
    if (before.current.firstId && before.current.firstId !== firstId && !following.current) {
      list.scrollTop += list.scrollHeight - before.current.height;
    }
    before.current = { firstId, height: list.scrollHeight };
  });

  const newest = useRef(0);
  useEffect(() => {
    const isNew = last && !(last.id <= newest.current); // not if the last one was deleted for me
    newest.current = Math.max(newest.current, last?.id ?? 0);
    if (following.current || (last?.sender.id === me.id && !last.id)) jumpDown(); // !last.id: I just sent it
    else if (isNew) setHasNew(true);
  }, [last?.msg_id]);

  // Ticks and errors can make the list a little longer.
  useEffect(() => {
    if (following.current) jumpDown();
  });

  // Search results and quoted messages.
  useEffect(() => {
    if (jump?.chat !== chat.key) return;
    const target = listRef.current.querySelector(`[data-id="${jump.id}"]`);
    if (!target) return;
    following.current = false;
    target.scrollIntoView({ block: "center" });
    setFoundId(jump.id);
    jumpDone();
  }, [jump]);

  // "Seen" stands only under the last of my messages that the other person has seen.
  const seen = chat.user?.seen ?? 0;
  const lastSeen = messages.findLast((m) => m.sender.id === me.id && m.id && m.id <= seen)?.id;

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
            zIndex: 3,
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
      <div ref={listRef} onScroll={handleScroll} style={{ flex: 1, minWidth: 0, overflowX: "hidden", overflowY: "auto", padding: "12px 20px 16px" }}>
        {hasOlder && (
          <p style={{ textAlign: "center" }}>
            <button className="link-button" onClick={() => loadOlder(chat.key)} style={{ color: "var(--text-gray)" }}>
              Show older messages
            </button>
          </p>
        )}
        {messages.length === 0 && (
          <p className="hint" style={{ textAlign: "center", marginTop: "20px" }}>No messages yet. Say hi.</p>
        )}
        {messages.map((msg, i) => {
          const day = formatDay(msg.timestamp);
          return (
            <div key={msg.msg_id}>
              {(i === 0 || day !== formatDay(messages[i - 1].timestamp)) && (
                <div className="hint" style={{ textAlign: "center", margin: "14px 0 8px", fontWeight: "600" }}>{day}</div>
              )}
              {msg.is_call ? (
                <CallLine msg={msg} isMe={msg.sender.id === me.id} />
              ) : (
                <Message
                  msg={msg}
                  me={me}
                  chat={chat}
                  found={msg.id !== undefined && msg.id === foundId}
                  seen={msg.id !== undefined && msg.id === lastSeen}
                  {...{ onReply, onEdit, onRetry, onDiscard, onError }}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CallLine({ msg, isMe }) {
  const missed = msg.content.startsWith("Missed");
  return (
    <div data-id={msg.id} className="hint" style={{ textAlign: "center", margin: "10px 0" }}>
      <span style={{ color: missed && !isMe ? "var(--red)" : undefined }}>
        {msg.content.toLowerCase().includes("video") ? "📹" : "📞"}{" "}
        {missed && isMe ? msg.content.replace("Missed", "Unanswered") : msg.content}
      </span>{" "}
      · {formatTime(msg.timestamp)}
    </div>
  );
}

// Message - one message from the API, or one of mine that is still on its way
// (from the outbox; it has no id yet).
function Message({ msg, me, chat, found, seen, onReply, onEdit, onRetry, onDiscard, onError }) {
  const [picking, setPicking] = useState(false);
  const [menuAt, setMenuAt] = useState(null); // where the menu is open
  const isMe = msg.sender.id === me.id;
  const stored = msg.id !== undefined;
  const deleted = Boolean(msg.deleted_at);

  const run = (action) => action.catch((err) => onError(err.message));
  const pick = (emoji) => {
    setPicking(false);
    run(react(msg.msg_id, emoji));
  };

  const hide = async () => {
    await hideMessage(msg.msg_id);
    removeMessage(msg.id, msg.msg_id);
    refresh();
  };
  const choices = [
    !deleted && { label: "Reply", action: () => onReply(msg) },
    !deleted && !msg.attachment && { label: "Copy text", action: () => run(navigator.clipboard.writeText(msg.content)) },
    !deleted && isMe && !msg.attachment && { label: "Edit", action: () => onEdit(msg) },
    { label: "Delete for me", action: () => run(hide()), danger: true },
    !deleted && isMe && { label: "Delete for everyone", action: () => run(deleteMessage(msg.msg_id)), danger: true },
  ].filter(Boolean);

  const bubbleStyle = {
    maxWidth: "100%",
    padding: "12px 16px",
    borderRadius: isMe ? "18px 18px 4px 18px" : "18px 18px 18px 4px",
    backgroundColor: deleted ? "transparent" : isMe ? "var(--orange)" : "var(--bg-card)",
    color: deleted ? "var(--text-gray)" : isMe ? "white" : "var(--text-white)",
    fontStyle: deleted ? "italic" : "normal",
    fontSize: "14px",
    lineHeight: "1.5",
    border: isMe && !deleted ? "none" : "1px solid var(--border-color)",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  };

  return (
    <div
      data-id={msg.id}
      className={`message${found ? " found" : ""}`}
      onContextMenu={(e) => {
        if (!stored) return;
        e.preventDefault();
        setMenuAt({ x: e.clientX, y: e.clientY });
      }}
      style={{ display: "flex", flexDirection: isMe ? "row-reverse" : "row", gap: "10px", padding: "5px 6px", borderRadius: "10px" }}
    >
      {!isMe && (
        <div style={{ alignSelf: "flex-start" }}>
          <Avatar user={chat.user ?? msg.sender} size={34} />
        </div>
      )}
      <div style={{ maxWidth: "75%", minWidth: 0, display: "flex", flexDirection: "column", alignItems: isMe ? "flex-end" : "flex-start" }}>
        {chat.group && !isMe && (
          <div style={{ fontSize: "12px", fontWeight: "600", color: "var(--text-light)", margin: "0 4px 3px" }}>{msg.sender.username}</div>
        )}
        <div style={bubbleStyle}>
          {msg.reply_to && !deleted && <Quote message={msg.reply_to} chat={chat} light={isMe} />}
          {deleted ? "This message was deleted" : msg.attachment ? <Attachment file={msg.attachment} /> : <Text text={msg.content} />}
        </div>

        {msg.reactions?.length > 0 && <Reactions list={msg.reactions} me={me} onToggle={pick} />}

        <div style={{ fontSize: "11px", color: "var(--text-gray)", marginTop: "4px", padding: "0 4px", overflowWrap: "anywhere" }}>
          {formatTime(msg.timestamp)}
          {msg.edited_at && !deleted && " · edited"}
          {isMe && !deleted && <DeliveryStatus msg={msg} seen={seen} onRetry={onRetry} onDiscard={onDiscard} />}
        </div>
      </div>

      {stored && (
        <div className={`actions${picking || menuAt ? " open" : ""}`} style={{ [isMe ? "right" : "left"]: isMe ? "6px" : "50px" }}>
          {!deleted && <IconButton name="smile" label="React" size={15} onClick={() => setPicking(!picking)} />}
          {!deleted && <IconButton name="reply" label="Reply" size={15} onClick={() => onReply(msg)} />}
          <IconButton
            name="more"
            label="More: edit, copy, delete"
            size={15}
            onClick={(e) => {
              const { left, bottom } = e.currentTarget.getBoundingClientRect();
              setMenuAt({ x: left, y: bottom + 4 });
            }}
          />
          {menuAt && <MessageMenu at={menuAt} items={choices} onClose={() => setMenuAt(null)} />}
          {picking && <ReactionPicker onPick={pick} onClose={() => setPicking(false)} right={isMe} />}
        </div>
      )}
    </div>
  );
}

function ReactionPicker({ onPick, onClose, right }) {
  const [all, setAll] = useState(false);
  const place = { bottom: "34px", [right ? "right" : "left"]: 0 };
  // The key makes a new panel, which watches for clicks outside again.
  if (all) return <EmojiPicker key="all" onPick={onPick} onClose={onClose} style={place} />;
  return (
    <div
      style={{
        position: "absolute", zIndex: 5, display: "flex", padding: "4px", borderRadius: "20px", ...place,
        backgroundColor: "var(--bg-card)", border: "1px solid var(--border-color)", boxShadow: "0 4px 14px rgba(0,0,0,0.3)",
      }}
    >
      {QUICK.map((emoji) => (
        <button key={emoji} className="icon-button" style={{ fontSize: "18px", padding: "4px 6px" }} onClick={() => onPick(emoji)}>{emoji}</button>
      ))}
      <IconButton name="plus" label="More emoji" size={16} onClick={() => setAll(true)} />
    </div>
  );
}

// The same emoji of several people is one button: "👍 3".
function Reactions({ list, me, onToggle }) {
  const people = new Map();
  for (const { emoji, user } of list) people.set(emoji, [...(people.get(emoji) ?? []), user]);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "4px" }}>
      {[...people].map(([emoji, users]) => (
        <button
          key={emoji}
          className={`reaction${users.some((u) => u.id === me.id) ? " mine" : ""}`}
          title={users.map((u) => u.username).join(", ")}
          onClick={() => onToggle(emoji)}
        >
          {emoji} {users.length}
        </button>
      ))}
    </div>
  );
}

// The message that is answered; a click jumps to it.
function Quote({ message, chat, light }) {
  return (
    <div
      onClick={() => message.id && openMessage(chat.key, message.id)}
      style={{
        borderLeft: `3px solid ${light ? "rgba(255,255,255,0.7)" : "var(--orange)"}`,
        backgroundColor: light ? "rgba(0,0,0,0.12)" : "var(--bg-hover)",
        borderRadius: "6px",
        padding: "5px 10px",
        marginBottom: "8px",
        fontSize: "12px",
        cursor: message.id ? "pointer" : "default",
      }}
    >
      <div style={{ fontWeight: "700" }}>{message.sender.username}</div>
      <div className="truncate" style={{ maxWidth: "320px" }}>{message.deleted_at ? "Deleted message" : message.content}</div>
    </div>
  );
}

function Text({ text }) {
  return splitLinks(text).map((part, i) =>
    part.link ? (
      <a key={i} href={part.link} target="_blank" rel="noreferrer" style={{ color: "inherit" }}>{part.link}</a>
    ) : (
      <span key={i}>{part.text}</span>
    ));
}

// DeliveryStatus - what UCP reported for one of my messages.
// 0 = waiting for the ACK, 1 = acknowledged by the server, 2 = not delivered
function DeliveryStatus({ msg, seen, onRetry, onDiscard }) {
  const style = { marginLeft: "6px" };
  if (msg.delivery_status === 0) return <span style={style}>🕓 sending...</span>;
  if (msg.delivery_status === 1) {
    return (
      <span style={{ ...style, color: "var(--tick)" }} title="Stored and acknowledged by the server">
        ✓✓{msg.attempts > 1 && ` after ${msg.attempts} attempts`}{seen && " · Seen"}
      </span>
    );
  }
  return (
    <span style={{ ...style, color: "var(--red)" }}>
      ⚠ {msg.error || "Not delivered"}{msg.waiting && ", will be sent automatically"}{" "}
      <button className="link-button" onClick={() => onRetry(msg.msg_id)} style={{ color: "var(--orange)", fontSize: "11px" }}>Retry</button>
      {" · "}
      <button className="link-button" onClick={() => onDiscard(msg.msg_id)} style={{ color: "var(--text-gray)", fontSize: "11px" }}>Remove</button>
    </span>
  );
}

export default MessageList;
