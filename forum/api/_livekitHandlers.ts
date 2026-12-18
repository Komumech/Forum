import {
  AccessToken,
  EgressClient,
  EncodingOptionsPreset,
  RoomServiceClient,
  StreamOutput,
  StreamProtocol,
} from 'livekit-server-sdk';
import {
  SAFE_ROOM_ID_REGEX,
  applyProtectedCors,
  checkSlidingRateLimit,
  getClientIp,
  inspectRoomAuthorization,
  isCallerAdmittedToLockedRoom,
  isCallerRoomHost,
  resolveLiveKitCredentials,
  sanitizeParticipantMetadata,
  validatePublicRtmpUrl,
  verifyFeedExportToken,
  verifyFirebaseBearer,
} from './_livekitAuth';
import { notifyAdminMeetingStarted } from './_webPush';

const ALLOWED_EGRESS_LAYOUTS = new Set([
  'grid',
  'speaker',
  'single-speaker',
  'grid-light',
  'speaker-light',
]);

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label}_TIMEOUT`)), ms)),
  ]);
}

export async function handleProtectedTokenRequest(req: any, res: any) {
  if (!applyProtectedCors(req, res, 'POST, OPTIONS')) {
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  const clientIp = getClientIp(req);
  const ipShort = checkSlidingRateLimit(`token_ip_1m:${clientIp}`, 18, 60_000);
  if (!ipShort.allowed) {
    res.setHeader('Retry-After', String(ipShort.retryAfterSec));
    return res.status(429).json({ error: 'Too many token requests. Please wait a moment and retry.' });
  }
  const ipLong = checkSlidingRateLimit(`token_ip_10m:${clientIp}`, 60, 600_000);
  if (!ipLong.allowed) {
    res.setHeader('Retry-After', String(ipLong.retryAfterSec));
    return res.status(429).json({ error: 'Rate limit exceeded for token requests.' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const room = String(body.room || '').trim();
  const rawUsername = String(body.username || '').trim();
  const rawMetadata = body.metadata ?? '';
  const subscriberOnly = body.subscriberOnly === true;
  const creatorToken = String(body.creatorToken || '').trim().slice(0, 160);
  const feedToken = String(body.feedToken || '').trim().slice(0, 256);

  if (!room || !SAFE_ROOM_ID_REGEX.test(room)) {
    return res.status(400).json({ error: 'Valid room identifier is required.' });
  }
  if (!rawUsername || rawUsername.length > 128) {
    return res.status(400).json({ error: 'Valid participant username is required.' });
  }

  const roomRate = checkSlidingRateLimit(`token_room_1m:${room}`, 30, 60_000);
  if (!roomRate.allowed) {
    res.setHeader('Retry-After', String(roomRate.retryAfterSec));
    return res.status(429).json({ error: 'This room is receiving too many join requests.' });
  }

  const [authResult, roomAuth] = await Promise.all([
    verifyFirebaseBearer(req),
    inspectRoomAuthorization(room),
  ]);
  if (authResult.status === 'invalid') {
    return res.status(401).json({ error: authResult.error });
  }
  const verifiedUser = authResult.status === 'valid' ? authResult.user : null;

  const { apiKey, apiSecret, wsUrl, httpHost } = resolveLiveKitCredentials();
  if (!apiKey || !apiSecret) {
    return res.status(500).json({ error: 'LiveKit server configuration is missing.' });
  }

  const isHost = isCallerRoomHost(roomAuth, verifiedUser, creatorToken);

  if (subscriberOnly) {
    if (!roomAuth.exists || roomAuth.ended) {
      return res.status(403).json({ error: 'Isolated feed is unavailable because this meeting is not active.' });
    }
    const feedAuthorized = feedToken
      ? await verifyFeedExportToken(room, feedToken)
      : isHost;
    if (!feedAuthorized) {
      return res.status(403).json({ error: 'Valid feed export authorization is required.' });
    }
  } else if (!roomAuth.exists) {
    // Only authenticated users may spin up a room that has not yet been written to Firestore
    if (!verifiedUser) {
      return res.status(403).json({ error: 'Meeting room not found or host has not started it yet.' });
    }
    const createRate = checkSlidingRateLimit(`create_room_uid:${verifiedUser.uid}`, 8, 600_000);
    if (!createRate.allowed) {
      res.setHeader('Retry-After', String(createRate.retryAfterSec));
      return res.status(429).json({ error: 'Room creation limit reached. Please wait a few minutes.' });
    }
  } else {
    if (roomAuth.ended && !isHost) {
      return res.status(403).json({ error: 'This meeting has ended. Ask the host to reopen or start a new session.' });
    }
    if (roomAuth.locked && !isCallerAdmittedToLockedRoom(roomAuth, verifiedUser, creatorToken)) {
      return res.status(403).json({ error: 'This meeting is locked by the host.' });
    }
  }

  try {
    let isRoomStarting = false;
    let existingCount = 0;

    if (httpHost) {
      const roomService = new RoomServiceClient(httpHost, apiKey, apiSecret);
      let listAuthRejected = false;
      try {
        const existingParticipants = await withTimeout(
          roomService.listParticipants(room),
          1100,
          'LIST_PARTICIPANTS'
        );
        existingCount = Array.isArray(existingParticipants) ? existingParticipants.length : 0;
        if (existingCount === 0) {
          isRoomStarting = true;
        }
        if (Array.isArray(existingParticipants) && existingParticipants.length >= roomAuth.maxParticipants) {
          return res.status(429).json({
            error: `Meeting room has reached the ${roomAuth.maxParticipants}-participant limit.`,
          });
        }
      } catch (listErr: any) {
        const listMsg = String(listErr?.message || listErr || '').toLowerCase();
        if (listMsg.includes('invalid token') || listMsg.includes('unauthorized') || listErr?.status === 401) {
          listAuthRejected = true;
        }
        // Room may not exist yet on LiveKit edge; treat as freshly starting and proceed to createRoom
        isRoomStarting = true;
      }

      if (existingCount === 0 || listAuthRejected) {
        try {
          await withTimeout(
            roomService.createRoom({
              name: room,
              emptyTimeout: 45,
              departureTimeout: 15,
              maxParticipants: roomAuth.maxParticipants,
            }),
            1300,
            'CREATE_ROOM'
          );
        } catch (roomErr: any) {
          const msg = String(roomErr?.message || roomErr || '');
          const lower = msg.toLowerCase();
          const isAuthMismatch =
            listAuthRejected ||
            lower.includes('invalid token') ||
            lower.includes('unauthorized') ||
            lower.includes('notallowed') ||
            roomErr?.status === 401;
          console.warn('[Token API] createRoom notice:', msg);
          if (isAuthMismatch) {
            return res.status(503).json({
              error:
                'Conference server rejected the API credentials (invalid token). Check LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET.',
            });
          }
        }
      }
    }

    const safeMetadata = sanitizeParticipantMetadata(
      rawMetadata,
      isHost,
      verifiedUser?.uid || ''
    );

    const at = new AccessToken(apiKey, apiSecret, {
      identity: rawUsername,
      metadata: safeMetadata,
      ttl: '45m',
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

    if (!subscriberOnly && isRoomStarting) {
      let starterName = verifiedUser?.name || rawUsername.replace(/#\d{4}$/, '');
      try {
        const parsedMeta = typeof rawMetadata === 'string' ? JSON.parse(rawMetadata) : rawMetadata;
        if (typeof parsedMeta?.displayName === 'string' && parsedMeta.displayName.trim()) {
          starterName = parsedMeta.displayName.trim();
        }
      } catch {}
      await Promise.race([
        notifyAdminMeetingStarted({
          room,
          starterName,
          title: roomAuth.title,
          participantCount: existingCount + 1,
        }).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]);
    }

    return res.status(200).json({
      token,
      room,
      username: rawUsername,
      serverUrl: wsUrl,
    });
  } catch (err: any) {
    console.error('[Token API] Error generating token:', err);
    return res.status(500).json({ error: 'Failed to generate access token.' });
  }
}

async function authorizeRoomHostAction(
  req: any,
  res: any,
  room: string,
  options?: { allowSoloIdentity?: string }
): Promise<{ ok: true; roomService: RoomServiceClient; egressClient: EgressClient } | { ok: false }> {
  if (!applyProtectedCors(req, res, 'POST, OPTIONS')) {
    return { ok: false };
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return { ok: false };
  }

  const clientIp = getClientIp(req);
  const rate = checkSlidingRateLimit(`admin_ip_1m:${clientIp}`, 25, 60_000);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({ error: 'Too many requests.' });
    return { ok: false };
  }

  if (!room || !SAFE_ROOM_ID_REGEX.test(room)) {
    res.status(400).json({ error: 'Valid room identifier is required.' });
    return { ok: false };
  }

  const authResult = await verifyFirebaseBearer(req);
  if (authResult.status === 'invalid') {
    res.status(401).json({ error: authResult.error });
    return { ok: false };
  }
  const verifiedUser = authResult.status === 'valid' ? authResult.user : null;
  const creatorToken = String(req?.body?.creatorToken || '').trim().slice(0, 160);

  const { apiKey, apiSecret, httpHost } = resolveLiveKitCredentials();
  if (!apiKey || !apiSecret || !httpHost) {
    res.status(500).json({ error: 'LiveKit server configuration is missing.' });
    return { ok: false };
  }

  const roomService = new RoomServiceClient(httpHost, apiKey, apiSecret);
  const egressClient = new EgressClient(httpHost, apiKey, apiSecret);

  const roomAuth = await inspectRoomAuthorization(room);
  const isHost = isCallerRoomHost(roomAuth, verifiedUser, creatorToken);

  if (!isHost) {
    // Allow a solo remaining participant cleaning up an idle room ONLY if LiveKit confirms they are the sole member
    if (options?.allowSoloIdentity) {
      try {
        const parts = await withTimeout(roomService.listParticipants(room), 1600, 'LIST_SOLO');
        const isSoleActive =
          Array.isArray(parts) &&
          parts.length <= 1 &&
          (parts.length === 0 || parts[0]?.identity === options.allowSoloIdentity);
        if (isSoleActive) {
          return { ok: true, roomService, egressClient };
        }
      } catch {}
    }
    res.status(403).json({ error: 'Host authorization is required for this action.' });
    return { ok: false };
  }

  return { ok: true, roomService, egressClient };
}

export async function handleProtectedEndRoom(req: any, res: any) {
  const room = String(req?.body?.room || '').trim();
  const participantIdentity = String(req?.body?.participantIdentity || '').trim().slice(0, 128);

  const auth = await authorizeRoomHostAction(req, res, room, {
    allowSoloIdentity: participantIdentity || undefined,
  });
  if (!auth.ok) return;

  try {
    await auth.roomService.deleteRoom(room);
    return res.status(200).json({ status: 'ended', room });
  } catch (err: any) {
    const msg = String(err?.message || err || '');
    if (/not found|404|does not exist/i.test(msg)) {
      return res.status(200).json({ status: 'already-ended', room });
    }
    console.warn('[api/livekit/end-room] Notice:', msg);
    return res.status(200).json({ status: 'fallback-disconnect', notice: msg });
  }
}

export async function handleProtectedRemoveParticipant(req: any, res: any) {
  const room = String(req?.body?.room || '').trim();
  const identity = String(req?.body?.identity || '').trim();

  const auth = await authorizeRoomHostAction(req, res, room);
  if (!auth.ok) return;

  if (!identity || identity.length > 128) {
    return res.status(400).json({ error: 'Valid participant identity is required.' });
  }

  try {
    await auth.roomService.removeParticipant(room, identity);
    return res.status(200).json({ status: 'removed', room, identity });
  } catch (err: any) {
    console.warn('[api/livekit/remove-participant] Notice:', err?.message || err);
    return res.status(200).json({ status: 'fallback-data-channel', notice: err?.message });
  }
}

export async function handleProtectedMuteTrack(req: any, res: any) {
  const room = String(req?.body?.room || '').trim();
  const identity = String(req?.body?.identity || '').trim();
  const trackSid = String(req?.body?.trackSid || '').trim();
  const muted = req?.body?.muted !== false;

  const auth = await authorizeRoomHostAction(req, res, room);
  if (!auth.ok) return;

  if (!identity || !trackSid || identity.length > 128 || trackSid.length > 128) {
    return res.status(400).json({ error: 'room, identity, and trackSid are required.' });
  }

  try {
    await auth.roomService.mutePublishedTrack(room, identity, trackSid, muted);
    return res.status(200).json({ status: 'ok', room, identity, trackSid, muted });
  } catch (err: any) {
    console.warn('[api/livekit/mute-track] Notice:', err?.message || err);
    return res.status(200).json({ status: 'fallback-data-channel', notice: err?.message });
  }
}

export async function handleProtectedEgressStart(req: any, res: any) {
  const room = String(req?.body?.room || '').trim();
  const rtmpUrl = String(req?.body?.rtmpUrl || '').trim();
  const streamKey = String(req?.body?.streamKey || '').trim().slice(0, 256);
  const rawLayout = String(req?.body?.layout || 'grid').trim().toLowerCase();
  const layout = ALLOWED_EGRESS_LAYOUTS.has(rawLayout) ? rawLayout : 'grid';

  const auth = await authorizeRoomHostAction(req, res, room);
  if (!auth.ok) return;

  const urlCheck = validatePublicRtmpUrl(rtmpUrl);
  if (!urlCheck.valid || !urlCheck.normalizedUrl) {
    return res.status(400).json({ error: urlCheck.error || 'Invalid RTMP URL.' });
  }

  try {
    const cleanKey = streamKey.replace(/^\/+/, '').replace(/[\r\n]/g, '');
    const fullUrl = cleanKey ? `${urlCheck.normalizedUrl}/${cleanKey}` : urlCheck.normalizedUrl;
    const streamOutput = new StreamOutput({
      protocol: StreamProtocol.RTMP,
      urls: [fullUrl],
    });
    const info = await auth.egressClient.startRoomCompositeEgress(
      room,
      { stream: streamOutput },
      {
        layout,
        encodingOptions: EncodingOptionsPreset.H264_1080P_30,
      }
    );
    return res.status(200).json({ status: 'started', egressId: info.egressId, info });
  } catch (err: any) {
    console.error('[api/livekit/egress-start] Error:', err?.message || err);
    return res.status(502).json({
      error: err?.message || 'Failed to start LiveKit RTMP Egress stream.',
    });
  }
}

export async function handleProtectedEgressStop(req: any, res: any) {
  const room = String(req?.body?.room || '').trim();
  const egressId = String(req?.body?.egressId || '').trim().slice(0, 128);

  const auth = await authorizeRoomHostAction(req, res, room);
  if (!auth.ok) return;

  try {
    const active = await auth.egressClient.listEgress({ roomName: room, active: true });
    if (egressId) {
      const ownsEgress = active.some((e) => e.egressId === egressId);
      if (!ownsEgress) {
        return res.status(403).json({ error: 'Egress stream does not belong to this room.' });
      }
      const info = await auth.egressClient.stopEgress(egressId);
      return res.status(200).json({ status: 'stopped', egressId: info.egressId });
    }
    await Promise.all(active.map((e) => auth.egressClient.stopEgress(e.egressId)));
    return res.status(200).json({ status: 'stopped', stoppedCount: active.length });
  } catch (err: any) {
    console.error('[api/livekit/egress-stop] Error:', err?.message || err);
    return res.status(502).json({ error: err?.message || 'Failed to stop Egress stream.' });
  }
}
