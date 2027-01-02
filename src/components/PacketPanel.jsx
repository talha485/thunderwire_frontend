import { useEffect, useState } from "react";
import { IconButton } from "./Icon";
import { connectionBack } from "../outbox";
import { clearPackets, usePackets } from "../packets";

const COLORS = { normal: "var(--text-light)", good: "var(--green)", bad: "var(--red)", again: "var(--orange)" };
const STATUS = { waiting: ["waiting...", "again"], confirmed: ["✓ confirmed", "good"], failed: ["✕ failed", "bad"] };

const formatMs = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`);

// PacketPanel - shows beside the chat what UCP does with every message:
// sent, lost, sent again, confirmed. Only for packets of this computer.
function PacketPanel({ onClose }) {
  const packets = usePackets();
  const [lossRate, setLossRate] = useState(0);
  useEffect(() => {
    window.ucp.getSettings().then((settings) => setLossRate(settings.lossRate));
  }, []);
  const changeLossRate = async (rate) => {
    setLossRate((await window.ucp.setLossRate(rate)).lossRate);
    if (rate < 1) connectionBack();
  };

  return (
    <aside
      aria-label="Live UCP packets"
      style={{ width: "320px", flexShrink: 0, display: "flex", flexDirection: "column", borderLeft: "1px solid var(--border-color)", backgroundColor: "var(--bg-sidebar)" }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 10px 10px 16px", minHeight: "63px", borderBottom: "1px solid var(--border-color)" }}>
        <div>
          <div style={{ fontWeight: "700", fontSize: "15px" }}>Live UCP packets</div>
          <div className="hint">Messages sent from this computer</div>
        </div>
        <IconButton name="close" label="Close the packet screen" onClick={onClose} />
      </div>

      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-color)" }}>
        <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "13px", marginBottom: "12px" }}>
          Simulated packet loss
          <select aria-label="Packet loss" value={lossRate} onChange={(e) => changeLossRate(Number(e.target.value))}>
            {[0, 0.05, 0.1, 0.2, 0.3, 0.5, 1].map((rate) => (
              <option key={rate} value={rate}>{Math.round(rate * 100)}%</option>
            ))}
          </select>
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "8px" }}>
          <Tile label="packets sent" value={packets.sent} />
          <Tile label="lost" value={packets.lost} kind="bad" />
          <Tile label="sent again" value={packets.resent} kind="again" />
          <Tile label="confirmed" value={packets.confirmed} kind="good" />
          <Tile label="failed" value={packets.failed} kind="bad" />
          <Tile label="average time" value={packets.confirmed ? formatMs(packets.confirmMs / packets.confirmed) : "-"} />
        </div>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "10px 16px" }}>
        {packets.entries.length === 0 && <p className="hint" style={{ textAlign: "center", paddingTop: "20px" }}>Send a message to see its packets.</p>}
        {packets.entries.map((entry) => <Entry key={entry.key} entry={entry} />)}
      </div>
      {packets.entries.length > 0 && (
        <button className="link-button" style={{ padding: "10px", color: "var(--text-gray)" }} onClick={clearPackets}>Clear</button>
      )}
    </aside>
  );
}

function Tile({ label, value, kind = "normal" }) {
  return (
    <div style={{ backgroundColor: "var(--bg-card)", borderRadius: "8px", padding: "8px 4px", textAlign: "center" }}>
      <div style={{ fontWeight: "700", fontSize: "16px", color: COLORS[kind] }}>{value}</div>
      <div className="hint" style={{ fontSize: "11px" }}>{label}</div>
    </div>
  );
}

function Entry({ entry }) {
  const [text, kind] = STATUS[entry.status];
  return (
    <div style={{ backgroundColor: "var(--bg-card)", borderLeft: `3px solid ${COLORS[kind]}`, borderRadius: "8px", padding: "8px 10px", marginBottom: "8px", fontSize: "12px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontWeight: "600", marginBottom: "4px" }}>
        <span>{entry.type === "HELLO" ? "Connecting" : `Message ${entry.msgId.slice(0, 8)}`}</span>
        <span style={{ color: COLORS[kind] }}>{text}</span>
      </div>
      {entry.steps.map((step, i) => (
        <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: "8px", color: COLORS[step.kind], lineHeight: 1.6 }}>
          <span>{step.text}</span>
          <span style={{ color: "var(--text-gray)", flexShrink: 0 }}>{formatMs(step.ms)}</span>
        </div>
      ))}
    </div>
  );
}

export default PacketPanel;
