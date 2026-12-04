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
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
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
  let aiTranscribeCooldownUntil = 0;
  let aiNotesCooldownUntil = 0;
  let aiWorkspaceCooldownUntil = 0;

  const isRateLimitErr = (err: any): boolean => {
    const msg = String(err?.message || err || "").toLowerCase();
    return (
      msg.includes("429") ||
      msg.includes("resource_exhausted") ||
      msg.includes("quota") ||
      msg.includes("rate limit")
    );
  };

  const isModelMissingErr = (err: any): boolean => {
    const msg = String(err?.message || err || "").toLowerCase();
    return msg.includes("404") || msg.includes("not found") || msg.includes("not_found") || msg.includes("unsupported");
  };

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
    } catch (firstErr) {
      if (isRateLimitErr(firstErr)) throw firstErr;
      return await withTimeout(attemptModel("gemini-3.1-flash-lite", false), 9000, "FALLBACK");
    }
  };

  // AI Video Feed Lighting & Color Analysis
  app.post("/api/ai/analyze-feed", async (req, res) => {
    const { imageBase64 } = req.body || {};
    if (!imageBase64) {
      return res.status(200).json({ status: "paused", enhancements: null, retryAfterMs: 30_000 });
    }

    const now = Date.now();
    if (now < aiAnalyzeCooldownUntil) {
      return res.status(200).json({
        status: "paused",
        enhancements: null,
        retryAfterMs: Math.max(30_000, aiAnalyzeCooldownUntil - now),
      });
    }

    const ai = getAIClient();
    if (!ai) {
      return res.status(200).json({ status: "paused", enhancements: null, retryAfterMs: 300_000 });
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
      } catch (firstErr) {
        if (isRateLimitErr(firstErr)) throw firstErr;
        parsed = await withTimeout(callVisionModel("gemini-3.1-flash-lite"), 8000, "FALLBACK");
      }

      return res.json({
        status: "success",
        source: "gemini",
        enhancements: parsed
      });
    } catch (aiErr: any) {
      const { statusCode, message } = extractCleanAiError(aiErr, "Frame analysis paused");
      if (statusCode === 429) {
        aiAnalyzeCooldownUntil = Date.now() + 5 * 60 * 1000;
        return res.status(200).json({ status: "paused", enhancements: null, retryAfterMs: 300_000 });
      }
      console.warn("[AI Feed Analyzer] Gemini notice:", message);
      aiAnalyzeCooldownUntil = Date.now() + 2 * 60 * 1000;
      return res.status(200).json({ status: "paused", enhancements: null, retryAfterMs: 120_000 });
    }
  });

  // AI Meeting Note-Taking & Summaries
  app.post("/api/ai/meeting-notes", async (req, res) => {
    const { transcript, existingNotes, meetingTitle, formatType, participants, duration } = req.body || {};

    if (!transcript && !existingNotes) {
      return res.status(200).json({ status: "paused", retryAfterMs: 5000 });
    }

    const now = Date.now();
    if (now < aiNotesCooldownUntil) {
      return res.status(200).json({
        status: "paused",
        retryAfterMs: Math.max(15_000, aiNotesCooldownUntil - now),
      });
    }

    const ai = getAIClient();
    if (!ai) {
      return res.status(200).json({ status: "paused", retryAfterMs: 300_000 });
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
      const { statusCode, message } = extractCleanAiError(err, "AI meeting notes paused");
      console.warn("[AI Meeting Notes] Gemini paused:", message);
      const pauseMs = statusCode === 429 ? 180_000 : 45_000;
      aiNotesCooldownUntil = Date.now() + pauseMs;
      return res.status(200).json({ status: "paused", retryAfterMs: pauseMs });
    }
  });

  // AI Shared Workspace Assistance (Text Editing, Formatting, Improving, Suggestions)
  app.post("/api/ai/workspace-assist", async (req, res) => {
    const { content, instruction, action, fileName } = req.body || {};
    const rawContent = typeof content === "string" ? content : "";
    const cleanInstruction = typeof instruction === "string" ? instruction.trim() : "";

    if (rawContent.startsWith("data:") || (!rawContent.trim() && !cleanInstruction)) {
      return res.status(200).json({ status: "paused", retryAfterMs: 5000 });
    }

    const now = Date.now();
    if (now < aiWorkspaceCooldownUntil) {
      return res.status(200).json({
        status: "paused",
        retryAfterMs: Math.max(15_000, aiWorkspaceCooldownUntil - now),
      });
    }

    const ai = getAIClient();
    if (!ai) {
      return res.status(200).json({ status: "paused", retryAfterMs: 300_000 });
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
      const { statusCode, message } = extractCleanAiError(err, "Workspace assist paused");
      console.warn("[AI Workspace Assist] Gemini paused:", message);
      const pauseMs = statusCode === 429 ? 180_000 : 45_000;
      aiWorkspaceCooldownUntil = Date.now() + pauseMs;
      return res.status(200).json({ status: "paused", retryAfterMs: pauseMs });
    }
  });

  const sanitizeTranscriptOutput = (raw: string): string => {
    const cleaned = raw
      .replace(/^["'`]+|["'`]+$/g, "")
      .replace(/^(?:\[(?:silence|noise|music|inaudible|applause|laughter|background[^\]]*|no speech)\]|\((?:silence|noise|music|inaudible|applause|laughter|background[^)]*|no speech)\))\s*/gi, "")
      .replace(/^(?:transcript|speaker\s*\d*|audio)\s*:\s*/i, "")
      .trim();

    if (
      !cleaned ||
      /^(?:no speech|silence|inaudible|background noise|music|applause|laughter|none|empty|subtitles by.*|thanks for watching\.?|thank you for watching\.?|\.+)$/i.test(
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
      return res.status(200).json({ status: "ok", text: "", model: "empty" });
    }

    const now = Date.now();
    if (now < aiTranscribeCooldownUntil) {
      return res.status(200).json({
        status: "paused",
        text: "",
        retryAfterMs: Math.max(10_000, aiTranscribeCooldownUntil - now),
      });
    }

    const ai = getAIClient();
    if (!ai) {
      return res.status(200).json({ status: "paused", text: "", retryAfterMs: 300_000 });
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
          let sumSq = 0;
          const sampleCount = Math.floor((rawWav.length - 44) / 2);
          for (let i = 44; i + 1 < rawWav.length; i += 2) {
            const s = rawWav.readInt16LE(i) / 32768;
            const a = Math.abs(s);
            if (a > peak) peak = a;
            sumSq += s * s;
          }
          const rms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0;
          if (rms < 0.0022 && peak < 0.015) {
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
        "Listen carefully to the spoken speech in this audio clip and produce a clean, accurate, verbatim transcript.",
        language && language !== "auto"
          ? `Expected language: ${String(language).trim()}.`
          : "Detect the exact spoken language automatically and write it in that same language.",
        vocabList.length > 0 ? `Names & domain vocabulary for exact spelling: ${vocabList.join(", ")}.` : "",
        contextText
          ? `Immediately preceding context (for continuity & spelling only — NEVER repeat these words): "${contextText}"`
          : "",
        "Transcribe ONLY what is clearly spoken in this clip. Never invent words, never translate, and return empty text if there is only background noise, breaths, clicks, or silence.",
        "Output ONLY the spoken words with proper punctuation and capitalization — no timestamps, no speaker prefixes, no commentary.",
      ]
        .filter(Boolean)
        .join(" ");

      const audioPart = {
        inlineData: {
          mimeType: safeMime,
          data: cleanBase64,
        },
      };

      const callTranscribe = async (modelId: string) => {
        const response = await ai.models.generateContent({
          model: modelId,
          contents: { parts: [audioPart, { text: prompt }] },
          ...(modelId === "gemini-3.5-transcribe" ? {} : { config: { temperature: 0 } }),
        });
        return (response.text || "").trim();
      };

      let raw = "";
      let usedModel = "gemini-3.5-transcribe";
      try {
        raw = await withTimeout(callTranscribe("gemini-3.5-transcribe"), 9500, "TRANSCRIBE");
      } catch (primaryErr: any) {
        if (isRateLimitErr(primaryErr)) {
          aiTranscribeCooldownUntil = Date.now() + 45_000;
          return res.status(200).json({ status: "paused", text: "", retryAfterMs: 45_000 });
        }
        if (isModelMissingErr(primaryErr)) {
          usedModel = "gemini-3.1-flash-lite";
          raw = await withTimeout(callTranscribe(usedModel), 9500, "TRANSCRIBE_FALLBACK");
        } else {
          throw primaryErr;
        }
      }

      const normalized = sanitizeTranscriptOutput(raw);
      return res.json({ status: "ok", text: normalized, model: usedModel });
    } catch (err: any) {
      const { statusCode, message } = extractCleanAiError(err, "Audio transcription paused");
      if (statusCode === 429) {
        aiTranscribeCooldownUntil = Date.now() + 45_000;
        return res.status(200).json({ status: "paused", text: "", retryAfterMs: 45_000 });
      }
      console.warn("[AI Transcribe] Gemini notice:", message);
      aiTranscribeCooldownUntil = Date.now() + 20_000;
      return res.status(200).json({ status: "paused", text: "", retryAfterMs: 20_000 });
    }
  });

  const normalizeLiveKitWsUrl = (rawUrl: string): string => {
    const trimmed = rawUrl.trim().replace(/\/+$/, "");
    if (!trimmed) return "";
    if (/^wss?:\/\//i.test(trimmed)) return trimmed;
    if (/^https:\/\//i.test(trimmed)) return trimmed.replace(/^https:\/\//i, "wss://");
    if (/^http:\/\//i.test(trimmed)) return trimmed.replace(/^http:\/\//i, "ws://");
    return `wss://${trimmed}`;
  };

  const normalizeLiveKitHttpUrl = (rawUrl: string): string => {
    const trimmed = rawUrl.trim().replace(/\/+$/, "");
    if (!trimmed) return "";
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (/^wss:\/\//i.test(trimmed)) return trimmed.replace(/^wss:\/\//i, "https://");
    if (/^ws:\/\//i.test(trimmed)) return trimmed.replace(/^ws:\/\//i, "http://");
    return `https://${trimmed}`;
  };

  const resolveLiveKitEnv = () => {
    const apiKey = (process.env.LIVEKIT_API_KEY || "").trim();
    const apiSecret = (process.env.LIVEKIT_API_SECRET || "").trim();
    const rawUrl = (
      process.env.LIVEKIT_URL ||
      process.env.NEXT_PUBLIC_LIVEKIT_URL ||
      process.env.VITE_LIVEKIT_URL ||
      ""
    ).trim();
    return {
      apiKey,
      apiSecret,
      rawUrl,
      wsUrl: normalizeLiveKitWsUrl(rawUrl),
      httpHost: normalizeLiveKitHttpUrl(rawUrl),
    };
  };

  // LiveKit Token Generation Handler
  const handleTokenGeneration = async (req: express.Request, res: express.Response) => {
    const room = String(req.query.room || req.body?.room || "").trim();
    const rawUsername = String(req.query.username || req.body?.username || "").trim();
    const rawMetadata = req.query.metadata ?? req.body?.metadata ?? "";
    const metadata = typeof rawMetadata === "object" ? JSON.stringify(rawMetadata) : String(rawMetadata);
    const subscriberOnly = req.query.subscriberOnly === "true" || req.body?.subscriberOnly === true;

    console.log(`[Token API] Request for room: ${room}, user: ${rawUsername}, subscriberOnly: ${subscriberOnly}`);

    if (!room || !rawUsername) {
      return res.status(400).json({ error: "Missing room or username parameter" });
    }
    if (room.length > 128 || rawUsername.length > 128 || metadata.length > 4096) {
      return res.status(400).json({ error: "Invalid parameter length" });
    }

    const { apiKey, apiSecret, wsUrl, httpHost } = resolveLiveKitEnv();

    if (!apiKey || !apiSecret) {
      console.error("[Token API] Missing LIVEKIT_API_KEY or LIVEKIT_API_SECRET");
      return res.status(500).json({ error: "LiveKit server configuration missing" });
    }

    try {
      // Enforce automatic empty/departure timeouts on room creation so orphan rooms never linger
      if (httpHost) {
        try {
          const roomService = new RoomServiceClient(httpHost, apiKey, apiSecret);
          await withTimeout(
            roomService.createRoom({
              name: room,
              emptyTimeout: 60,
              departureTimeout: 20,
            }),
            1800,
            "CREATE_ROOM"
          );
        } catch (roomErr: any) {
          console.warn("[Token API] createRoom notice:", roomErr?.message || roomErr);
        }
      }

      const at = new AccessToken(apiKey, apiSecret, {
        identity: rawUsername,
        metadata,
        ttl: "90m",
      });

      at.addGrant({
        roomJoin: true,
        room,
        canPublish: !subscriberOnly,
        canSubscribe: true,
        canPublishData: !subscriberOnly,
        canUpdateOwnMetadata: !subscriberOnly,
      });

      const token = await at.toJwt();
      console.log(`[Token API] Successfully generated token for ${rawUsername} (room: ${room})`);
      res.json({ token, room, username: rawUsername, serverUrl: wsUrl });
    } catch (error: any) {
      console.error("[Token API] Error generating token:", error);
      res.status(500).json({ error: error?.message || "Failed to generate token" });
    }
  };

  app.get("/api/get-participant-token", handleTokenGeneration);
  app.post("/api/get-participant-token", handleTokenGeneration);

  const getLiveKitClients = () => {
    const { apiKey, apiSecret, httpHost } = resolveLiveKitEnv();
    if (!apiKey || !apiSecret || !httpHost) {
      throw new Error("LiveKit server configuration is missing");
    }
    return {
      egressClient: new EgressClient(httpHost, apiKey, apiSecret),
      roomService: new RoomServiceClient(httpHost, apiKey, apiSecret),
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
    const room = String(req.body?.room || "").trim();
    const identity = String(req.body?.identity || "").trim();
    if (!room || !identity || room.length > 128 || identity.length > 128) {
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

  // Server-enforced Room Deletion (immediately ends idle/finished room)
  app.post("/api/livekit/end-room", async (req, res) => {
    const room = String(req.body?.room || "").trim();
    if (!room || room.length > 128) {
      return res.status(400).json({ error: "Valid room is required" });
    }
    try {
      const { roomService } = getLiveKitClients();
      await roomService.deleteRoom(room);
      return res.json({ status: "ended", room });
    } catch (err: any) {
      const msg = String(err?.message || err || "");
      if (/not found|404|does not exist/i.test(msg)) {
        return res.json({ status: "already-ended", room });
      }
      console.warn("[LiveKit EndRoom] Notice:", msg);
      return res.status(200).json({ status: "fallback-disconnect", notice: msg });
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
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === "true" ? false : undefined,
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
  });
}

process.on("unhandledRejection", (reason) => {
  console.warn("[Server] Unhandled promise rejection:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[Server] Uncaught exception:", err);
});

startServer();
