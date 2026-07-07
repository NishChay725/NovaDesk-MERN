
import React, { useState, useEffect, useRef } from "react";

// Proactively resolve the API host dynamically based on the current page's origin.
// In development, the React app runs on port 5173, so it communicates with port 5000.
// In production, they are hosted on the same origin (port 5000), so we use relative paths.
const API_BASE =
  window.location.port === "5173" ? "http://localhost:5000/api" : "/api";

export default function Assistant() {
  const [clientId, setClientId] = useState(
    localStorage.getItem("novadesk_client_id") || "",
  );

  const [clientName, setClientName] = useState(
    localStorage.getItem("novadesk_client_name") || "",
  );

  const [conversationId, setConversationId] = useState("");

  // Onboarding state
  const [nameInput, setNameInput] = useState("");
  const [roleInput, setRoleInput] = useState("Student");
  const [objectiveInput, setObjectiveInput] = useState("");
  const [onboardLoading, setOnboardLoading] = useState(false);

  // Chat conversation state
  const [chatHistory, setChatHistory] = useState([]);
  const [prompt, setPrompt] = useState("");
  const [isResponding, setIsResponding] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [copiedMessageIndex, setCopiedMessageIndex] = useState(null);

  const messagesEndRef = useRef(null);

  // Load chat history if returning client
  useEffect(() => {
    if (clientId) {
      loadHistory();
    }
  }, [clientId]);

  // Scroll to bottom whenever messages list is updated
  useEffect(() => {
    scrollToBottom();
  }, [chatHistory, isResponding]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const loadHistory = async () => {
    setHistoryLoading(true);

    try {
      const res = await fetch(`${API_BASE}/widget/history/${clientId}`);
      const data = await res.json();

      if (res.ok) {
        setClientName(data.clientName || "");

        if (data.conversationId) {
          setConversationId(data.conversationId);
          setChatHistory(data.messages || []);
        }
      }
    } catch (err) {
      console.error("Error loading returning client history:", err);
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleOnboardSubmit = async (e) => {
    e.preventDefault();

    if (!nameInput.trim() || !objectiveInput.trim()) return;

    setOnboardLoading(true);

    try {
      const res = await fetch(`${API_BASE}/widget/onboard`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },

        body: JSON.stringify({
          name: nameInput.trim(),
          role: roleInput,
          goal: objectiveInput.trim(),
        }),
      });

      const data = await res.json();

      if (res.ok) {
        // Save to state and localStorage
        localStorage.setItem("novadesk_client_id", data.clientId);

        localStorage.setItem(
          "novadesk_client_name",
          data.clientName,
        );

        setClientId(data.clientId);
        setClientName(data.clientName);
        setConversationId(data.conversationId);

        // Initial greeting
        setChatHistory([
          {
            sender: "ai",

            text: `Hi **${data.clientName}**! 👋
Welcome to **NovaDesk AI**.

I'm your AI assistant, here to help answer questions, solve problems, and support you based on your goals.

How can I assist you today?`,

            createdAt: new Date(),
          },
        ]);
      } else {
        alert(data.error || "Failed to complete onboarding");
      }
    } catch (err) {
      console.error("Onboarding request failed:", err);

      alert("Network error during onboarding. Please try again.");
    } finally {
      setOnboardLoading(false);
    }
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();

    if (!prompt.trim() || isResponding) return;

    const userMessageText = prompt.trim();

    setPrompt("");

    // Append user message locally
    const localUserMsg = {
      sender: "visitor",
      text: userMessageText,
      createdAt: new Date(),
    };

    setChatHistory((prev) => [...prev, localUserMsg]);

    setIsResponding(true);

    try {
      const res = await fetch(`${API_BASE}/widget/chat`, {
        method: "POST",

        headers: { "Content-Type": "application/json" },

        body: JSON.stringify({
          clientId,
          conversationId,
          text: userMessageText,
        }),
      });

      const data = await res.json();

      if (res.ok) {
        setChatHistory((prev) => [
          ...prev,
          {
            sender: "ai",
            text: data.reply,
            createdAt: new Date(),
          },
        ]);
      } else {
        setChatHistory((prev) => [
          ...prev,
          {
            sender: "ai",
            text: `Error: ${data.error || "Request failed."}`,
            createdAt: new Date(),
          },
        ]);
      }
    } catch (err) {
      console.error("Chat endpoint error:", err);

      setChatHistory((prev) => [
        ...prev,
        {
          sender: "ai",
          text: "Connection lost. Please check your internet connection.",
          createdAt: new Date(),
        },
      ]);
    } finally {
      setIsResponding(false);
    }
  };

  // Safe and clean parser for rendering basic Markdown strings
  const formatMarkdown = (text) => {
    if (!text) return "";

    let escapedText = text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    // Fenced Code Blocks
    escapedText = escapedText.replace(/```([\s\S]*?)```/g, (match, p1) => {
      return `<pre class="my-2"><code class="text-light">${p1.trim()}</code></pre>`;
    });

    // Inline Code
    escapedText = escapedText.replace(/`([^`\n]+)`/g, "<code>$1</code>");

    // Bold text
    escapedText = escapedText.replace(
      /\*\*([^*]+)\*\*/g,
      "<strong>$1</strong>",
    );

    // Bullet points
    escapedText = escapedText.replace(/^\s*[-*]\s+(.+)/gm, "• $1");

    // Line breaks
    escapedText = escapedText.replace(/\n/g, "<br />");

    return <span dangerouslySetInnerHTML={{ __html: escapedText }} />;
  };

  // Copy message utility
  const copyToClipboard = (text, index) => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedMessageIndex(index);

        setTimeout(() => setCopiedMessageIndex(null), 2000);
      })
      .catch((err) => console.error("Failed to copy text:", err));
  };

  // Send window postMessage to host browser site to close this iframe
  const closeChatWidget = () => {
    window.parent.postMessage("novadesk-close-chat", "*");
  };

  // Clear session / Reset onboarding
  const resetOnboarding = () => {
    if (window.confirm("Reset onboarding and clear chat?")) {
      localStorage.removeItem("novadesk_client_id");

      localStorage.removeItem("novadesk_client_name");

      setClientId("");
      setClientName("");
      setConversationId("");
      setChatHistory([]);
    }
  };

  // ==========================================
  // VIEW RENDER
  // ==========================================

  // 1. ONBOARDING VIEW
  if (!clientId) {
    return (
      <div className="chat-container d-flex flex-column h-100 justify-content-between p-4 border rounded-3 bg-white">
        <div>
          <div className="d-flex justify-content-between align-items-center pb-3 border-bottom mb-4">
            <div className="d-flex align-items-center gap-2">
              <span className="fs-4">💬</span>

              <h5 className="mb-0 fw-bold text-dark">
                NovaDesk AI Assistant
              </h5>
            </div>

            <button
              className="btn btn-sm btn-light border-0"
              onClick={closeChatWidget}
              title="Close Widget"
            >
              <i className="bi bi-x-lg text-secondary"></i>
            </button>
          </div>

          <div className="text-center mb-4">
            <h6 className="fw-semibold text-dark mb-1">
              Welcome to NovaDesk
            </h6>

            <p className="small text-muted mb-0">
              Tell us a little about yourself so we can assist you better.
            </p>
          </div>

          <form onSubmit={handleOnboardSubmit}>
            <div className="mb-3">
              <label
                htmlFor="onboard-name"
                className="form-label small fw-medium text-secondary"
              >
                Full Name
              </label>

              <input
                id="onboard-name"
                type="text"
                className="form-control"
                placeholder="e.g. Alice Smith"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                required
              />
            </div>

            <div className="mb-3">
              <label
                htmlFor="onboard-role"
                className="form-label small fw-medium text-secondary"
              >
                Your Role
              </label>

              <select
                id="onboard-role"
                className="form-select"
                value={roleInput}
                onChange={(e) => setRoleInput(e.target.value)}
              >
                <option value="Student">Student</option>
                <option value="Developer">Developer</option>
                <option value="Designer">Designer</option>
                <option value="Business Owner">Business Owner</option>
                <option value="Job Seeker">Job Seeker</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div className="mb-4">
              <label
                htmlFor="onboard-goal"
                className="form-label small fw-medium text-secondary"
              >
                How can we help you today?
              </label>

              <textarea
                id="onboard-goal"
                className="form-control"
                rows="3"
                placeholder="Describe what you need help with..."
                value={objectiveInput}
                onChange={(e) => setObjectiveInput(e.target.value)}
                required
              ></textarea>
            </div>

            <button
              type="submit"
              className="btn btn-dark w-100 py-2 shadow-sm"
              disabled={onboardLoading}
            >
              {onboardLoading ? (
                <>
                  <span
                    className="spinner-border spinner-border-sm me-2"
                    role="status"
                    aria-hidden="true"
                  ></span>
                  Preparing Assistant...
                </>
              ) : (
                "Start Chatting"
              )}
            </button>
          </form>
        </div>

        <div className="text-center pt-3 border-top mt-4">
          <small className="text-muted">
            Smart conversations powered by AI
          </small>
        </div>
      </div>
    );
  }

  // 2. CHAT MESSAGES VIEW
  return (
    <div className="chat-container">
      {/* Chat Frame Header */}
      <div className="d-flex justify-content-between align-items-center px-3 py-2 border-bottom shadow-sm bg-white">
        <div className="d-flex align-items-center gap-2">
          <span className="fs-4">💬</span>

          <div>
            <h6 className="mb-0 fw-bold text-dark">
              NovaDesk AI Assistant
            </h6>

            <span
              className="badge bg-success-subtle text-success border border-success-subtle py-1"
              style={{ fontSize: "0.7rem" }}
            >
              Assisting {clientName}
            </span>
          </div>
        </div>

        <div className="d-flex align-items-center gap-1">
          <button
            className="btn btn-sm btn-link text-decoration-none text-muted p-1"
            onClick={resetOnboarding}
            title="Reset Chat"
          >
            <i className="bi bi-arrow-clockwise fs-6"></i>
          </button>

          <button
            className="btn btn-sm btn-link text-decoration-none text-muted p-1"
            onClick={closeChatWidget}
            title="Close Chat"
          >
            <i className="bi bi-x-lg fs-6"></i>
          </button>
        </div>
      </div>

      {/* Message Log */}
      <div className="chat-messages custom-scrollbar d-flex flex-column bg-light-subtle">
        {historyLoading ? (
          <div className="my-auto text-center">
            <div
              className="spinner-border spinner-border-sm text-secondary"
              role="status"
            ></div>

            <p className="small text-muted mt-2">
              Loading conversation history...
            </p>
          </div>
        ) : chatHistory.length === 0 ? (
          <div className="my-auto text-center px-3">
            <p className="text-muted small">
              No messages yet. Start the conversation below.
            </p>
          </div>
        ) : (
          chatHistory.map((msg, i) => (
            <div
              key={i}
              className={`message-bubble ${
                msg.sender === "visitor"
                  ? "visitor"
                  : "ai align-self-start"
              }`}
            >
              {formatMarkdown(msg.text)}

              {/* Hover Copy Button */}
              {msg.sender === "ai" && (
                <div className="copy-btn-wrapper">
                  <button
                    onClick={() => copyToClipboard(msg.text, i)}
                    className="btn btn-sm btn-light border p-1 rounded shadow-sm bg-white"
                    style={{ fontSize: "0.75rem", padding: "1px 5px" }}
                    title="Copy response"
                  >
                    {copiedMessageIndex === i ? (
                      <i className="bi bi-check text-success"></i>
                    ) : (
                      <i className="bi bi-clipboard text-secondary"></i>
                    )}
                  </button>
                </div>
              )}
            </div>
          ))
        )}

        {/* Dynamic Typing Indicator bubble */}
        {isResponding && (
          <div className="typing-indicator my-1">
            <span className="typing-dot"></span>
            <span className="typing-dot"></span>
            <span className="typing-dot"></span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input Message Form */}
      <form onSubmit={handleSendMessage} className="p-3 border-top bg-white">
        <div className="input-group">
          <input
            type="text"
            className="form-control border-end-0 py-2 custom-scrollbar"
            placeholder="Type a message..."
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={isResponding || historyLoading}
            required
          />

          <button
            type="submit"
            className="btn btn-dark border-start-0 px-3"
            disabled={
              isResponding ||
              historyLoading ||
              !prompt.trim()
            }
          >
            <i className="bi bi-send-fill"></i>
          </button>
        </div>
      </form>
    </div>
  );
}


