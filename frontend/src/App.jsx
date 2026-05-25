//RAG Document Q&A Frontend

import { useRef, useState } from "react";

export default function App() {
  // Document state
  const [docInfo, setDocInfo] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  //Q&A state
  const [messages, setMessages] = useState([]); // chat history
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [qaError, setQaError] = useState("");
  const [showSources, setShowSources] = useState({}); // tracks which answers show sources

  // Refs
  const fileInputRef = useRef(null);
  const chatBottomRef = useRef(null);
  // Upload Handler
  async function handleUpload(e) {
    const file = e.target.files[0];
    if (!file) return;

    if (!file.name.endsWith(".pdf")) {
      setUploadError("Please upload a PDF file only.");
      return;
    }
    setUploading(true);
    setUploadError("");
    setDocInfo(null);
    setMessages([]); // clear previous Q&A when new doc uploaded
    const formData = new FormData();
    formData.append("file", file);
    console.log("formData", formData.get("file"));
    try {
      const res = await fetch("http://localhost:8000/upload", {
        method: "POST",
        body: formData,
        // NOTE: Don't set Content-Type header when using FormData
        // The browser sets it automatically with the correct boundary
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.detail || "Upload failed");
      }
      const data = await res.json();
      setDocInfo(data);
      // Add a welcome message to the chat
      setMessages([
        {
          role: "system",
          content: `Document "${data.filename}" loaded successfully. ${data.chunks} chunks created from ${data.total_words.toLocaleString()} words. Ask me anything about it!`,
        },
      ]);
    } catch (err) {
      setUploadError(err.message);
    } finally {
      setUploading(false);
    }
  }
  // Ask Handler
  async function handleAsk() {
    if (!question.trim() || asking) return;
    const userQuestion = question;
    setQuestion("");
    setAsking(true);
    setQaError("");
    // Add user question to chat immediately
    const updatedMessages = [
      ...messages,
      { role: "user", content: userQuestion },
    ];
    setMessages(updatedMessages);
    setTimeout(() => {
      chatBottomRef.current?.scrollIntoView({
        behaviour: "smooth",
      });
    }, 50);

    try {
      const res = await fetch("http://localhost:8000/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: userQuestion, top_k: 3 }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.detail || "Something went wrong");
      }

      const data = await res.json();
      // Add AI answer with source chunks attached
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.answer,
          sources: data.source_chunks,
        },
      ]);
    } catch (err) {
      setQaError(err.message);
    } finally {
      setAsking(false);
      setTimeout(() => {
        chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
      }, 50);
    }
  }

  function handleKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleAsk();
    }
  }

  function toggleSources(index) {
    setShowSources((prev) => ({
      ...prev,
      [index]: !prev[index],
    }));
  }

  function handleNewDocument() {
    setDocInfo(null);
    setMessages([]);
    setUploadError("");
    setQaError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        {/* ── HEADER ───────────────────────────────────────────────── */}
        <div style={styles.header}>
          <h1 style={styles.title}>📄 Document Q&A</h1>
          <p style={styles.subtitle}>
            Upload any PDF and ask questions about it in plain English.
          </p>
        </div>

        {/* ── UPLOAD AREA ──────────────────────────────────────────── */}
        {!docInfo ? (
          <div style={styles.uploadArea}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf"
              style={{ display: "none" }}
              onChange={handleUpload}
            />

            {!uploading ? (
              <div
                style={styles.dropZone}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files[0];
                  if (file) handleUpload({ target: { files: [file] } });
                }}
              >
                <div style={styles.uploadIcon}>📂</div>
                <div style={styles.uploadTitle}>Drop your PDF here</div>
                <div style={styles.uploadSubtitle}>or click to browse</div>
                <div style={styles.uploadHint}>
                  Supports any PDF up to ~50 pages
                </div>
              </div>
            ) : (
              <div style={styles.uploadingBox}>
                <div style={styles.spinner}>⏳</div>
                <div style={styles.uploadingTitle}>Processing your PDF...</div>
                <div style={styles.uploadingDesc}>
                  Extracting text, creating chunks, generating embeddings. This
                  takes 5–15 seconds depending on file size.
                </div>
              </div>
            )}

            {uploadError && <div style={styles.errorBox}>⚠ {uploadError}</div>}

            {/* Example use cases */}
            <div style={styles.useCases}>
              <div style={styles.useCaseTitle}>What you can do with this:</div>
              <div style={styles.useCaseGrid}>
                {[
                  { emoji: "📚", text: "Ask about a research paper" },
                  { emoji: "📋", text: "Query a legal contract" },
                  { emoji: "📊", text: "Understand a business report" },
                  { emoji: "📖", text: "Summarise a long manual" },
                ].map((u) => (
                  <div key={u.text} style={styles.useCaseCard}>
                    <span style={{ fontSize: 20 }}>{u.emoji}</span>
                    <span style={styles.useCaseText}>{u.text}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          /* ── DOCUMENT LOADED — Q&A INTERFACE ─────────────────────── */
          <div style={styles.qaContainer}>
            {/* Document info bar */}
            <div style={styles.docBar}>
              <div style={styles.docBarLeft}>
                <span style={styles.docIcon}>📄</span>
                <div>
                  <div style={styles.docName}>{docInfo.filename}</div>
                  <div style={styles.docMeta}>
                    {docInfo.chunks} chunks ·{" "}
                    {docInfo.total_words?.toLocaleString()} words
                  </div>
                </div>
              </div>
              <button style={styles.newDocBtn} onClick={handleNewDocument}>
                + New document
              </button>
            </div>

            {/* Chat messages */}
            <div style={styles.chatMessages}>
              {messages.map((msg, i) => (
                <div key={i}>
                  {/* System message */}
                  {msg.role === "system" && (
                    <div style={styles.systemMessage}>{msg.content}</div>
                  )}

                  {/* User message */}
                  {msg.role === "user" && (
                    <div style={styles.userMessageWrapper}>
                      <div style={styles.userMessage}>
                        <div style={styles.messageRole}>You</div>
                        <div style={styles.messageText}>{msg.content}</div>
                      </div>
                    </div>
                  )}

                  {/* AI answer */}
                  {msg.role === "assistant" && (
                    <div style={styles.aiMessageWrapper}>
                      <div style={styles.aiMessage}>
                        <div
                          style={{ ...styles.messageRole, color: "#27ae60" }}
                        >
                          AI Answer
                        </div>
                        <div style={styles.messageText}>{msg.content}</div>

                        {/* Sources toggle */}
                        {msg.sources && msg.sources.length > 0 && (
                          <div style={styles.sourcesSection}>
                            <button
                              style={styles.sourcesToggle}
                              onClick={() => toggleSources(i)}
                            >
                              {showSources[i] ? "▲ Hide" : "▼ Show"} source
                              chunks ({msg.sources.length})
                            </button>

                            {showSources[i] && (
                              <div style={styles.sourcesList}>
                                {msg.sources.map((src, j) => (
                                  <div key={j} style={styles.sourceChunk}>
                                    <div style={styles.sourceLabel}>
                                      Source {j + 1}
                                    </div>
                                    <div style={styles.sourceText}>
                                      {src.length > 300
                                        ? src.slice(0, 300) + "..."
                                        : src}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {/* Loading bubble */}
              {asking && (
                <div style={styles.aiMessageWrapper}>
                  <div style={styles.aiMessage}>
                    <div style={{ ...styles.messageRole, color: "#27ae60" }}>
                      AI Answer
                    </div>
                    <div style={styles.thinkingText}>
                      Searching document and generating answer...
                    </div>
                  </div>
                </div>
              )}

              {qaError && <div style={styles.errorBox}>⚠ {qaError}</div>}

              <div ref={chatBottomRef} />
            </div>

            {/* Question input */}
            <div style={styles.inputArea}>
              {/* Suggested questions */}
              {messages.length <= 1 && (
                <div style={styles.suggestionsRow}>
                  {[
                    "What is this document about?",
                    "Summarise the key points",
                    "What are the main conclusions?",
                  ].map((s) => (
                    <button
                      key={s}
                      style={styles.suggestionChip}
                      onClick={() => setQuestion(s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}

              <div style={styles.inputRow}>
                <textarea
                  style={styles.input}
                  placeholder="Ask anything about your document..."
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={handleKeyDown}
                  rows={2}
                  disabled={asking}
                />
                <button
                  style={{
                    ...styles.askBtn,
                    ...(asking || !question.trim()
                      ? styles.askBtnDisabled
                      : {}),
                  }}
                  onClick={handleAsk}
                  disabled={asking || !question.trim()}
                >
                  Ask →
                </button>
              </div>
              <div style={styles.inputHint}>
                Enter to ask · Shift+Enter for new line
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── STYLES ──────────────────────────────────────────────────────────
const styles = {
  page: {
    minHeight: "100vh",
    background: "#f8f8f6",
    padding: "40px 20px",
    fontFamily: "system-ui, sans-serif",
  },
  container: { maxWidth: 800, margin: "0 auto" },

  header: { marginBottom: 32, textAlign: "center" },
  title: { fontSize: 32, fontWeight: 700, margin: "0 0 8px", color: "#1a1a18" },
  subtitle: { fontSize: 15, color: "#6b6b65", margin: 0 },

  // Upload
  uploadArea: { display: "flex", flexDirection: "column", gap: 20 },
  dropZone: {
    border: "2px dashed #c0bdff",
    borderRadius: 16,
    padding: "48px 20px",
    textAlign: "center",
    cursor: "pointer",
    background: "#fff",
    transition: "all .15s",
  },
  uploadIcon: { fontSize: 48, marginBottom: 12 },
  uploadTitle: {
    fontSize: 18,
    fontWeight: 600,
    color: "#1a1a18",
    marginBottom: 6,
  },
  uploadSubtitle: { fontSize: 14, color: "#6c63ff", marginBottom: 8 },
  uploadHint: { fontSize: 12, color: "#9b9b93" },
  uploadingBox: {
    background: "#fff",
    border: "1px solid #e0dfd8",
    borderRadius: 16,
    padding: 40,
    textAlign: "center",
  },
  spinner: {
    fontSize: 36,
    marginBottom: 12,
    animation: "spin 1s linear infinite",
  },
  uploadingTitle: {
    fontSize: 16,
    fontWeight: 600,
    color: "#1a1a18",
    marginBottom: 8,
  },
  uploadingDesc: {
    fontSize: 13,
    color: "#6b6b65",
    lineHeight: 1.6,
    maxWidth: 400,
    margin: "0 auto",
  },
  errorBox: {
    padding: "12px 16px",
    background: "#fdf0f0",
    border: "1px solid #f5c6c6",
    borderRadius: 8,
    fontSize: 13,
    color: "#c0392b",
  },

  useCases: {
    background: "#fff",
    border: "1px solid #e0dfd8",
    borderRadius: 12,
    padding: 20,
  },
  useCaseTitle: {
    fontSize: 13,
    fontWeight: 600,
    color: "#6b6b65",
    marginBottom: 12,
    textTransform: "uppercase",
    letterSpacing: "0.05em",
  },
  useCaseGrid: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 },
  useCaseCard: {
    display: "flex",
    gap: 10,
    alignItems: "center",
    padding: "10px 14px",
    background: "#fafaf8",
    borderRadius: 8,
    border: "1px solid #e0dfd8",
  },
  useCaseText: { fontSize: 13, color: "#1a1a18" },

  // Q&A interface
  qaContainer: {
    background: "#fff",
    border: "1px solid #e0dfd8",
    borderRadius: 16,
    overflow: "hidden",
    display: "flex",
    flexDirection: "column",
    minHeight: 600,
  },

  docBar: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "14px 20px",
    background: "#f0effe",
    borderBottom: "1px solid #d4d0fa",
  },
  docBarLeft: { display: "flex", gap: 12, alignItems: "center" },
  docIcon: { fontSize: 28 },
  docName: { fontSize: 14, fontWeight: 600, color: "#1a1a18" },
  docMeta: { fontSize: 12, color: "#6b6b65", marginTop: 2 },
  newDocBtn: {
    padding: "7px 16px",
    borderRadius: 8,
    background: "#fff",
    border: "1px solid #d4d0fa",
    fontSize: 13,
    color: "#6c63ff",
    cursor: "pointer",
    fontWeight: 500,
  },

  chatMessages: {
    flex: 1,
    overflowY: "auto",
    padding: 20,
    display: "flex",
    flexDirection: "column",
    gap: 16,
    minHeight: 350,
  },

  systemMessage: {
    textAlign: "center",
    fontSize: 13,
    color: "#6b6b65",
    background: "#f8f8f6",
    padding: "10px 16px",
    borderRadius: 8,
    border: "1px solid #e0dfd8",
  },

  userMessageWrapper: { display: "flex", justifyContent: "flex-end" },
  userMessage: {
    maxWidth: "75%",
    background: "#f0effe",
    border: "1px solid #d4d0fa",
    borderRadius: 12,
    padding: "12px 16px",
  },

  aiMessageWrapper: { display: "flex", justifyContent: "flex-start" },
  aiMessage: {
    maxWidth: "85%",
    background: "#f8f8f6",
    border: "1px solid #e0dfd8",
    borderRadius: 12,
    padding: "12px 16px",
  },

  messageRole: {
    fontSize: 11,
    fontWeight: 700,
    color: "#6c63ff",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    marginBottom: 6,
  },
  messageText: {
    fontSize: 14,
    color: "#1a1a18",
    lineHeight: 1.7,
    whiteSpace: "pre-wrap",
  },
  thinkingText: { fontSize: 13, color: "#6c63ff", fontStyle: "italic" },

  // Sources
  sourcesSection: {
    marginTop: 12,
    borderTop: "1px solid #e0dfd8",
    paddingTop: 10,
  },
  sourcesToggle: {
    fontSize: 12,
    color: "#6c63ff",
    background: "transparent",
    border: "none",
    cursor: "pointer",
    padding: 0,
    fontWeight: 500,
  },
  sourcesList: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    marginTop: 8,
  },
  sourceChunk: {
    background: "#fff",
    border: "1px solid #e0dfd8",
    borderRadius: 8,
    padding: "10px 12px",
  },
  sourceLabel: {
    fontSize: 11,
    fontWeight: 600,
    color: "#9b9b93",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    marginBottom: 4,
  },
  sourceText: { fontSize: 12, color: "#6b6b65", lineHeight: 1.6 },

  // Input
  inputArea: {
    borderTop: "1px solid #e0dfd8",
    padding: 16,
    background: "#fff",
  },
  suggestionsRow: {
    display: "flex",
    gap: 8,
    flexWrap: "wrap",
    marginBottom: 10,
  },
  suggestionChip: {
    padding: "6px 14px",
    borderRadius: 20,
    border: "1px solid #e0dfd8",
    background: "#fafaf8",
    fontSize: 12,
    color: "#6b6b65",
    cursor: "pointer",
  },
  inputRow: { display: "flex", gap: 10, alignItems: "flex-end" },
  input: {
    flex: 1,
    padding: "10px 14px",
    border: "1px solid #e0dfd8",
    borderRadius: 8,
    fontSize: 14,
    fontFamily: "inherit",
    resize: "none",
    outline: "none",
    lineHeight: 1.5,
  },
  askBtn: {
    padding: "10px 22px",
    borderRadius: 8,
    background: "#6c63ff",
    color: "#fff",
    border: "none",
    cursor: "pointer",
    fontSize: 14,
    fontWeight: 600,
    whiteSpace: "nowrap",
  },
  askBtnDisabled: { background: "#b3b0ee", cursor: "not-allowed" },
  inputHint: { fontSize: 11, color: "#b0b09a", marginTop: 6 },
};
