import { useState } from "react";
import Avatar from "./Avatar";
import Button from "./Button";
import Dialog from "./Dialog";
import ErrorBanner from "./ErrorBanner";
import { addMembers, createGroup, leaveGroup } from "../api";
import { openChat, refresh } from "../store";

// PeoplePicker - a list with check boxes. chosen is a Set of user ids.
function PeoplePicker({ users, chosen, onChange }) {
  const [search, setSearch] = useState("");
  const toggle = (id) => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    onChange(next);
  };
  const shown = users.filter((u) => u.username.toLowerCase().includes(search.toLowerCase()));
  return (
    <>
      <input className="text-input" placeholder="Search people..." value={search} onChange={(e) => setSearch(e.target.value)} />
      <div style={{ overflowY: "auto", minHeight: "80px", maxHeight: "240px" }}>
        {shown.map((user) => (
          <label key={user.id} className="row" style={{ borderRadius: "8px" }}>
            <input type="checkbox" checked={chosen.has(user.id)} onChange={() => toggle(user.id)} />
            <Avatar user={user} size={28} />
            <span className="truncate">{user.username}</span>
          </label>
        ))}
        {shown.length === 0 && <p className="hint">Nobody to add.</p>}
      </div>
    </>
  );
}

// Runs an action of a dialog and shows its error.
function useAction() {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const run = async (action) => {
    setWorking(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err.message.replace(/^\w+: /, "")); // without the name of the field
    } finally {
      setWorking(false);
    }
  };
  return { working, error, run };
}

export function NewGroupDialog({ users, onClose }) {
  const [name, setName] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [chosen, setChosen] = useState(new Set());
  const { working, error, run } = useAction();

  const create = () =>
    run(async () => {
      const group = await createGroup(name, isPublic, [...chosen]);
      await refresh();
      openChat(`g${group.id}`);
      onClose();
    });

  return (
    <Dialog title="New channel or group" onClose={onClose}>
      <ErrorBanner message={error} />
      <input
        className="text-input"
        placeholder="Name, for example general"
        maxLength={60}
        value={name}
        autoFocus
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && name.trim() && !working && create()}
      />
      <div>
        {[
          [true, "Channel", "everyone can find it and join"],
          [false, "Private group", "only people who are added see it"],
        ].map(([value, title, text]) => (
          <label key={title} className="row">
            <input type="radio" name="kind" checked={isPublic === value} onChange={() => setIsPublic(value)} />
            <span>
              <strong>{title}</strong> <span className="hint">{text}</span>
            </span>
          </label>
        ))}
      </div>
      <PeoplePicker users={users} chosen={chosen} onChange={setChosen} />
      <Button onClick={create} disabled={working || !name.trim()}>Create</Button>
    </Dialog>
  );
}

export function MembersDialog({ group, users, me, onClose }) {
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState(new Set());
  const { working, error, run } = useAction();
  const members = [me, ...users].filter((u) => group.members.includes(u.id));

  const add = () =>
    run(async () => {
      await addMembers(group.id, [...chosen]);
      await refresh();
      setAdding(false);
      setChosen(new Set());
    });
  const leave = () =>
    run(async () => {
      await leaveGroup(group.id);
      openChat(null);
      await refresh();
      onClose();
    });

  return (
    <Dialog title={adding ? `Add people to ${group.name}` : `${group.name}: ${members.length} members`} onClose={onClose}>
      <ErrorBanner message={error} />
      {adding ? (
        <>
          <PeoplePicker users={users.filter((u) => !group.members.includes(u.id))} chosen={chosen} onChange={setChosen} />
          <Button onClick={add} disabled={working || chosen.size === 0}>Add</Button>
        </>
      ) : (
        <>
          <div style={{ overflowY: "auto", maxHeight: "300px" }}>
            {members.map((user) => (
              <div key={user.id} className="row" style={{ cursor: "default" }}>
                <Avatar user={user} size={30} online={user.online} />
                <span className="truncate">{user.username}{user.id === me.id && " (you)"}</span>
              </div>
            ))}
          </div>
          <Button onClick={() => setAdding(true)}>Add people</Button>
          <Button variant="secondary" onClick={leave} disabled={working} style={{ color: "var(--red)" }}>
            Leave this {group.is_public ? "channel" : "group"}
          </Button>
        </>
      )}
    </Dialog>
  );
}

// GroupSign - stands where a person has their photo
export function GroupSign({ isPublic, size = 34 }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "10px",
        backgroundColor: "var(--bg-hover)",
        color: "var(--text-light)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontWeight: "700",
        flexShrink: 0,
      }}
    >
      {isPublic ? "#" : "🔒"}
    </div>
  );
}
