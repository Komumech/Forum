import express from "express";
import http from "http";
import { WebSocketServer, WebSocket as WsSocket } from "ws";
import { createServer as createViteServer } from "vite";
import fs from "fs";
import path from "path";
import { fetchMeetingForInvite, resolveInvitePreviewImage, injectInviteMetaHtml } from "./api/_inviteHelper";
import {
  handleProtectedTokenRequest,
  handleProtectedEgressStart,
  handleProtectedEgressStop,
  handleProtectedRemoveParticipant,
  handleProtectedEndRoom,
  handleProtectedMuteTrack,
} from "./api/_livekitHandlers";
import analyzeFeedHandler from "./api/_ai/analyze-feed";
import meetingNotesHandler from "./api/_ai/meeting-notes";
import workspaceAssistHandler from "./api/_ai/workspace-assist";
import transcribeHandler from "./api/_ai/transcribe";
import aiStatusHandler from "./api/_ai/status";
import {
  handleVapidPublicKey,
  handlePushSubscribe,
  handlePushSend,
  handleAdminPushStatus,
  handleAdminPushSubscribe,
  handleAdminPushTest,
  handleAdminBugAlert,
  handleProcessMeetingReminders,
  processDueMeetingReminders,
} from "./api/_webPush";
import { handleLinkPreviewRequest } from "./api/_linkPreview";
import { GoogleGenAI, LiveServerMessage, Modality } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const ROOT_DIR = process.cwd();

// Lazy Gemini Live client helper (used for WebSocket live transcription)
let liveAiClient: GoogleGenAI | null = null;

