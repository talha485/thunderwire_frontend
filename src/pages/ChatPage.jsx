import { useEffect, useRef, useState } from "react";
import Avatar from "../components/Avatar";
import Composer from "../components/Composer";
import ErrorBanner from "../components/ErrorBanner";
import { GroupSign, MembersDialog, NewGroupDialog } from "../components/Groups";
import { IconButton } from "../components/Icon";
import MessageList from "../components/MessageList";
import PacketPanel from "../components/PacketPanel";
import Sidebar from "../components/Sidebar";
import { clearSession, editMessage, getCurrentUser, getToken, sendTyping } from "../api";
import { startCall, useCall } from "../call";
import { discardMessage, mergeMessages, retryMessage, sendMessage, textTooLong, useOutbox } from "../outbox";
import { findChat, typingNames, useStore } from "../store";
import { dropUploads, retryUploads, sendFiles, useUploads } from "../uploads";
import { presenceText } from "../utils";

const TYPING_EVERY_MS = 3000;
const PACKETS_KEY = "tw_packets"; // the packet screen stays open or closed

let drafts = {}; // chat -> text that was not sent yet; not in the page, so it survives a visit to Settings
export const clearDrafts = () => (drafts = {});

// ChatPage - Screen 4, the main page after signing in. The data is in store.js
// (from the server) and outbox.js (my messages that are still on their way).
function ChatPage({ navigate }) {
  const store = useStore();
  const outbox = useOutbox();
  const me = store.me ?? getCurrentUser();
  const chat = findChat(store, store.active);
  const [chosen, setMode] = useState(null); // { chat, reply: message } or { chat, edit: message }
  const mode = chosen?.chat === store.active ? chosen : null; // never in another chat
  const [problem, setProblem] = useState("");
  const uploads = useUploads();
  const [dialog, setDialog] = useState(""); // "new" or "members"
  const typedAt = useRef(0);
  const [packets, setPackets] = useState(() => Boolean(window.ucp) && localStorage.getItem(PACKETS_KEY) === "1");
  const showPackets = (show) => {
    setPackets(show);
    localStorage.setItem(PACKETS_KEY, show ? "1" : "0");
  };

  // Nothing half-done may end up in another chat.
  useEffect(() => {
    setMode(null);
    setProblem("");
    typedAt.current = 0;
  }, [store.active]);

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

  // Returns false if the text was not accepted and must stay in the box.
  const handleSend = (text) => {
    setProblem("");
    if (textTooLong(text)) {
      setProblem("This message is too long for one UCP packet. Please split it.");
      return false;
    }
    if (mode?.edit) {
      // The text stays in the box until the server has it.
      editMessage(mode.edit.msg_id, text).then(
        () => setMode((current) => (current === chosen ? null : current)),
        (err) => setProblem(err.message));
      return false;
    }
    trackSend((token) => sendMessage({ me, chat: chat.key, text, replyTo: mode?.reply, token }));
    setMode(null);
    typedAt.current = 0;
    return true;
  };

  const handleFiles = (files) => {
    if (!chat) return;
    sendFiles({ me, chat: chat.key, files, replyTo: mode?.reply });
    if (!mode?.edit) setMode(null);
  };

  // Files can be dropped anywhere on the window. Without this, the window would
  // show the dropped file instead of the app.
  const dropFiles = (e) => {
    e.preventDefault();
    if (e.type === "drop" && e.dataTransfer.files.length) handleFiles([...e.dataTransfer.files]);
  };

  const handleTyping = () => {
    if (Date.now() - typedAt.current < TYPING_EVERY_MS) return;
    typedAt.current = Date.now();
    sendTyping(chat.key).catch(() => {}); // not important
  };

  const loaded = chat && store.chats[chat.key];
  return (
    <div onDragOver={dropFiles} onDrop={dropFiles} style={{ display: "flex", height: "100vh", backgroundColor: "var(--bg-main)" }}>
      <Sidebar me={me} onSettings={() => navigate("settings")} onNewGroup={() => setDialog("new")} />

      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        <ChatHeader chat={chat} onMembers={() => setDialog("members")} onPackets={() => showPackets(!packets)} />

        {(uploads.problem || uploads.failed.length > 0) && (
          <div style={{ padding: "10px 20px 0" }}>
            <ErrorBanner message={[uploads.problem, uploads.failed.length > 0 && `Not sent: ${uploads.failed.map((f) => f.file.name).join(", ")}`].filter(Boolean).join(" ")} />
            <div style={{ display: "flex", gap: "14px", padding: "6px 4px 0" }}>
              {uploads.failed.length > 0 && <button className="link-button" onClick={retryUploads}>Send again</button>}
              <button className="link-button" onClick={dropUploads}>{uploads.failed.length > 0 ? "Do not send" : "OK"}</button>
            </div>
          </div>
        )}

        {(problem || store.error) && (
          <div style={{ padding: "10px 20px 0" }}>
            <ErrorBanner message={problem || store.error} />
          </div>
        )}

        {chat ? (
          <>
            {loaded ? (
              <MessageList
                key={chat.key}
                chat={chat}
                messages={mergeMessages(loaded.messages, outbox, me.id, chat.key)}
                hasOlder={loaded.hasOlder}
                jump={store.jump}
                me={me}
                onReply={(reply) => setMode({ chat: chat.key, reply })}
                onEdit={(edit) => setMode({ chat: chat.key, edit })}
                onRetry={(msgId) => trackSend((token) => retryMessage(msgId, token))}
                onDiscard={discardMessage}
                onError={setProblem}
              />
            ) : (
              <p className="hint" style={{ flex: 1, textAlign: "center", paddingTop: "30px" }}>Loading...</p>
            )}
            <Composer
              key={`box-${chat.key}`}
              name={chat.group ? `#${chat.name}` : chat.name}
              draft={drafts[chat.key] ?? ""}
              onDraft={(text) => (drafts[chat.key] = text)}
              mode={mode}
              onCancelMode={() => setMode(null)}
              onSend={handleSend}
              onFiles={handleFiles}
              onTyping={handleTyping}
              onError={setProblem}
              uploading={uploads.sending}
            />
          </>
        ) : (
          <EmptyState loaded={store.loaded} hasUsers={store.users.length > 0} />
        )}
      </div>

      {packets && <PacketPanel onClose={() => showPackets(false)} />}

      {dialog === "new" && <NewGroupDialog users={store.users} onClose={() => setDialog("")} />}
      {dialog === "members" && chat?.group && (
        <MembersDialog group={chat.group} users={store.users} me={me} onClose={() => setDialog("")} />
      )}
    </div>
  );
}

