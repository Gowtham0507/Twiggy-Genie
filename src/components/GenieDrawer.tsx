"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { LoginPromptModal } from "./LoginPromptModal";
import { RazorpayUpiModal, type MockRazorpayResult } from "./RazorpayUpiModal";
import { SafeText } from "./SafeText";
import { VoiceControls, speakText } from "./VoiceControls";

interface ToolTraceItem {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  durationMs: number;
}

interface PendingPreview {
  confirmationId: string;
  total: number;
  etaMinutes: number;
  address: string;
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }>;
  stage: "awaiting_first_yes" | "awaiting_high_value_yes";
}

interface ChatMsg {
  id: string;
  role: "user" | "assistant";
  content: string;
  tool_trace?: ToolTraceItem[];
}

interface LiveOrder {
  order_id: string;
  status: string;
  total: number;
  eta_minutes: number;
}

export function GenieDrawer() {
  const pathname = usePathname();
  const hideFab =
    pathname?.startsWith("/chat") ||
    pathname?.startsWith("/login") ||
    pathname?.startsWith("/signup");

  const [open, setOpen] = useState(false);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [loginPrompt, setLoginPrompt] = useState(false);

  const [chatId, setChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [preview, setPreview] = useState<PendingPreview | null>(null);
  const [liveOrder, setLiveOrder] = useState<LiveOrder | null>(null);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [streamTools, setStreamTools] = useState<ToolTraceItem[]>([]);
  const [error, setError] = useState("");
  const [muted, setMuted] = useState(true);
  const [upiOpen, setUpiOpen] = useState(false);
  const [lastPayment, setLastPayment] = useState<MockRazorpayResult | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sseRef = useRef<EventSource | null>(null);

  useEffect(() => {
    fetch("/api/profile")
      .then((r) => setAuthed(r.ok))
      .catch(() => setAuthed(false));
  }, [pathname]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, streamText, preview, liveOrder]);

  useEffect(() => {
    return () => {
      sseRef.current?.close();
    };
  }, []);

  const ensureActiveChat = useCallback(async () => {
    if (chatId) return chatId;
    const listRes = await fetch("/api/chats");
    if (listRes.ok) {
      const list = await listRes.json();
      const first = list.chats?.[0];
      if (first?.id) {
        setChatId(first.id);
        const dRes = await fetch(`/api/chats/${first.id}`);
        if (dRes.ok) {
          const detail = await dRes.json();
          setMessages((detail.messages ?? []).filter((m: ChatMsg) => m.role === "user" || m.role === "assistant"));
          setPreview(detail.state?.pendingPreview ?? null);
        }
        return first.id as string;
      }
    }
    const cRes = await fetch("/api/chats", { method: "POST" });
    if (!cRes.ok) return null;
    const { id } = await cRes.json();
    setChatId(id);
    return id as string;
  }, [chatId]);

  const watchOrder = useCallback((orderId: string, initial?: LiveOrder) => {
    sseRef.current?.close();
    if (initial) setLiveOrder(initial);
    const es = new EventSource(`/api/orders/${orderId}/stream`);
    sseRef.current = es;
    es.addEventListener("status", (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as LiveOrder;
        setLiveOrder(data);
        if (data.status === "DELIVERED" || data.status === "CANCELLED") es.close();
      } catch {
        // ignore
      }
    });
  }, []);

  async function handleOpenClick() {
    if (authed === false) {
      setLoginPrompt(true);
      return;
    }
    if (authed === null) {
      const r = await fetch("/api/profile");
      if (!r.ok) {
        setAuthed(false);
        setLoginPrompt(true);
        return;
      }
      setAuthed(true);
    }
    setOpen(true);
    void ensureActiveChat();
  }

  async function send(text: string, confirmClick = false) {
    const trimmed = text.trim();
    if (!trimmed || streaming) return;
    const cid = await ensureActiveChat();
    if (!cid) return;

    setError("");
    setInput("");
    setStreaming(true);
    setStreamText("");
    setStreamTools([]);
    setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: "user", content: trimmed }]);

    try {
      const res = await fetch(`/api/chats/${cid}/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: trimmed, confirm_click: confirmClick }),
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}));
        setError(err.message ?? "Could not send message.");
        setStreaming(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let acc = "";
      const accTools: ToolTraceItem[] = [];

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split("\n\n");
        buf = frames.pop() ?? "";

        for (const f of frames) {
          const line = f.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          const ev = JSON.parse(line.slice(6));
          if (ev.type === "text-delta" && ev.text) {
            acc += ev.text;
            setStreamText(acc);
          } else if (ev.type === "tool-call" && ev.name) {
            accTools.push({ name: ev.name, args: ev.args ?? {}, result: null, isError: false, durationMs: 0 });
            setStreamTools([...accTools]);
          } else if (ev.type === "tool-result" && ev.name) {
            const i = accTools.findLastIndex((t) => t.name === ev.name && t.result === null);
            if (i !== -1 && accTools[i]) accTools[i] = { ...accTools[i], result: ev.result, isError: Boolean(ev.isError) };
            setStreamTools([...accTools]);
          } else if (ev.type === "preview" && ev.preview) {
            setPreview(ev.preview);
          } else if (ev.type === "order-placed" && ev.order) {
            setPreview(null);
            watchOrder(ev.order.order_id, ev.order);
          } else if (ev.type === "error") {
            setError(ev.message ?? "Error");
          } else if (ev.type === "done") {
            setMessages((prev) => [
              ...prev,
              { id: `a_${Date.now()}`, role: "assistant", content: ev.text ?? acc, tool_trace: ev.toolTrace ?? accTools },
            ]);
            setPreview(ev.state?.pendingPreview ?? null);
            setStreamText("");
            setStreamTools([]);
            speakText(ev.text ?? acc, muted);
          }
        }
      }
    } catch {
      setError("Network error while streaming reply.");
    } finally {
      setStreaming(false);
    }
  }

  if (hideFab) return null;

  return (
    <>
      {!open && (
        <button
          type="button"
          className="genie-fab"
          aria-label="Open Genie AI ordering chat"
          onClick={() => void handleOpenClick()}
        >
          <span className="genie-fab-dot" aria-hidden="true" />
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span>Ask Genie</span>
        </button>
      )}

      {open && (
        <aside className="genie-drawer" aria-label="Genie AI Assistant">
          <div className="genie-drawer-header">
            <div>
              <div style={{ fontWeight: 800, fontSize: 15 }}>Genie Assistant</div>
              <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                Diet &amp; allergen locked · Orders via MCP
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Link href="/chat" className="btn btn-secondary btn-sm" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => setOpen(false)}>
                Expand
              </Link>
              <button
                type="button"
                className="icon-close-btn"
                aria-label="Close Genie chat"
                onClick={() => setOpen(false)}
              >
                ×
              </button>
            </div>
          </div>

          <div className="genie-drawer-body" ref={scrollRef}>
            {messages.length === 0 && !streaming && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <p style={{ fontSize: 13, color: "var(--ink-secondary)", margin: 0 }}>
                  Ask in English or Hinglish. I&apos;ll search safe dishes and show a preview before
                  charging anything.
                </p>
                {[
                  "Spicy veg under ₹300 in 30 min, no peanuts",
                  "Something nice",
                  "What's my usual order?",
                ].map((q) => (
                  <button
                    key={q}
                    type="button"
                    className="chip-btn"
                    style={{ textAlign: "left" }}
                    onClick={() => void send(q)}
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}

            {messages.map((m) => (
              <div key={m.id} className={`msg-row ${m.role === "user" ? "msg-user" : "msg-assistant"}`} style={{ maxWidth: "92%" }}>
                {m.role === "assistant" && m.tool_trace && m.tool_trace.length > 0 && (
                  <details className="tool-trace">
                    <summary>{m.tool_trace.length} MCP tool call{m.tool_trace.length === 1 ? "" : "s"}</summary>
                    <div className="tool-trace-body">
                      {m.tool_trace.map((t, i) => (
                        <div key={i} style={{ fontSize: 11 }}>
                          <strong style={{ color: t.isError ? "var(--danger)" : "var(--ink)" }}>{t.name}</strong>
                          <span style={{ color: "var(--ink-muted)" }}> {t.durationMs ? `(${t.durationMs}ms)` : ""}</span>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
                <div className="msg-bubble" style={{ fontSize: 13, padding: "9px 12px" }}>
                  <SafeText text={m.content} />
                </div>
              </div>
            ))}

            {streaming && (
              <div className="msg-row msg-assistant" style={{ maxWidth: "92%" }}>
                {streamTools.length > 0 && (
                  <div className="badge badge-brand" style={{ fontSize: 11 }}>
                    Running {streamTools[streamTools.length - 1]?.name}...
                  </div>
                )}
                <div className="msg-bubble" style={{ fontSize: 13, padding: "9px 12px" }}>
                  {streamText ? <SafeText text={streamText} /> : "Thinking..."}
                </div>
              </div>
            )}

            {preview && !streaming && (
              <div className="card" style={{ padding: 12, borderColor: preview.stage === "awaiting_high_value_yes" ? "#f59e0b" : "var(--brand-border)" }}>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>
                  {preview.stage === "awaiting_high_value_yes"
                    ? "High-Value Second Confirm (> ₹2,000)"
                    : `Preview · ₹${preview.total} · ${preview.etaMinutes} min`}
                </div>
                <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 8 }}>
                  {preview.items.map((it) => `${it.name} × ${it.quantity}`).join(", ")}
                </div>
                {lastPayment && (
                  <div style={{ fontSize: 11, color: "var(--veg)", marginBottom: 6 }}>
                    Mock UPI captured: <code>{lastPayment.payment_id}</code>
                  </div>
                )}
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {preview.stage === "awaiting_high_value_yes" ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ flex: 1 }}
                      onClick={() => void send("Yes, place high-value order", true)}
                    >
                      Confirm ₹{preview.total}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ flex: 1 }}
                        onClick={() => setUpiOpen(true)}
                      >
                        Pay Now (UPI)
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ flex: 1 }}
                        onClick={() => void send("Confirm order (Pay Later)", true)}
                      >
                        Pay Later
                      </button>
                    </>
                  )}
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setInput("Change ")}>
                    Change
                  </button>
                </div>
              </div>
            )}

            {liveOrder && (
              <div className="card" style={{ padding: 12, background: "var(--veg-soft)", borderColor: "var(--veg-border)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13 }}>
                  <strong>Live Order</strong>
                  <span className="badge badge-veg">{liveOrder.status}</span>
                </div>
                <div style={{ fontSize: 12, color: "var(--ink-secondary)", margin: "4px 0 8px" }}>
                  ₹{liveOrder.total} · ETA {liveOrder.eta_minutes} min
                </div>
                <Link
                  href={`/orders/${liveOrder.order_id}`}
                  className="btn btn-primary btn-sm"
                  style={{ width: "100%" }}
                  onClick={() => setOpen(false)}
                >
                  Open Live Map &amp; Tracking
                </Link>
              </div>
            )}

            {error && <div className="alert alert-error" style={{ fontSize: 12, marginBottom: 0 }}>{error}</div>}
          </div>

          <form
            className="genie-drawer-footer"
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            <VoiceControls
              disabled={streaming}
              muted={muted}
              onToggleMute={() => setMuted((m) => !m)}
              onTranscript={(t) => void send(t)}
            />
            <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
              <input
                className="input"
                style={{ padding: "8px 10px", fontSize: 13 }}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={streaming}
                placeholder="Order food or ask Genie..."
              />
              <button type="submit" disabled={streaming || !input.trim()} className="btn btn-primary btn-sm">
                Send
              </button>
            </div>
          </form>
        </aside>
      )}

      <LoginPromptModal
        open={loginPrompt}
        title="Log in to use Genie"
        reason="Sign in to chat with Genie, apply your dietary & allergen locks, and place orders."
        nextPath={pathname || "/"}
        onClose={() => setLoginPrompt(false)}
      />

      {preview && (
        <RazorpayUpiModal
          open={upiOpen}
          amount={preview.total}
          onClose={() => setUpiOpen(false)}
          onSuccess={(pay) => {
            setLastPayment(pay);
            setUpiOpen(false);
            void send("Confirm order", true);
          }}
        />
      )}
    </>
  );
}