function getLiveAIClient(): GoogleGenAI | null {
  if (!liveAiClient && process.env.GEMINI_API_KEY) {
    liveAiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1alpha',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }
  return liveAiClient;
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Middleware with large body limit for snapshot frames
  app.use(express.json({ limit: '10mb' }));
  app.use((req, res, next) => {
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    if (req.path.startsWith("/api/get-participant-token") || req.path.startsWith("/api/livekit/")) {
      return next();
    }
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS, PUT, DELETE");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    if (req.method === "OPTIONS") {
      return res.sendStatus(200);
    }
    next();
  });

  // Health check
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", timestamp: Date.now() });
  });

  const extractCleanAiError = (err: any, fallbackMessage: string): { statusCode: number; message: string } => {
    let msg = String(err?.message || err || fallbackMessage);
    try {
      const parsed = JSON.parse(msg);
      if (parsed?.error?.message) {
        msg = parsed.error.message;
      }
    } catch {}
    const lower = msg.toLowerCase();
    const isRateLimit =
      msg.includes("429") ||
      msg.includes("RESOURCE_EXHAUSTED") ||
      lower.includes("quota") ||
      lower.includes("rate limit");
    return {
      statusCode: isRateLimit ? 429 : 502,
      message: msg || fallbackMessage,
    };
  };

  // Shared Multi-Provider AI Routes (Groq Whisper + Groq/Mistral/NVIDIA/Gemini Round-Robin + Status)
  app.all("/api/ai/analyze-feed", (req, res) => void analyzeFeedHandler(req, res));
  app.all("/api/ai/meeting-notes", (req, res) => void meetingNotesHandler(req, res));
  app.all("/api/ai/workspace-assist", (req, res) => void workspaceAssistHandler(req, res));
  app.all("/api/ai/transcribe", (req, res) => void transcribeHandler(req, res));
  app.all("/api/ai/status", (req, res) => void aiStatusHandler(req, res));

  // Web Push Notification Routes (background push even when site is closed)
  app.all("/api/push/vapid-public-key", (req, res) => void handleVapidPublicKey(req, res));
  app.all("/api/push/subscribe", (req, res) => void handlePushSubscribe(req, res));
  app.all("/api/push/send", (req, res) => void handlePushSend(req, res));
  app.all("/api/push/admin-status", (req, res) => void handleAdminPushStatus(req, res));
  app.all("/api/push/admin-subscribe", (req, res) => void handleAdminPushSubscribe(req, res));
  app.all("/api/push/admin-test", (req, res) => void handleAdminPushTest(req, res));
  app.all("/api/push/admin-bug-alert", (req, res) => void handleAdminBugAlert(req, res));
  app.all("/api/push/process-reminders", (req, res) => void handleProcessMeetingReminders(req, res));

  // Hardened LiveKit Token & Control Routes (shared with Vercel serverless handlers)
  app.all("/api/get-participant-token", (req, res) => void handleProtectedTokenRequest(req, res));
  app.all("/api/livekit/egress-start", (req, res) => void handleProtectedEgressStart(req, res));
  app.all("/api/livekit/egress-stop", (req, res) => void handleProtectedEgressStop(req, res));
  app.all("/api/livekit/remove-participant", (req, res) => void handleProtectedRemoveParticipant(req, res));
  app.all("/api/livekit/end-room", (req, res) => void handleProtectedEndRoom(req, res));
  app.all("/api/livekit/mute-track", (req, res) => void handleProtectedMuteTrack(req, res));

  // Safe SSRF-hardened OpenGraph / site image preview route for meeting chat links
  app.get("/api/link-preview", (req, res) => void handleLinkPreviewRequest(req, res));

  // Dynamic Invite OpenGraph Preview Image (Meeting Cover or Forum Logo fallback)
  app.get("/api/invite-og", async (req, res) => {
    const roomId = String(req.query.id || "").trim();
    if (!roomId) {
      return res.status(400).send("Missing id");
    }
    try {
      const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || `localhost:${PORT}`).split(",")[0].trim();
      const origin = `${proto}://${host}`;
      const { buffer, contentType } = await resolveInvitePreviewImage(roomId, origin);
      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Length", String(buffer.length));
      res.setHeader("Cache-Control", "public, max-age=300");
      return res.status(200).send(buffer);
    } catch (err) {
      console.error("[Invite OG] Failed:", err);
      return res.status(500).send("Failed to render preview image");
    }
  });

  // Explicit SEO / AEO static asset headers & direct resolution (dev + prod)
  const staticCrawlerFiles: Record<string, { file: string; contentType: string }> = {
    "/sitemap.xml": { file: "sitemap.xml", contentType: "application/xml; charset=utf-8" },
    "/sitemap_index.xml": { file: "sitemap_index.xml", contentType: "application/xml; charset=utf-8" },
    "/robots.txt": { file: "robots.txt", contentType: "text/plain; charset=utf-8" },
    "/llms.txt": { file: "llms.txt", contentType: "text/plain; charset=utf-8" },
    "/llms-full.txt": { file: "llms-full.txt", contentType: "text/plain; charset=utf-8" },
  };

  Object.entries(staticCrawlerFiles).forEach(([routePath, cfg]) => {
    app.get(routePath, (_req, res, next) => {
      const targetDir =
        process.env.NODE_ENV === "production"
          ? path.join(ROOT_DIR, "dist")
          : path.join(ROOT_DIR, "public");
      const fullFile = path.join(targetDir, cfg.file);
      if (!fs.existsSync(fullFile)) return next();
      res.setHeader("Content-Type", cfg.contentType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("X-Robots-Tag", "all");
      return res.sendFile(fullFile);
    });
  });

  const httpServer = http.createServer(app);

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === "true" ? false : { server: httpServer },
      },
      appType: "spa",
    });

    app.get(["/invite/:id", "/meeting/:id"], async (req, res, next) => {
      try {
        const roomId = String(req.params.id || "").trim();
        const routeType = req.path.startsWith("/meeting/") ? "meeting" : "invite";
        const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
        const host = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${PORT}`;
        const origin = `${proto}://${host}`;
        const rawHtml = fs.readFileSync(path.join(ROOT_DIR, "index.html"), "utf8");
        const [transformed, meta] = await Promise.all([
          vite.transformIndexHtml(req.originalUrl, rawHtml),
          fetchMeetingForInvite(roomId),
        ]);
        const finalHtml = injectInviteMetaHtml(transformed, origin, roomId, meta, routeType);
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        return res.status(200).send(finalHtml);
      } catch (err) {
        return next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath, { extensions: ["html"] }));

    app.get(["/invite/:id", "/meeting/:id"], async (req, res) => {
      try {
        const roomId = String(req.params.id || "").trim();
        const routeType = req.path.startsWith("/meeting/") ? "meeting" : "invite";
        const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
        const host = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${PORT}`;
        const origin = `${proto}://${host}`;
        const rawHtml = fs.readFileSync(path.join(distPath, "index.html"), "utf8");
        const meta = await fetchMeetingForInvite(roomId);
        const finalHtml = injectInviteMetaHtml(rawHtml, origin, roomId, meta, routeType);
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        return res.status(200).send(finalHtml);
      } catch {
        return res.sendFile(path.join(distPath, "index.html"));
      }
    });

    app.get("*", (req, res) => {
      const cleanReqPath = req.path.replace(/^\/+|\/+$/g, "");
      if (/^(dashboard|meeting|isolated-feed|feed|invite|shared)(\/|$)/.test(cleanReqPath)) {
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
      }
      if (cleanReqPath) {
        const candidateHtml = path.join(distPath, `${cleanReqPath}.html`);
        if (fs.existsSync(candidateHtml)) {
          return res.sendFile(candidateHtml);
        }
      }
      return res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const transcribeWss = new WebSocketServer({ noServer: true });

  httpServer.on("clientError", (err, socket) => {
    if ((err as any)?.code === "ECONNRESET" || !socket.writable) return;
    try {
      socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    } catch {}
  });

  transcribeWss.on("error", (err) => {
    console.warn("[Live Transcribe] WebSocket server error:", err?.message || err);
  });

  httpServer.on("upgrade", (req, socket, head) => {
    socket.on("error", () => {});
    const reqPath = (req.url || "").split("?")[0];
    if (reqPath === "/api/ai/transcribe-live") {
      transcribeWss.handleUpgrade(req, socket, head, (ws) => {
        transcribeWss.emit("connection", ws, req);
      });
      return;
    }
    if (process.env.DISABLE_HMR === "true") {
      try {
        socket.destroy();
      } catch {}
    }
  });

  transcribeWss.on("connection", async (clientWs, req) => {
    clientWs.on("error", (err) => {
      console.warn("[Live Transcribe] Client socket error:", err?.message || err);
    });
    const ai = getLiveAIClient();
    if (!ai) {
      if (clientWs.readyState === WsSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: "error", message: "Gemini API key not configured on this server." }));
        clientWs.close(1011, "Missing API key");
      }
      return;
    }

    let customVocabulary: string[] = [];
    let langCodes: string[] = [];
    try {
      const parsedUrl = new URL(req.url || "/api/ai/transcribe-live", `http://${req.headers.host || "localhost"}`);
      const vocabRaw = parsedUrl.searchParams.get("vocab") || "";
      if (vocabRaw) {
        customVocabulary = vocabRaw
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length >= 2 && s.length <= 48)
          .slice(0, 25);
      }
      const langRaw = parsedUrl.searchParams.get("lang") || "";
      if (langRaw) {
        langCodes = langRaw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 4);
      }
    } catch {}

    let liveSession: any = null;
    let isClosing = false;
    const pendingAudioQueue: Array<{ audio?: string; audioStreamEnd?: boolean }> = [];

    const connectLiveSession = async (includeVocab: boolean) => {
      return ai.live.connect({
        model: "gemini-3.5-transcribe-live",
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: {
            languageCodes: langCodes,
            ...(includeVocab && customVocabulary.length > 0 ? { customVocabulary } : {}),
          },
        },
        callbacks: {
          onopen: () => {
            if (clientWs.readyState === WsSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: "ready", model: "gemini-3.5-transcribe-live" }));
            }
          },
          onmessage: (message: LiveServerMessage) => {
            if (clientWs.readyState !== WsSocket.OPEN) return;
            const content = message.serverContent;
            if (content?.interimInputTranscription?.text) {
              clientWs.send(
                JSON.stringify({
                  type: "interim",
                  text: content.interimInputTranscription.text,
                })
              );
            }
            if (content?.inputTranscription?.text) {
              clientWs.send(
                JSON.stringify({
                  type: "final",
                  text: content.inputTranscription.text,
                  finished: content.inputTranscription.finished ?? true,
                })
              );
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.text && !content?.inputTranscription?.text) {
                clientWs.send(
                  JSON.stringify({
                    type: "final",
                    text: part.text,
                    finished: true,
                  })
                );
              }
            }
            if (content?.turnComplete) {
              clientWs.send(JSON.stringify({ type: "turnComplete" }));
            }
          },
          onerror: (err: any) => {
            const msg = String(err?.message || err || "Live transcription error");
            console.warn("[Live Transcribe] Gemini session error:", msg);
            if (clientWs.readyState === WsSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: "error", message: msg }));
            }
          },
          onclose: (ev: any) => {
            if (!isClosing && clientWs.readyState === WsSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: "closed", reason: ev?.reason || "Session closed" }));
              clientWs.close();
            }
          },
        },
      });
    };

    clientWs.on("message", (rawMsg) => {
      if (isClosing) return;
      try {
        const parsed = JSON.parse(rawMsg.toString());
        if (parsed?.ping) {
          if (clientWs.readyState === WsSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: "pong", ts: Date.now() }));
          }
          return;
        }
        if (parsed?.audio && typeof parsed.audio === "string") {
          if (liveSession) {
            try {
              liveSession.sendRealtimeInput({
                audio: { data: parsed.audio, mimeType: "audio/pcm;rate=16000" },
              });
            } catch (sendErr: any) {
              console.warn("[Live Transcribe] Upstream send failed:", sendErr?.message || sendErr);
              if (clientWs.readyState === WsSocket.OPEN) {
                clientWs.send(JSON.stringify({ type: "closed", reason: "Upstream stream closed" }));
                clientWs.close();
              }
            }
          } else if (pendingAudioQueue.length < 40) {
            pendingAudioQueue.push({ audio: parsed.audio });
          }
        } else if (parsed?.audioStreamEnd) {
          if (liveSession) {
            try {
              liveSession.sendRealtimeInput({ audioStreamEnd: true });
            } catch {}
          } else {
            pendingAudioQueue.push({ audioStreamEnd: true });
          }
        }
      } catch {}
    });

    clientWs.on("close", () => {
      isClosing = true;
      try {
        liveSession?.close();
      } catch {}
      liveSession = null;
    });

    try {
      try {
        liveSession = await connectLiveSession(true);
      } catch (firstErr) {
        if (customVocabulary.length > 0) {
          liveSession = await connectLiveSession(false);
        } else {
          throw firstErr;
        }
      }

      if (isClosing) {
        try { liveSession?.close(); } catch {}
        return;
      }

      while (pendingAudioQueue.length > 0 && liveSession) {
        const queued = pendingAudioQueue.shift();
        if (queued?.audio) {
          liveSession.sendRealtimeInput({
            audio: { data: queued.audio, mimeType: "audio/pcm;rate=16000" },
          });
        } else if (queued?.audioStreamEnd) {
          liveSession.sendRealtimeInput({ audioStreamEnd: true });
        }
      }
    } catch (err: any) {
      const { message } = extractCleanAiError(err, "Could not start Gemini live transcription");
      console.warn("[Live Transcribe] Connection failed:", message);
      if (clientWs.readyState === WsSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: "error", message }));
        clientWs.close(1011, "Upstream connect failed");
      }
      return;
    }
  });

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
    setTimeout(() => {
      void processDueMeetingReminders().catch(() => {});
    }, 15_000);
    setInterval(() => {
      void processDueMeetingReminders().catch(() => {});
    }, 60_000);
  });
}

process.on("unhandledRejection", (reason) => {
  console.warn("[Server] Unhandled promise rejection:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[Server] Uncaught exception:", err);
});

startServer().catch((err) => {
  console.error("[Server] Failed to start:", err);
  process.exit(1);
});