// ChatHeader - who you are talking to, what they are doing, and the call buttons
function ChatHeader({ chat, onMembers, onPackets }) {
  const call = useCall();
  const canCall = Boolean(window.desktop) && ["idle", "ended"].includes(call.status);
  const typing = chat ? typingNames(chat.key) : [];

  const details = () => {
    if (typing.length) return chat.group ? `${typing.join(", ")} typing...` : "typing...";
    if (chat.group) return `${chat.group.is_public ? "channel" : "private group"}, ${chat.group.members.length} members`;
    return [presenceText(chat.user), chat.user.status].filter(Boolean).join(" · ");
  };

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "12px",
        padding: "10px 20px",
        borderBottom: "1px solid var(--border-color)",
        flexShrink: 0,
        minHeight: "63px",
      }}
    >
      {chat ? (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
            {chat.user ? <Avatar user={chat.user} size={36} /> : <GroupSign isPublic={chat.group.is_public} size={36} />}
            <div style={{ minWidth: 0 }}>
              <div className="truncate" style={{ fontWeight: "700", fontSize: "16px" }}>{chat.name}</div>
              <div className="hint truncate" style={{ color: typing.length ? "var(--orange)" : undefined }}>{details()}</div>
            </div>
          </div>
          <div style={{ display: "flex", gap: "4px" }}>
            {window.ucp && <IconButton name="activity" label="Live UCP packets" onClick={onPackets} />}
            {chat.user ? (
              <>
                <IconButton name="phone" label="Voice call" disabled={!canCall} onClick={() => startCall(chat.user, false)} />
                <IconButton name="video" label="Video call" disabled={!canCall} onClick={() => startCall(chat.user, true)} />
              </>
            ) : (
              <IconButton name="users" label="Members" onClick={onMembers} />
            )}
          </div>
        </>
      ) : (
        <div style={{ fontWeight: "700", fontSize: "16px", color: "var(--text-gray)" }}>ThunderWire</div>
      )}
    </div>
  );
}

// EmptyState - shown before a chat is picked
function EmptyState({ loaded, hasUsers }) {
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
        {!loaded ? "Loading..." : hasUsers ? "Pick someone on the left to start chatting" : "Waiting for other users to join"}
      </div>
    </div>
  );
}

export default ChatPage;
