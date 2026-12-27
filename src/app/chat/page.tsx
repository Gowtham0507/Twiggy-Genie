"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Navbar } from "@/components/Navbar";
import { RazorpayUpiModal, type MockRazorpayResult } from "@/components/RazorpayUpiModal";
import { SafeText } from "@/components/SafeText";
import { VoiceControls, speakText } from "@/components/VoiceControls";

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
  expiresAt: string;
  stage: "awaiting_first_yes" | "awaiting_high_value_yes";
}

interface ChatSummary {
  id: string;
  title: string;
  has_pending_preview: boolean;
  updated_at: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  tool_trace?: ToolTraceItem[];
}

interface CartView {
  items: Array<{
    dish_id: string;
    name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
    veg_type: string;
    spice_level: number;
    allergens: string[];
  }>;
  total: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
  } | null;
  eta_minutes: number | null;
  active_constraints: {
    diet: string;
    excluded_allergens: string[];
    max_total: number | null;
    profile_budget: number | null;
    allow_over_budget: boolean;
  };
  over_budget: boolean;
  warnings: string[];
}

interface LiveOrder {
  order_id: string;
  restaurant_name?: string;
  status: string;
  total: number;
  eta_minutes: number;
}

const QUICK_PROMPTS = [
  "Order something spicy under ₹300 in 30 minutes, no peanuts",
  "Suggest a light lunch",
  "Something nice",
  "Make it two",
];

function summarizeToolResult(name: string, result: unknown, isError: boolean): string {
  const r = (result ?? {}) as Record<string, unknown>;
  if (isError) {
    return `${String(r.code ?? "ERROR")}: ${String(r.message ?? "Tool failed")}`;
  }
  if (name === "search_restaurants") {
    return `${String(r.total_matches ?? 0)} match(es) in ${String(r.city ?? "city")}`;
  }
  if (name === "get_menu") {
    const dishes = (r.dishes ?? []) as Array<{ allowed?: boolean }>;
    const allowed = dishes.filter((d) => d.allowed).length;
    return `${allowed}/${dishes.length} dishes allowed`;
  }
  if (name === "add_to_cart" || name === "view_cart") {
    return `Total ₹${String(r.total ?? 0)}, ${((r.items ?? []) as unknown[]).length} item(s)`;
  }
  if (name === "preview_order") {
    return `Preview ₹${String(r.total ?? 0)}, ETA ${String(r.eta_minutes ?? "?")} min`;
  }
  if (name === "place_order") {
    return `Placed ${String(r.order_id ?? "")} (${String(r.status ?? "")})`;
  }
  if (name === "cancel_order") {
    return `Status: ${String(r.status ?? "")}`;
  }
  return "OK";
}

