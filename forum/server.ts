import express from "express";
import http from "http";
import { WebSocketServer, WebSocket as WsSocket } from "ws";
import { createServer as createViteServer } from "vite";
import fs from "fs";
import path from "path";
import { fetchMeetingForInvite, resolveInvitePreviewImage, injectInviteMetaHtml } from "./api/_inviteHelper";
import {
  AccessToken,
  EgressClient,
  RoomServiceClient,
  StreamOutput,
  StreamProtocol,
  EncodingOptionsPreset,
} from "livekit-server-sdk";
import { GoogleGenAI, LiveServerMessage, Modality, ThinkingLevel } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const ROOT_DIR = process.cwd();

// Lazy Gemini client helper
let aiClient: GoogleGenAI | null = null;
let liveAiClient: GoogleGenAI | null = null;
function getAIClient(): GoogleGenAI | null {
  if (!aiClient && process.env.GEMINI_API_KEY) {
    aiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }
  return aiClient;
}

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

  let aiAnalyzeCooldownUntil = 0;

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

  const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
    Promise.race([
      promise,
      new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label}_TIMEOUT`)), ms)),
    ]);

  const generateTextResilient = async (ai: GoogleGenAI, promptText: string): Promise<string> => {
    const attemptModel = async (modelId: string, useLowThinking: boolean) => {
      const resp = await ai.models.generateContent({
        model: modelId,
        contents: promptText,
        config: useLowThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : undefined,
      });
      const text = resp.text?.trim() || "";
      if (!text) throw new Error("EMPTY_MODEL_RESPONSE");
      return text;
    };

    try {
      return await withTimeout(attemptModel("gemini-4-hydrogen", true), 5500, "PRIMARY");
    } catch {
      return await withTimeout(attemptModel("gemini-3.1-flash-lite", false), 9000, "FALLBACK");
    }
  };

  // AI Video Feed Lighting & Color Analysis
  app.post("/api/ai/analyze-feed", async (req, res) => {
    const { imageBase64 } = req.body || {};
    if (!imageBase64) {
      return res.status(400).json({ error: "Missing imageBase64 snapshot" });
    }

    if (Date.now() < aiAnalyzeCooldownUntil) {
      return res.status(429).json({
        error: "AI analysis temporarily paused after rate-limit response. Try again shortly."
      });
    }

    const ai = getAIClient();
    if (!ai) {
      return res.status(503).json({ error: "Gemini API key not configured in server secrets." });
    }

    const base64Data = String(imageBase64).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
    const analysisPrompt = `You are an expert computational photography engineer and video colorist analyzing this webcam feed snapshot in real-time.
Evaluate the lighting and complexion conditions:
1. Is the scene underexposed / dark, overexposed, backlit (bright background, dim face), or normal?
2. Does the scene have a warm/yellow tungsten bulb cast, cool blue fluorescent shadow, or natural daylight?
3. What are the optimal color correction values?

Respond ONLY with valid JSON in this exact structure without markdown fences:
{
  "sceneCondition": "lowlight" | "backlit" | "normal" | "overexposed" | "warm_cast" | "cool_cast",
  "brightness": number between 90 and 135,
  "contrast": number between 95 and 125,
  "saturation": number between 100 and 125,
  "warmth": number between -15 and 15,
  "shadowLift": number between 0 and 35,
  "skinSmoothing": number between 0 and 100,
  "diagnosis": "Short 1-sentence explanation of detected lighting and what was adjusted"
}`;

    const callVisionModel = async (modelId: string) => {
      const response = await ai.models.generateContent({
        model: modelId,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: "image/jpeg",
                data: base64Data,
              },
            },
            { text: analysisPrompt },
          ],
        },
        config: {
          responseMimeType: "application/json",
        },
      });
      const textOutput = (response.text || "")
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      if (!textOutput) throw new Error("EMPTY_MODEL_RESPONSE");
      return JSON.parse(textOutput);
    };

    try {
      let parsed: any;
      try {
        parsed = await withTimeout(callVisionModel("gemini-4-hydrogen"), 5000, "PRIMARY");
      } catch {
        parsed = await withTimeout(callVisionModel("gemini-3.1-flash-lite"), 8000, "FALLBACK");
      }

      return res.json({
        status: "success",
        source: "gemini",
        enhancements: parsed
      });
    } catch (aiErr: any) {
      const { statusCode, message } = extractCleanAiError(aiErr, "Failed to analyze frame");
      if (statusCode === 429) {
        aiAnalyzeCooldownUntil = Date.now() + 5 * 60 * 1000;
      }
      console.warn("[AI Feed Analyzer] Gemini API error:", message);
      return res.status(statusCode).json({ error: message });
    }
  });

  // AI Meeting Note-Taking & Summaries
  app.post("/api/ai/meeting-notes", async (req, res) => {
    const { transcript, existingNotes, meetingTitle, formatType, participants, duration } = req.body || {};

    if (!transcript && !existingNotes) {
      return res.status(400).json({ error: "No transcript or notes content provided yet." });
    }

    const ai = getAIClient();
    if (!ai) {
      return res.status(503).json({ error: "Gemini API key not configured in server secrets." });
    }

    const attendeesList = Array.isArray(participants) && participants.length > 0
      ? participants.join(", ")
      : "Meeting Attendees";
    const dateLabel = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    const safeTitle = String(meetingTitle || "Meeting Session").slice(0, 140);
    const clippedTranscript = transcript ? String(transcript).slice(-28000) : "";
    const clippedNotes = existingNotes ? String(existingNotes).slice(-8000) : "";
    const sourceContent = [
      clippedTranscript ? `Spoken Transcript & Chat:\n${clippedTranscript}` : "",
      clippedNotes ? `Manual Notes:\n${clippedNotes}` : "",
    ].filter(Boolean).join("\n\n");

    let formatInstructions = "";
    if (formatType === "action_items") {
      formatInstructions = `Extract a clean, specific checklist of Action Items & Decisions from the session:
# Action Items: ${safeTitle}
**Date**: ${dateLabel}
**Attendees**: ${attendeesList}

## Action Items & Owners
- [ ] **[Speaker / Assignee]**: Exact concrete task, deadline or follow-up mentioned

## Key Decisions
- Concrete decisions made, attributed to who proposed/confirmed them`;
    } else if (formatType === "summary") {
      formatInstructions = `Generate a crisp executive summary in Markdown (under 600 words):
# Meeting Summary: ${safeTitle}
**Date**: ${dateLabel}
**Attendees**: ${attendeesList}

## Executive Overview
(2-4 clear sentences summarizing the goal and outcome of the meeting)

## Key Points by Speaker
- **Speaker Name**: Specific points, updates, or ideas they shared

## Decisions & Next Steps
- [ ] **Owner**: Clear next steps or deliverables`;
    } else {
      formatInstructions = `Generate comprehensive, cleanly formatted AI Meeting Notes in Markdown preserving exact speaker attribution (under 900 words):
# AI Meeting Notes: ${safeTitle}
**Date**: ${dateLabel}
**Attendees**: ${attendeesList}

## Executive Overview
(Concise summary of the discussion and primary outcomes)

## Discussion Breakdown (Speaker Highlights)
- **Speaker Name**: Detailed summary of what they said and raised

## Key Decisions
- Explicit alignments or conclusions reached

## Action Items
- [ ] **Owner**: Specific deliverable or follow-up task

## Notable Context & Open Questions
- Any unresolved topics, links, or notes`;
    }

    try {
      const prompt = `You are an expert executive meeting assistant. Transform the following real meeting conversation into clean, accurate, well-structured GitHub-flavored Markdown. Only report facts, topics, quotes, and tasks present in the source content — attribute points accurately to the named speakers.

Meeting Title: ${safeTitle}
Attendees: ${attendeesList}
${duration ? `Duration: ${duration}` : ""}

"""
${sourceContent}
"""

Required Format:
${formatInstructions}

Return ONLY the formatted Markdown document without extra preamble or code fences.`;

      const outputText = await generateTextResilient(ai, prompt);
      return res.json({
        status: "success",
        source: "gemini",
        notes: outputText,
        summary: outputText,
        result: outputText
      });
    } catch (err: any) {
      const { statusCode, message } = extractCleanAiError(err, "Failed to generate AI meeting notes");
      console.warn("[AI Meeting Notes] Gemini API error:", message);
      return res.status(statusCode).json({ error: message });
    }
  });

  // AI Shared Workspace Assistance (Text Editing, Formatting, Improving, Suggestions)
  app.post("/api/ai/workspace-assist", async (req, res) => {
    const { content, instruction, action, fileName } = req.body || {};
    const rawContent = typeof content === "string" ? content : "";
    const cleanInstruction = typeof instruction === "string" ? instruction.trim() : "";

    if (rawContent.startsWith("data:")) {
      return res.status(400).json({ error: "Writing Assist supports text and code documents only." });
    }
    if (!rawContent.trim() && !cleanInstruction) {
      return res.status(400).json({ error: "Add text to your document or type an instruction first." });
    }

    const ai = getAIClient();
    if (!ai) {
      return res.status(503).json({ error: "Gemini API key not configured in server secrets." });
    }

    try {
      let taskPrompt = "";
      switch (action) {
        case "improve":
          taskPrompt = "Improve the clarity, precision, and professional tone of this text. Keep the core meaning intact while making it clean, succinct, and natural:";
          break;
        case "fix":
          taskPrompt = "Fix all grammar, spelling, punctuation, and syntax errors in this text while preserving the original structure:";
          break;
        case "summarize":
          taskPrompt = "Summarize the key points in this document concisely using structured bullet points:";
          break;
        case "format":
          taskPrompt = "Clean up and format this content neatly with clean headers, bullet points, or code blocks where appropriate:";
          break;
        default:
          taskPrompt = cleanInstruction
            ? `Perform the following editing or writing task: ${cleanInstruction}`
            : "Improve and polish this text:";
      }

      const clippedContent = rawContent.slice(0, 24000);
      const fullPrompt = clippedContent.trim()
        ? `${taskPrompt}
File: ${fileName || "document.txt"}

Content to process:
\`\`\`
${clippedContent}
\`\`\`

Return ONLY the processed text replacement without introductory greetings or meta-commentary.`
        : `${taskPrompt}
File: ${fileName || "document.txt"}

Return ONLY the generated document content without introductory greetings or meta-commentary.`;

      const resultText = await generateTextResilient(ai, fullPrompt);
      return res.json({
        status: "success",
        source: "gemini",
        result: resultText
      });
    } catch (err: any) {
      const { statusCode, message } = extractCleanAiError(err, "Workspace assist failed");
      console.warn("[AI Workspace Assist] Gemini API error:", message);
      return res.status(statusCode).json({ error: message });
    }
  });

  const sanitizeTranscriptOutput = (raw: string): string => {
    const cleaned = raw
      .replace(/^["'`]+|["'`]+$/g, "")
      .replace(/^(\[[^\]]*\]|\([^)]*\))\s*/g, "")
      .replace(/^(?:transcript|speaker\s*\d*|audio)\s*:\s*/i, "")
      .trim();

    if (
      !cleaned ||
      /^(no speech|silence|inaudible|background noise|music|applause|laughter|none|empty|subtitles by.*|thanks for watching\.?|thank you for watching\.?|\.+)$/i.test(
        cleaned
      )
    ) {
      return "";
    }
    return cleaned;
  };

  // High-accuracy chunked audio transcription (WAV/WebM fallback for serverless or WS fallback)
  app.post("/api/ai/transcribe", async (req, res) => {
    const { audioBase64, mimeType, language, previousContext, customVocabulary } = req.body || {};
    if (!audioBase64 || typeof audioBase64 !== "string") {
      return res.status(400).json({ error: "Missing audioBase64 payload" });
    }

    const ai = getAIClient();
    if (!ai) {
      return res.status(503).json({ error: "Gemini API key not configured in server secrets." });
    }

    try {
      const cleanBase64 = audioBase64.replace(/^data:audio\/[a-zA-Z0-9.+-]+;base64,/, "");
      const safeMime =
        typeof mimeType === "string" && mimeType.startsWith("audio/")
          ? mimeType.split(";")[0]
          : "audio/wav";

      if (safeMime === "audio/wav") {
        const rawWav = Buffer.from(cleanBase64, "base64");
        if (rawWav.length > 44) {
          let peak = 0;
          for (let i = 44; i + 1 < rawWav.length; i += 2) {
            const sample = Math.abs(rawWav.readInt16LE(i)) / 32768;
            if (sample > peak) peak = sample;
            if (peak >= 0.006) break;
          }
          if (peak < 0.006) {
            return res.json({ status: "ok", text: "", model: "vad-silence-skip" });
          }
        }
      }

      const vocabList = Array.isArray(customVocabulary)
        ? customVocabulary
            .map((v: any) => String(v || "").trim())
            .filter((v: string) => v.length >= 2 && v.length <= 48)
            .slice(0, 25)
        : [];
      const contextText =
        typeof previousContext === "string" ? previousContext.replace(/\s+/g, " ").trim().slice(-180) : "";

      const prompt = [
        "Transcribe all clear human speech in this audio clip accurately and verbatim.",
        language
          ? `Language hint: ${String(language).trim()}.`
          : "Automatically detect the spoken language or accent.",
        vocabList.length > 0 ? `Relevant names or terms: ${vocabList.join(", ")}.` : "",
        contextText
          ? `Prior context (DO NOT repeat this; use only for spelling and sentence flow): "${contextText}"`
          : "",
        'If the clip contains only silence, breathing, tapping, or background noise with no clear spoken words, return an empty string "".',
        "Return ONLY the spoken words with natural punctuation and capitalization—no brackets, timestamps, labels, or commentary.",
      ]
        .filter(Boolean)
        .join(" ");

      const audioPart = {
        inlineData: {
          mimeType: safeMime,
          data: cleanBase64,
        },
      };

      const callTranscribe = async (modelId: string, client: GoogleGenAI = ai) => {
        const response = await client.models.generateContent({
          model: modelId,
          contents: { parts: [audioPart, { text: prompt }] },
          ...(modelId === "gemini-3.5-transcribe" ? {} : { config: { temperature: 0 } }),
        });
        return (response.text || "").trim();
      };

      let raw = "";
      let usedModel = "";
      let lastErr: unknown = null;
      const transcribeClient = getLiveAIClient() || ai;
      const attempts: Array<{ model: string; client: GoogleGenAI }> = [
        { model: "gemini-3.5-transcribe", client: transcribeClient },
        { model: "gemini-4-hydrogen", client: ai },
        { model: "gemini-3.1-flash-lite", client: ai },
      ];
      for (const attempt of attempts) {
        try {
          raw = await withTimeout(callTranscribe(attempt.model, attempt.client), 10000, attempt.model.toUpperCase());
          usedModel = attempt.model;
          lastErr = null;
          break;
        } catch (modelErr: any) {
          lastErr = modelErr;
          console.warn(`[AI Transcribe] ${attempt.model} failed:`, modelErr?.message || modelErr);
        }
      }
      if (lastErr) {
        throw lastErr;
      }

      const normalized = sanitizeTranscriptOutput(raw);
      return res.json({ status: "ok", text: normalized, model: usedModel });
    } catch (err: any) {
      const { statusCode, message } = extractCleanAiError(err, "Audio transcription failed");
      console.warn("[AI Transcribe] Gemini API error:", message);
      return res.status(statusCode).json({ error: message });
    }
  });

  // LiveKit Token Generation Handler
  const handleTokenGeneration = async (req: express.Request, res: express.Response) => {
    const room = (req.query.room || req.body?.room) as string;
    const username = (req.query.username || req.body?.username) as string;
    const metadata = (req.query.metadata || req.body?.metadata || "") as string;
    const subscriberOnly = req.query.subscriberOnly === "true" || req.body?.subscriberOnly === true;

    console.log(`[Token API] Request for room: ${room}, user: ${username}, subscriberOnly: ${subscriberOnly}`);

    if (!room || !username) {
      return res.status(400).json({ error: "Missing room or username parameter" });
    }

    const apiKey = process.env.LIVEKIT_API_KEY || "APIKKz48zYgzLs5";
    const apiSecret = process.env.LIVEKIT_API_SECRET || "xxFMWxVfAtzMUJf1WXGHZj2Kp7plcChVagiQJAfYNzcB";

    if (!apiKey || !apiSecret) {
      console.error("[Token API] Missing API Key or Secret");
      return res.status(500).json({ error: "LiveKit server configuration missing" });
    }

    try {
      const at = new AccessToken(apiKey, apiSecret, {
        identity: username,
        metadata: typeof metadata === "object" ? JSON.stringify(metadata) : metadata,
      });

      at.addGrant({
        roomJoin: true,
        room: room,
        canPublish: !subscriberOnly,
        canSubscribe: true,
        canPublishData: !subscriberOnly,
        canUpdateOwnMetadata: !subscriberOnly,
      });

      const token = await at.toJwt();
      console.log(`[Token API] Successfully generated token for ${username} (room: ${room})`);
      res.json({ token, room, username });
    } catch (error: any) {
      console.error("[Token API] Error generating token:", error);
      res.status(500).json({ error: error?.message || "Failed to generate token" });
    }
  };

  app.get("/api/get-participant-token", handleTokenGeneration);
  app.post("/api/get-participant-token", handleTokenGeneration);

  const getLiveKitClients = () => {
    const rawUrl = process.env.VITE_LIVEKIT_URL || process.env.LIVEKIT_URL || "https://forum-xchlx8up.livekit.cloud";
    const host = rawUrl.replace(/^wss?:\/\//, "https://");
    const apiKey = process.env.LIVEKIT_API_KEY || "APIKKz48zYgzLs5";
    const apiSecret = process.env.LIVEKIT_API_SECRET || "xxFMWxVfAtzMUJf1WXGHZj2Kp7plcChVagiQJAfYNzcB";
    return {
      egressClient: new EgressClient(host, apiKey, apiSecret),
      roomService: new RoomServiceClient(host, apiKey, apiSecret),
    };
  };

  // Start LiveKit Room Composite RTMP Stream
  app.post("/api/livekit/egress-start", async (req, res) => {
    const { room, rtmpUrl, streamKey, layout } = req.body || {};
    if (!room || !rtmpUrl) {
      return res.status(400).json({ error: "Room ID and RTMP URL are required." });
    }
    try {
      const { egressClient } = getLiveKitClients();
      const base = String(rtmpUrl).replace(/\/+$/, "");
      const fullUrl = streamKey ? `${base}/${String(streamKey).replace(/^\/+/, "")}` : base;
      const streamOutput = new StreamOutput({
        protocol: StreamProtocol.RTMP,
        urls: [fullUrl],
      });
      const info = await egressClient.startRoomCompositeEgress(
        room,
        { stream: streamOutput },
        {
          layout: layout || "grid",
          encodingOptions: EncodingOptionsPreset.H264_1080P_30,
        }
      );
      return res.json({ status: "started", egressId: info.egressId, info });
    } catch (err: any) {
      console.error("[LiveKit Egress Start] Error:", err?.message || err);
      return res.status(502).json({
        error: err?.message || "Failed to start LiveKit RTMP Egress stream. Verify RTMP endpoint and LiveKit Egress quota.",
      });
    }
  });

  // Stop LiveKit Egress Stream
  app.post("/api/livekit/egress-stop", async (req, res) => {
    const { egressId, room } = req.body || {};
    try {
      const { egressClient } = getLiveKitClients();
      if (egressId) {
        const info = await egressClient.stopEgress(egressId);
        return res.json({ status: "stopped", egressId: info.egressId });
      }
      if (room) {
        const active = await egressClient.listEgress({ roomName: room, active: true });
        await Promise.all(active.map((e) => egressClient.stopEgress(e.egressId)));
        return res.json({ status: "stopped", stoppedCount: active.length });
      }
      return res.status(400).json({ error: "egressId or room is required." });
    } catch (err: any) {
      console.error("[LiveKit Egress Stop] Error:", err?.message || err);
      return res.status(502).json({ error: err?.message || "Failed to stop Egress stream" });
    }
  });

  // Server-enforced Host Removal
  app.post("/api/livekit/remove-participant", async (req, res) => {
    const { room, identity } = req.body || {};
    if (!room || !identity) {
      return res.status(400).json({ error: "room and identity are required" });
    }
    try {
      const { roomService } = getLiveKitClients();
      await roomService.removeParticipant(room, identity);
      return res.json({ status: "removed", room, identity });
    } catch (err: any) {
      console.warn("[LiveKit RemoveParticipant] Notice:", err?.message || err);
      return res.status(200).json({ status: "fallback-data-channel", notice: err?.message });
    }
  });

  // Server-enforced Host Mute Track
  app.post("/api/livekit/mute-track", async (req, res) => {
    const { room, identity, trackSid, muted } = req.body || {};
    if (!room || !identity || !trackSid) {
      return res.status(400).json({ error: "room, identity, and trackSid are required" });
    }
    try {
      const { roomService } = getLiveKitClients();
      await roomService.mutePublishedTrack(room, identity, trackSid, muted !== false);
      return res.json({ status: "ok", room, identity, trackSid, muted: muted !== false });
    } catch (err: any) {
      console.warn("[LiveKit MuteTrack] Notice:", err?.message || err);
      return res.status(200).json({ status: "fallback-data-channel", notice: err?.message });
    }
  });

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

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });

    app.get("/invite/:id", async (req, res, next) => {
      try {
        const roomId = String(req.params.id || "").trim();
        const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
        const host = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${PORT}`;
        const origin = `${proto}://${host}`;
        const rawHtml = fs.readFileSync(path.join(ROOT_DIR, "index.html"), "utf8");
        const [transformed, meta] = await Promise.all([
          vite.transformIndexHtml(req.originalUrl, rawHtml),
          fetchMeetingForInvite(roomId),
        ]);
        const finalHtml = injectInviteMetaHtml(transformed, origin, roomId, meta);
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

    app.get("/invite/:id", async (req, res) => {
      try {
        const roomId = String(req.params.id || "").trim();
        const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
        const host = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${PORT}`;
        const origin = `${proto}://${host}`;
        const rawHtml = fs.readFileSync(path.join(distPath, "index.html"), "utf8");
        const meta = await fetchMeetingForInvite(roomId);
        const finalHtml = injectInviteMetaHtml(rawHtml, origin, roomId, meta);
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        return res.status(200).send(finalHtml);
      } catch {
        return res.sendFile(path.join(distPath, "index.html"));
      }
    });

    app.get("*", (req, res) => {
      const cleanReqPath = req.path.replace(/^\/+|\/+$/g, "");
      if (/^(dashboard|meeting|isolated-feed|feed|invite)(\/|$)/.test(cleanReqPath)) {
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

  const httpServer = http.createServer(app);
  const transcribeWss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req, socket, head) => {
    const reqPath = (req.url || "").split("?")[0];
    if (reqPath === "/api/ai/transcribe-live") {
      transcribeWss.handleUpgrade(req, socket, head, (ws) => {
        transcribeWss.emit("connection", ws, req);
      });
    }
  });

  transcribeWss.on("connection", async (clientWs, req) => {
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
  });
}

startServer();