export default function ChatPage() {
  const router = useRouter();
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingPreview, setPendingPreview] = useState<PendingPreview | null>(null);
  const [cart, setCart] = useState<CartView | null>(null);
  const [cartError, setCartError] = useState("");
  const [cartBusy, setCartBusy] = useState(false);

  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [streamingTools, setStreamingTools] = useState<ToolTraceItem[]>([]);
  const [chatError, setChatError] = useState("");
  const [loadingPage, setLoadingPage] = useState(true);
  const [mobilePane, setMobilePane] = useState<"chats" | "chat" | "cart">("chat");

  const [liveOrder, setLiveOrder] = useState<LiveOrder | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(true);
  const [suggestionsCtx, setSuggestionsCtx] = useState<{ label: string; weather: string | null } | null>(null);
  const [suggestions, setSuggestions] = useState<Array<{ dish_id: string; dish_name: string; restaurant_name: string; price: number; prompt: string }>>([]);
  const [groupLink, setGroupLink] = useState<string | null>(null);
  const [upiOpen, setUpiOpen] = useState(false);
  const [lastPayment, setLastPayment] = useState<MockRazorpayResult | null>(null);
  const sseRef = useRef<EventSource | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const refreshCart = useCallback(async () => {
    const res = await fetch("/api/cart");
    if (res.ok) {
      setCart((await res.json()) as CartView);
    }
  }, []);

  const openChat = useCallback(async (chatId: string) => {
    setActiveChatId(chatId);
    setChatError("");
    const res = await fetch(`/api/chats/${chatId}`);
    if (!res.ok) return;
    const data = await res.json();
    setMessages(data.messages ?? []);
    setPendingPreview(data.state?.pendingPreview ?? null);
    setMobilePane("chat");
  }, []);

  const createNewChat = useCallback(async () => {
    const res = await fetch("/api/chats", { method: "POST" });
    if (!res.ok) return null;
    const { id } = (await res.json()) as { id: string };
    const listRes = await fetch("/api/chats");
    if (listRes.ok) {
      const listData = await listRes.json();
      setChats(listData.chats ?? []);
    }
    await openChat(id);
    return id;
  }, [openChat]);

  useEffect(() => {
    async function init() {
      try {
        const pRes = await fetch("/api/profile");
        if (pRes.status === 401) {
          router.push("/login");
          return;
        }
        await refreshCart();
        fetch("/api/suggestions")
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d?.context) setSuggestionsCtx({ label: d.context.label, weather: d.context.weather });
            if (Array.isArray(d?.suggestions)) setSuggestions(d.suggestions);
          })
          .catch(() => {});
        const cRes = await fetch("/api/chats");
        const cData = cRes.ok ? await cRes.json() : { chats: [] };
        const existing = (cData.chats ?? []) as ChatSummary[];
        setChats(existing);
        if (existing[0]) {
          await openChat(existing[0].id);
        } else {
          await createNewChat();
        }
      } finally {
        setLoadingPage(false);
      }
    }
    void init();
  }, [router, refreshCart, openChat, createNewChat]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, streamingText, pendingPreview, liveOrder]);

  // Live SSE order tracking inside chat (reconnect-safe)
  const watchOrder = useCallback((orderId: string, initial?: LiveOrder) => {
    if (sseRef.current) {
      sseRef.current.close();
      sseRef.current = null;
    }
    if (initial) setLiveOrder(initial);

    const es = new EventSource(`/api/orders/${orderId}/stream`);
    sseRef.current = es;

    es.addEventListener("status", (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as LiveOrder;
        setLiveOrder(payload);
        if (payload.status === "DELIVERED" || payload.status === "CANCELLED") {
          es.close();
          sseRef.current = null;
        }
      } catch {
        // ignore malformed event
      }
    });

    es.onerror = () => {
      // Browser EventSource automatically reconnects
    };
  }, []);

  useEffect(() => {
    return () => {
      if (sseRef.current) sseRef.current.close();
    };
  }, []);

  async function sendMessage(text: string, confirmClick = false) {
    const trimmed = text.trim();
    if (!trimmed || streaming) return;

    let chatId = activeChatId;
    if (!chatId) {
      chatId = await createNewChat();
    }
    if (!chatId) return;

    setChatError("");
    setInput("");
    setStreaming(true);
    setStreamingText("");
    setStreamingTools([]);
    setMessages((prev) => [
      ...prev,
      { id: `tmp_${Date.now()}`, role: "user", content: trimmed },
    ]);

    try {
      const res = await fetch(`/api/chats/${chatId}/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: trimmed, confirm_click: confirmClick }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (res.status === 429) {
          setChatError("Rate limit reached to protect LLM quota. Please wait a moment and try again.");
        } else {
          setChatError(err.message ?? "Could not send message.");
        }
        setStreaming(false);
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        setStreaming(false);
        return;
      }
      const decoder = new TextDecoder();
      let buffer = "";
      let accText = "";
      const accTools: ToolTraceItem[] = [];

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const line = frame.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          const ev = JSON.parse(line.slice(6)) as {
            type: string;
            text?: string;
            name?: string;
            args?: Record<string, unknown>;
            result?: unknown;
            isError?: boolean;
            preview?: PendingPreview;
            order?: LiveOrder;
            toolTrace?: ToolTraceItem[];
            state?: { pendingPreview?: PendingPreview | null };
            message?: string;
          };

          if (ev.type === "text-delta" && ev.text) {
            accText += ev.text;
            setStreamingText(accText);
          } else if (ev.type === "tool-call" && ev.name) {
            accTools.push({
              name: ev.name,
              args: ev.args ?? {},
              result: null,
              isError: false,
              durationMs: 0,
            });
            setStreamingTools([...accTools]);
          } else if (ev.type === "tool-result" && ev.name) {
            const idx = accTools.findLastIndex((t) => t.name === ev.name && t.result === null);
            if (idx !== -1 && accTools[idx]) {
              accTools[idx] = {
                ...accTools[idx],
                result: ev.result,
                isError: Boolean(ev.isError),
              };
            }
            setStreamingTools([...accTools]);
            if (ev.name === "add_to_cart" || ev.name === "place_order") {
              void refreshCart();
            }
          } else if (ev.type === "preview" && ev.preview) {
            setPendingPreview(ev.preview);
          } else if (ev.type === "order-placed" && ev.order) {
            setPendingPreview(null);
            watchOrder(ev.order.order_id, ev.order);
            void refreshCart();
          } else if (ev.type === "error") {
            setChatError(ev.message ?? "An error occurred.");
          } else if (ev.type === "done") {
            setMessages((prev) => [
              ...prev,
              {
                id: `a_${Date.now()}`,
                role: "assistant",
                content: ev.text ?? accText,
                tool_trace: ev.toolTrace ?? accTools,
              },
            ]);
            setPendingPreview(ev.state?.pendingPreview ?? null);
            setStreamingText("");
            setStreamingTools([]);
            speakText(ev.text ?? accText, voiceMuted);
            void refreshCart();
            const listRes = await fetch("/api/chats");
            if (listRes.ok) {
              const listData = await listRes.json();
              setChats(listData.chats ?? []);
            }
          }
        }
      }
    } catch {
      setChatError("Connection lost while streaming reply. Please retry.");
    } finally {
      setStreaming(false);
    }
  }

  async function updateCartQty(dishId: string, nextQty: number) {
    setCartError("");
    setCartBusy(true);
    try {
      const res = await fetch("/api/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dish_id: dishId, quantity: nextQty, mode: "set" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCartError(data.message ?? "Could not update cart.");
        return;
      }
      setCart(data);
      // Any cart change invalidates a pending preview
      setPendingPreview(null);
    } catch {
      setCartError("Network error updating cart.");
    } finally {
      setCartBusy(false);
    }
  }

  async function cancelLiveOrder() {
    if (!liveOrder) return;
    setCancelBusy(true);
    try {
      const res = await fetch(`/api/orders/${liveOrder.order_id}/cancel`, { method: "POST" });
      const data = await res.json();
      if (res.ok) {
        setLiveOrder((prev) => (prev ? { ...prev, status: data.status } : prev));
      } else {
        setChatError(data.message ?? "Order can no longer be cancelled.");
      }
    } finally {
      setCancelBusy(false);
    }
  }

  const budgetLimit =
    cart?.active_constraints.max_total ?? cart?.active_constraints.profile_budget ?? null;
  const budgetPct =
    budgetLimit && cart ? Math.min(100, Math.round((cart.total / budgetLimit) * 100)) : 0;

  return (
    <>
      <Navbar />
      <div className="mobile-tabs" role="tablist" aria-label="Chat workspace sections">
        {(["chats", "chat", "cart"] as const).map((pane) => (
          <button
            key={pane}
            type="button"
            role="tab"
            aria-selected={mobilePane === pane}
            className={`nav-link ${mobilePane === pane ? "nav-link-active" : ""}`}
            style={{ border: "none", background: mobilePane === pane ? "var(--brand-soft)" : "transparent" }}
            onClick={() => setMobilePane(pane)}
          >
            {pane === "chats" ? "History" : pane === "chat" ? "Genie Chat" : `Cart (${cart?.items.length ?? 0})`}
          </button>
        ))}
      </div>

      <div className="chat-shell">
        {/* Sidebar: Chat History */}
        <aside
          className={`chat-sidebar ${mobilePane === "chats" ? "chat-active-pane" : ""}`}
          aria-label="Chat history"
        >
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ width: "100%", marginBottom: 12 }}
            onClick={() => void createNewChat()}
          >
            + New chat
          </button>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {chats.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => void openChat(c.id)}
                className={`nav-link ${activeChatId === c.id ? "nav-link-active" : ""}`}
                style={{
                  textAlign: "left",
                  border: "none",
                  background: activeChatId === c.id ? "var(--brand-soft)" : "transparent",
                  cursor: "pointer",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  width: "100%",
                }}
              >
                {c.title}
              </button>
            ))}
          </div>
        </aside>

        {/* Main Chat Pane */}
        <main
          className={`chat-main ${mobilePane === "chat" ? "chat-active-pane" : ""}`}
          aria-label="Genie conversation"
        >
          <div className="chat-scroll" ref={scrollRef}>
            {loadingPage && (
              <div style={{ color: "var(--ink-muted)", fontSize: 14 }}>Loading your workspace...</div>
            )}

            {!loadingPage && messages.length === 0 && !streaming && (
              <div className="card card-pad" style={{ maxWidth: 620, margin: "24px auto", width: "100%" }}>
                <h1 style={{ fontSize: 20, margin: "0 0 6px", fontWeight: 800 }}>
                  What are you craving today?
                </h1>
                <p style={{ fontSize: 14, color: "var(--ink-secondary)", margin: "0 0 14px" }}>
                  Try English or Hinglish. Genie checks your diet, allergies, budget, and delivery
                  ETA through MCP before showing a preview.
                </p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="chip-btn"
                      onClick={() => void sendMessage(q)}
                    >
                      {q}
                    </button>
                  ))}
                </div>
                {suggestions.length > 0 && (
                  <div style={{ marginTop: 14, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-muted)", marginBottom: 8 }}>
                      {suggestionsCtx?.label ?? "Suggested for right now"}
                      {suggestionsCtx?.weather ? ` · ${suggestionsCtx.weather}` : ""}
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {suggestions.map((s) => (
                        <button
                          key={s.dish_id}
                          type="button"
                          className="chip-btn"
                          onClick={() => void sendMessage(s.prompt)}
                        >
                          {s.dish_name} · ₹{s.price}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`msg-row ${m.role === "user" ? "msg-user" : "msg-assistant"}`}
              >
                {m.role === "assistant" && m.tool_trace && m.tool_trace.length > 0 && (
                  <details className="tool-trace">
                    <summary>
                      {m.tool_trace.length} tool call{m.tool_trace.length === 1 ? "" : "s"}
                    </summary>
                    <div className="tool-trace-body">
                      {m.tool_trace.map((t, idx) => (
                        <div key={idx} style={{ borderBottom: idx < m.tool_trace!.length - 1 ? "1px solid var(--border)" : "none", paddingBottom: idx < m.tool_trace!.length - 1 ? 6 : 0 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: 600 }}>
                            <span style={{ color: t.isError ? "var(--danger)" : "var(--ink)" }}>
                              {t.name}
                            </span>
                            <span style={{ color: "var(--ink-muted)", fontWeight: 400 }}>
                              {t.durationMs ? `${t.durationMs}ms` : ""}
                            </span>
                          </div>
                          <div style={{ color: "var(--ink-muted)", fontFamily: "monospace", fontSize: 11, wordBreak: "break-all" }}>
                            {JSON.stringify(t.args)}
                          </div>
                          <div style={{ color: t.isError ? "var(--danger)" : "var(--veg)", marginTop: 2 }}>
                            {summarizeToolResult(t.name, t.result, t.isError)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
                <div className="msg-bubble">
                  <SafeText text={m.content} />
                </div>
              </div>
            ))}

            {streaming && (
              <div className="msg-row msg-assistant">
                {streamingTools.length > 0 && (
                  <details className="tool-trace" open>
                    <summary>Running tools ({streamingTools.length})...</summary>
                    <div className="tool-trace-body">
                      {streamingTools.map((t, idx) => (
                        <div key={idx}>
                          <strong>{t.name}</strong>{" "}
                          <span style={{ color: "var(--ink-muted)" }}>
                            {t.result !== null
                              ? summarizeToolResult(t.name, t.result, t.isError)
                              : "working..."}
                          </span>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
                <div className="msg-bubble">
                  {streamingText ? <SafeText text={streamingText} /> : <span style={{ color: "var(--ink-muted)" }}>Thinking...</span>}
                </div>
              </div>
            )}

            {/* Preview Card (First Confirmation) */}
            {pendingPreview && pendingPreview.stage === "awaiting_first_yes" && !streaming && (
              <div className="card card-pad" style={{ maxWidth: 520, borderColor: "var(--brand-border)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <strong style={{ fontSize: 15 }}>Order Preview</strong>
                  <span className="badge badge-brand">ETA {pendingPreview.etaMinutes} min</span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 12 }}>
                  {pendingPreview.items.map((it) => (
                    <div key={it.dish_id} style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}>
                      <span>
                        {it.name} × {it.quantity}
                      </span>
                      <strong>₹{it.line_total}</strong>
                    </div>
                  ))}
                </div>
                <div style={{ fontSize: 13, color: "var(--ink-secondary)", borderTop: "1px solid var(--border)", paddingTop: 10, marginBottom: 12 }}>
                  <div>
                    Total: <strong style={{ color: "var(--ink)" }}>₹{pendingPreview.total}</strong>
                  </div>
                  <div>Address: {pendingPreview.address}</div>
                </div>
                {lastPayment && (
                  <div style={{ fontSize: 12, color: "var(--veg)", marginBottom: 10 }}>
                    Mock UPI captured: <code>{lastPayment.payment_id}</code>
                  </div>
                )}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1, minWidth: 130 }}
                    onClick={() => setUpiOpen(true)}
                  >
                    Pay Now (UPI) · ₹{pendingPreview.total}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ flex: 1, minWidth: 110 }}
                    onClick={() => void sendMessage("Confirm order (Pay Later)", true)}
                  >
                    Pay Later
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setInput("Change ");
                    }}
                  >
                    Change
                  </button>
                </div>
              </div>
            )}

            {/* Separate Second Confirmation Card above ₹2,000 */}
            {pendingPreview && pendingPreview.stage === "awaiting_high_value_yes" && !streaming && (
              <div
                className="card card-pad"
                role="alertdialog"
                aria-label="High value order confirmation"
                style={{ maxWidth: 520, borderColor: "#f59e0b", background: "var(--warn-soft)" }}
              >
                <div style={{ fontWeight: 800, fontSize: 15, color: "#92400e", marginBottom: 6 }}>
                  High-Value Confirmation Required (above ₹2,000)
                </div>
                <p style={{ fontSize: 14, color: "#78350f", margin: "0 0 12px" }}>
                  This order totals <strong>₹{pendingPreview.total}</strong>. Please confirm one more
                  time to place it.
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                    onClick={() => void sendMessage("Yes, place high-value order", true)}
                  >
                    Yes, place ₹{pendingPreview.total} order
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setPendingPreview(null)}
                  >
                    Wait / Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Live Order Status Card pushed via SSE */}
            {liveOrder && (
              <div className="card card-pad" style={{ maxWidth: 520, borderColor: "var(--veg-border)", background: "var(--veg-soft)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <strong style={{ fontSize: 14 }}>Live Order Status</strong>
                  <span className="badge badge-veg">{liveOrder.status}</span>
                </div>
                <div style={{ fontSize: 13, color: "var(--ink-secondary)", marginBottom: 10 }}>
                  ID: <code>{liveOrder.order_id}</code> · Total ₹{liveOrder.total} · ETA{" "}
                  {liveOrder.eta_minutes} min
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <Link href={`/orders/${liveOrder.order_id}`} className="btn btn-secondary btn-sm">
                    View details
                  </Link>
                  {(liveOrder.status === "PLACED" || liveOrder.status === "ACCEPTED") && (
                    <button
                      type="button"
                      disabled={cancelBusy}
                      className="btn btn-danger btn-sm"
                      onClick={() => void cancelLiveOrder()}
                    >
                      {cancelBusy ? "Cancelling..." : "Cancel order"}
                    </button>
                  )}
                </div>
              </div>
            )}

            {chatError && (
              <div className="alert alert-error" role="alert" style={{ maxWidth: 520 }}>
                {chatError}
              </div>
            )}
          </div>

          <form
            className="chat-composer"
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
          >
            <div style={{ display: "flex", gap: 8, maxWidth: 820, margin: "0 auto", alignItems: "center", flexWrap: "wrap" }}>
              <VoiceControls
                disabled={streaming}
                muted={voiceMuted}
                onToggleMute={() => setVoiceMuted((m) => !m)}
                onTranscript={(text) => void sendMessage(text)}
              />
              <input
                type="text"
                className="input"
                style={{ flex: 1, minWidth: 180 }}
                aria-label="Message Genie"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={streaming}
                placeholder="Ask Genie (English / Hinglish)..."
              />
              <button type="submit" disabled={streaming || !input.trim()} className="btn btn-primary">
                {streaming ? "..." : "Send"}
              </button>
            </div>
          </form>
        </main>

        {/* Live Cart Panel */}
        <aside
          className={`chat-cart-panel ${mobilePane === "cart" ? "chat-active-pane" : ""}`}
          aria-label="Live cart"
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0 }}>Your Cart</h2>
            {cart?.eta_minutes && <span className="badge badge-brand">{cart.eta_minutes} min</span>}
          </div>

          {cart && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              <span className="badge badge-veg">{cart.active_constraints.diet}</span>
              {cart.active_constraints.excluded_allergens.map((a) => (
                <span key={a} className="badge badge-warn">
                  no {a.replace("_", " ")}
                </span>
              ))}
            </div>
          )}

          {cartError && (
            <div className="alert alert-error" role="alert" style={{ marginBottom: 0, fontSize: 13 }}>
              {cartError}
            </div>
          )}

          {!cart || cart.items.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--ink-muted)", padding: "20px 0", textAlign: "center" }}>
              Your cart is empty. Ask Genie to add something safe and delicious.
            </div>
          ) : (
            <>
              {cart.restaurant && (
                <div style={{ fontSize: 13, borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
                  <div style={{ fontWeight: 700 }}>{cart.restaurant.name}</div>
                  <div style={{ color: "var(--ink-muted)" }}>
                    {cart.restaurant.cuisine} · {cart.restaurant.city}
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ marginTop: 8, width: "100%" }}
                    onClick={async () => {
                      const res = await fetch("/api/group-orders", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ restaurant_id: cart.restaurant!.id }),
                      });
                      const data = await res.json();
                      if (res.ok && data.share_url) {
                        setGroupLink(data.share_url);
                        void navigator.clipboard?.writeText(data.share_url);
                      }
                    }}
                  >
                    Create group order link
                  </button>
                  {groupLink && (
                    <div style={{ marginTop: 6, fontSize: 11, wordBreak: "break-all" }}>
                      Share link copied:{" "}
                      <Link href={groupLink} style={{ color: "var(--brand)", fontWeight: 600 }}>
                        Open group order
                      </Link>
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {cart.items.map((item) => (
                  <div
                    key={item.dish_id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      fontSize: 13,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{item.name}</div>
                      <div style={{ color: "var(--ink-muted)", fontSize: 12 }}>
                        ₹{item.unit_price} each
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ padding: "3px 8px" }}
                        disabled={cartBusy}
                        aria-label={`Decrease quantity of ${item.name}`}
                        onClick={() => void updateCartQty(item.dish_id, item.quantity - 1)}
                      >
                        −
                      </button>
                      <span style={{ minWidth: 20, textAlign: "center", fontWeight: 600 }}>
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ padding: "3px 8px" }}
                        disabled={cartBusy}
                        aria-label={`Increase quantity of ${item.name}`}
                        onClick={() => void updateCartQty(item.dish_id, item.quantity + 1)}
                      >
                        +
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        style={{ padding: "3px 7px" }}
                        disabled={cartBusy}
                        aria-label={`Remove ${item.name}`}
                        onClick={() => void updateCartQty(item.dish_id, 0)}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12, marginTop: "auto" }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800, fontSize: 16, marginBottom: 8 }}>
                  <span>Total</span>
                  <span>₹{cart.total}</span>
                </div>
                {budgetLimit && (
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--ink-muted)", marginBottom: 4 }}>
                      <span>Budget used</span>
                      <span>
                        ₹{cart.total} / ₹{budgetLimit}
                      </span>
                    </div>
                    <div className="budget-track">
                      <div
                        className="budget-fill"
                        style={{
                          width: `${budgetPct}%`,
                          background: cart.total > budgetLimit ? "var(--danger)" : "var(--veg)",
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {cart?.warnings && cart.warnings.length > 0 && (
            <div className="alert alert-warn" style={{ marginBottom: 0, fontSize: 12 }}>
              {cart.warnings.join(" ")}
            </div>
          )}
        </aside>
      </div>
      {pendingPreview && (
        <RazorpayUpiModal
          open={upiOpen}
          amount={pendingPreview.total}
          restaurantName={cart?.restaurant?.name}
          onClose={() => setUpiOpen(false)}
          onSuccess={(pay) => {
            setLastPayment(pay);
            setUpiOpen(false);
            void sendMessage("Confirm order", true);
          }}
        />
      )}
    </>
  );
}
