import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { transcribeVideo } from './video-analysis.js';
import { prepareInstagramVideo } from './instagram-video.js';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { decryptJson, encryptJson, signState, verifyState } from './crypto.js';
import { businessProfileAuthorizationUrl, businessProfileErrorMessage, businessReviewRating, DEFAULT_REVIEW_REPLIES, driveIntakeAuthorizationUrl, exchangeBusinessProfileCode, exchangeGoogleCode, getGoogleIdentity, getYouTubeChannel, HAIR_MATCH_SALON_REPLY, listBusinessProfileLocations, listBusinessReviews, refreshBusinessProfileToken, replyBusinessReview, reviewAutoReplyAction, sanitizeStarReplies, youtubeAuthorizationUrl } from './google.js';
import { learnedVoice, markLatestUsed, markUsed, recordGeneration } from './captionMemory.js';
import { consentState, forgetUser, hasPersonalisationConsent, recordConsent, POLICY_VERSION, PURPOSES } from './consent.js';
import { setVideoThumbnail, uploadVideoResumable, validAccessToken } from './youtube-upload.js';
import { deleteFacebookPost, discoverInstagramAccount, exchangeMetaCode, facebookAuthorizationUrl, getMetaPages, longLivedToken, metaAuthorizationUrl, metaBusinessLoginUrl, metaConnectionErrorMessage, publishFacebook, publishInstagram, subscribeInstagramWebhooks, sendInstagramPrivateReply, subscribeFacebookWebhooks } from './meta.js';
import { ALLOWED_OBJECTIVES, analyzeAdMedia, analyzeExistingMetaPost, CONVERSATION_PLATFORMS, DEFAULT_PLACEMENTS, extractVideoThumbnailBuffer, fetchMetaAdAssets, fetchMetaAdsets, fetchMetaCampaigns, fetchMetaMe, fromMinorBudget, generateEngagementAdCopy, listPageRecentMedia, metaAdsAuthorizationUrl, pauseMetaAdCampaign, publishWithFundingCascade, partnershipAdPermissionStatus, resolveExistingMetaVideoLink, resolveMetaGeoLocation, resolveMetaInterests, searchMetaAdLibrary, updatePublishedMetaAd } from './meta-ads.js';
import { retryIntakeJob } from './intake-retry.js';
import { assertMetaAdDraftVersion, buildMetaAdDraftUpdate, normalizeMetaAdDraftChanges, normalizeMetaAdReviewChanges, safeMetaAdDetail, validateExistingMetaMediaUrl } from './meta-ads-agent-validation.js';
import { normalizeMetaAdLocations, toMetaCustomGeoLocations } from './meta-ad-locations.js';
import { requireSelectedMetaAdAccount, requireSelectedMetaAdset, validateMetaAdBudget } from './meta-ad-account-selection.js';
import { createPkcePair, exchangeXCode, getXUser, xAuthorizationUrl } from './x.js';
import { createXPost, deleteXPost, uploadXMedia, validXAccessToken } from './x-publish.js';
import { assessVideoBrandMatch, chooseVideoCoverFrame, generateCaptions, inferLikelyVideoBrands } from './ai.js';
import { resolveProvider } from './ai-provider.js';
import { uploadMediaFile, downloadMediaFile } from './media-io.js';
import { scheduleIdentity } from './schedule-fields.js';
import { deleteResultsStatus } from './delete-results.js';
import { runAutomationAction } from './automation-events.js';
import { automationComment, automationWebhookSubscriptions, commentAutomationDecision, commentReplyEdge, commentReplyModes, incomingMessageReply, incomingMessageReplyText, matchesAutomationKeyword, validateAutomationRules } from './meta-automation-payloads.js';
import { eraseUserAvatars, eraseUserMedia } from './storage-cleanup.js';
import { captionValidationMatch, enabledInstagramCollaborators, instagramCaptionRequiredError, nonEmptyCaption } from './caption-guards.js';
import { createTemporaryMediaUrl, isOwnedMediaPath, isValidPreuploadedMedia } from './media-links.js';
import { canUsePrivateBrandData } from './brand-access.js';
import { resolveCaptionBrandContext } from './caption-brand-context.js';
import { isAllowedOrigin, normalizeHttpOrigin } from './cors-policy.js';
import { enqueueDirectUpload, getDriveReviewFile, getDriveScanError, resolveIntakePreviewTarget, startGoogleDriveIntake, streamDriveReviewFile, triggerDriveScan } from './google-drive-intake.js';
import { authorizeMcpDevice, createMcpDeviceAuthorization, findMcpAccessToken, pollMcpDeviceAuthorization } from './mcp-auth.js';
import { registerMcpRoutes } from './mcp-server.js';
import { cancelAssistantAction, confirmAssistantAction, runAssistantTurn } from './assistant-agent.js';

const required = ['FRONTEND_URL', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'TOKEN_ENCRYPTION_KEY', 'STATE_SIGNING_SECRET'];
const missing = required.filter((n) => !process.env[n]);
if (missing.length) throw new Error(`Missing env: ${missing.join(', ')}`);

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});
const port = Number(process.env.PORT || 10000);
const BUCKET = process.env.MEDIA_BUCKET || 'driftpost-media';
const MAX_UPLOAD_BYTES = 400 * 1024 * 1024;
const MAX_UPLOAD_BATCH_BYTES = 2 * 1024 * 1024 * 1024;
const ACCEPTED_MEDIA_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif', 'image/bmp',
  'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v', 'video/mpeg', 'video/3gpp',
  'video/3gpp2', 'video/x-msvideo', 'video/ogg', 'video/x-matroska',
]);
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const jobs = new Map();
const publishIdempotencyMap = new Map();
const publishFingerprintMap = new Map();
const PUBLISH_DEDUPE_TTL_MS = 2 * 60 * 60 * 1000;
const PUBLISH_FINGERPRINT_WINDOW_MS = 10 * 60 * 1000;

function prunePublishDedupeMaps(now = Date.now()) {
  for (const [k, entry] of publishIdempotencyMap) {
    if (!entry || now - entry.createdAt > PUBLISH_DEDUPE_TTL_MS) publishIdempotencyMap.delete(k);
  }
  for (const [k, entry] of publishFingerprintMap) {
    if (!entry || now - entry.createdAt > PUBLISH_DEDUPE_TTL_MS) publishFingerprintMap.delete(k);
  }
}

function buildPublishFingerprint(userId, platform, connectionId, body = {}, files = []) {
  const caption = [
    body.yt_title || body.title || '',
    body.yt_description || '',
    body.ig_caption || '',
    body.fb_message || '',
    body.x_text || '',
    body.text || '',
  ].map((s) => String(s).trim()).join('|');
  const mediaParts = [];
  if (body.hasPreuploadedMedia === '1') {
    for (let i = 0; i < 20; i++) {
      const p = String(body[`mediaPath${i}`] || '');
      if (!p) break;
      mediaParts.push(`${p}:${body[`mediaSize${i}`] || ''}:${body[`mediaType${i}`] || ''}`);
    }
  } else {
    for (const f of files) {
      mediaParts.push(`${f.originalname || ''}:${f.size || 0}:${f.mimetype || ''}`);
    }
  }
  return crypto
    .createHash('sha256')
    .update(`${userId}\n${platform}\n${connectionId}\n${mediaParts.join(',')}\n${caption}`)
    .digest('hex');
}

function findDuplicatePublishJob(userId, idempotencyKey, fingerprint) {
  const now = Date.now();
  prunePublishDedupeMaps(now);
  if (idempotencyKey) {
    const entry = publishIdempotencyMap.get(`${userId}:${idempotencyKey}`);
    if (entry) {
      const existing = jobs.get(entry.jobId);
      if (existing && existing.state !== 'failed') return existing;
    }
  }
  if (fingerprint) {
    const entry = publishFingerprintMap.get(`${userId}:${fingerprint}`);
    if (entry) {
      const existing = jobs.get(entry.jobId);
      if (existing && existing.state !== 'failed') {
        const isActive = existing.state === 'queued' || existing.state === 'uploading' || existing.state === 'publishing';
        const isRecentCompleted = existing.state === 'completed' && (now - (existing.completedAt || existing.createdAt || now) < PUBLISH_FINGERPRINT_WINDOW_MS);
        if (isActive || isRecentCompleted) return existing;
      }
    }
  }
  return null;
}

function recordPublishDedupe(userId, idempotencyKey, fingerprint, jobId) {
  const now = Date.now();
  if (idempotencyKey) publishIdempotencyMap.set(`${userId}:${idempotencyKey}`, { jobId, createdAt: now });
  if (fingerprint) publishFingerprintMap.set(`${userId}:${fingerprint}`, { jobId, createdAt: now });
}
const scheduleWorkerHealth = {
  running: false,
  lastTickAt: null,
  lastSuccessAt: null,
  lastError: null,
  lastClaimedCount: 0,
};
const allowedOrigins = (process.env.FRONTEND_URL || '').split(',').map(normalizeHttpOrigin).filter(Boolean);
// Hardcoded fallback so the API stays reachable from the deployed frontend
// even if FRONTEND_URL is missing on the server env.
const KNOWN_ORIGINS = [
  'https://driftpostpage.vercel.app',
  'https://driftpost.vercel.app',
  'https://chatgpt.com',
  'https://chat.openai.com',
  'https://claude.ai',
];
const corsOptions = {
  origin: (origin, callback) => {
    // Allow server-to-server / curl / mobile apps with no Origin header,
    // plus any explicitly configured frontend URL and the known deployed
    // frontend origin (handles the case where FRONTEND_URL env var is
    // empty on the server, which silently breaks all CORS).
    if (isAllowedOrigin(origin, allowedOrigins, KNOWN_ORIGINS)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Driftpost-AI-Grant', 'X-Driftpost-Team-Video', 'Mcp-Session-Id'],
};

function parseInstagramCollaborators(raw) {
  const entries = String(raw || '').split(/[\s,;]+/).map((name) => name.trim().replace(/^@+/, '')).filter(Boolean);
  const seen = new Set();
  const usernames = [];
  for (const name of entries) {
    if (!/^[A-Za-z0-9._]{1,30}$/.test(name) || name.startsWith('.') || name.endsWith('.') || name.includes('..')) {
      return { usernames: [], error: `â€œ${name}â€ is not a valid Instagram username. Use letters, numbers, periods or underscores.` };
    }
    const normalized = name.toLowerCase();
    if (!seen.has(normalized)) { seen.add(normalized); usernames.push(name); }
  }
  if (usernames.length > 3) return { usernames: [], error: 'Instagram allows up to 3 collaborators.' };
  return { usernames, error: '' };
}

function instagramCollaboratorError(platform, body = {}) {
  const targetsInstagram = platform === 'instagram'
    || (platform === 'facebook' && String(body.fb_synd_ig || '') === '1');
  return targetsInstagram ? enabledInstagramCollaborators(body, parseInstagramCollaborators).error : '';
}

const upload = multer({
  dest: path.join(os.tmpdir(), 'driftpost-uploads'),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 60, fields: 60, fieldSize: 200 * 1024, fieldNameSize: 100 },
  fileFilter: (_req, file, cb) => {
    const mt = file.mimetype || '';
    if (mt.startsWith('image/') || mt.startsWith('video/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image and video files are accepted'));
    }
  },
});

app.set('trust proxy', 1);
app.use(helmet({
  crossOriginResourcePolicy: false,
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'none'"],
    },
  },
  frameguard: { action: 'deny' },
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
}));
app.use(cors(corsOptions));

// Global abuse guard (generous: normal use never hits it).
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  skip: (req) => req.path === '/health',
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
});
app.use(globalLimiter);

// Accept multipart files without base64 expansion. Keep the legacy JSON path
// briefly compatible with already-open frontend tabs during deployments.
function parseStorageUpload(req, res, next) {
  if (req.is('application/json')) {
    return express.json({ limit: '50mb' })(req, res, next);
  }
  return upload.single('file')(req, res, next);
}

app.post('/api/storage/upload', requireUser, parseStorageUpload, async (req, res) => {
  let tempPath = null;
  try {
    let files;
    if (req.file) {
      tempPath = req.file.path;
      files = [{
        name: req.file.originalname,
        mimetype: req.file.mimetype,
        path: req.file.path,
      }];
    } else {
      const raw = req.body?.files;
      if (!Array.isArray(raw) || !raw.length || raw.length > 20) {
        return res.status(400).json({ error: 'No files to upload' });
      }
      files = raw.map((item) => {
        const { name, mimetype, base64 } = item && typeof item === 'object' ? item : {};
        const encoded = typeof base64 === 'string' ? base64 : '';
        return { name, mimetype, bytes: encoded ? Buffer.from(encoded, 'base64') : null };
      });
    }
    if (!files.length) {
      return res.status(400).json({ error: 'No files to upload' });
    }
    const requestedBytes = files.reduce((total, item) => total + Number(item.bytes?.length || 0), Number(req.file?.size || 0));
    if (requestedBytes > MAX_UPLOAD_BATCH_BYTES) return res.status(413).json({ error: 'A single upload batch cannot exceed 2 GB.' });
    const results = [];
    for (const { name, mimetype, bytes, path: filePath } of files) {
      const normalizedType = String(mimetype || '').toLowerCase();
      if (!name || (!bytes && !filePath) || !ACCEPTED_MEDIA_TYPES.has(normalizedType)) {
        return res.status(400).json({ error: 'Only supported image and video files can be uploaded.' });
      }
      const byteLength = bytes?.length || (filePath ? Number(req.file?.size || 0) : 0);
      if (!byteLength || byteLength > MAX_UPLOAD_BYTES) return res.status(413).json({ error: 'Each media file must be 400 MB or smaller.' });
      const verified = bytes
        ? normalizedType.startsWith('image/') ? imageBufferMatches(bytes) : videoBufferMatches(bytes, normalizedType)
        : normalizedType.startsWith('image/') ? await magicIsImage(filePath) : await magicIsVideo(filePath, normalizedType);
      if (!verified) return res.status(400).json({ error: 'The file content does not match its media type.' });
      const ext = ({
        'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif',
        'image/heic': 'heic', 'image/heif': 'heif', 'image/bmp': 'bmp', 'video/mp4': 'mp4',
        'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v', 'video/mpeg': 'mpeg',
        'video/3gpp': '3gp', 'video/3gpp2': '3g2', 'video/x-msvideo': 'avi', 'video/ogg': 'ogv', 'video/x-matroska': 'mkv',
      })[normalizedType];
      const key = `${req.user.id}/${crypto.randomUUID()}.${ext}`;
      const storage = supabase.storage.from(BUCKET);
      const { error: upErr } = filePath
        ? await uploadMediaFile(storage, key, { path: filePath, mimetype: normalizedType }, { upsert: false })
        : await storage.upload(key, bytes, { contentType: normalizedType, upsert: false });
      if (upErr) { results.push({ name, error: 'Media storage upload failed.' }); continue; }
      const temporaryUrl = await createTemporaryMediaUrl(supabase.storage.from(BUCKET), key);
      results.push({ name, publicUrl: temporaryUrl });
    }
    res.json({ results });
  } catch (e) {
    console.error('[media-upload] failed:', String(e?.message || e).slice(0, 300));
    res.status(500).json({ error: 'Media upload failed. Please try again.' });
  } finally {
    if (tempPath) await fs.unlink(tempPath).catch(() => {});
  }
});
// Verified Meta webhook for Instagram and Facebook Page comment/message events.
app.get('/api/meta/webhook', (req, res) => {
  if (process.env.META_WEBHOOK_VERIFY_TOKEN && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === process.env.META_WEBHOOK_VERIFY_TOKEN) return res.status(200).type('text/plain').send(req.query['hub.challenge'] || '');
  res.sendStatus(403);
});
app.post('/api/meta/webhook', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
  const secret = process.env.META_APP_SECRET;
  const signature = String(req.get('x-hub-signature-256') || '');
  if (!secret || !Buffer.isBuffer(req.body) || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return res.sendStatus(401);
  const expected = Buffer.from(`sha256=${crypto.createHmac('sha256', secret).update(req.body).digest('hex')}`);
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) return res.sendStatus(401);
  let payload;
  try { payload = JSON.parse(req.body.toString('utf8')); } catch { return res.sendStatus(400); }
  try {
    for (const entry of payload.entry || []) {
      if (!['instagram', 'page'].includes(payload.object)) continue;
      const platform = payload.object === 'page' ? 'facebook' : 'instagram';
      const igId = String(entry.id || '');
      console.info('[meta automation] webhook entry received', {
        platform,
        accountSuffix: igId.slice(-4),
        changes: entry.changes?.length || 0,
        messages: entry.messaging?.length || 0,
      });
      const { data: connections, error: connectionsError } = await supabase.from('platform_connections')
        .select('*').eq('platform', platform).eq('platform_account_id', igId);
      if (connectionsError) throw connectionsError;
      if (!connections?.length) console.info('[meta automation] webhook account is not connected', { platform, accountSuffix: igId.slice(-4) });
      for (const connection of connections || []) {
        const { data: automation, error: automationError } = await supabase.from('instagram_automations')
          .select('rules, enabled').eq('connection_id', connection.id).eq('user_id', connection.user_id).maybeSingle();
        if (automationError) throw automationError;
        if (!automation?.enabled) {
          console.info('[meta automation] account automation is paused', { platform, accountSuffix: igId.slice(-4), connection: connection.id.slice(0, 8) });
          continue;
        }
        console.info('[meta automation] active account matched webhook', { platform, accountSuffix: igId.slice(-4), connection: connection.id.slice(0, 8) });
        const tokens = decryptJson(connection.encrypted_tokens);
        const token = tokens?.access_token;
        if (!token) {
          console.info('[meta automation] active connection has no access token', { platform, accountSuffix: igId.slice(-4), connection: connection.id.slice(0, 8) });
          continue;
        }
        const rules = automation.rules || {};
        const { privateReplyEnabled, publicReplyEnabled } = commentReplyModes(rules);
        for (const change of entry.changes || []) {
          const comment = automationComment(platform, change, igId);
          if (!comment) {
            console.info('[meta automation] comment event ignored', {
              platform,
              connection: connection.id.slice(0, 8),
              field: String(change.field || ''),
              hasCommentId: !!(change.value?.id || change.value?.comment_id),
            });
            continue;
          }
          const commentId = comment.id;
          const commentText = comment.text;
          if (!privateReplyEnabled && !publicReplyEnabled) continue;
          const keyword = String(rules.comment_keyword || '').trim();
          const decision = commentAutomationDecision(rules, commentText);
          if (!decision.shouldRun) {
            console.info('[meta automation] comment did not match rule', {
              platform,
              connection: connection.id.slice(0, 8),
              privateReplyEnabled: decision.privateReplyEnabled,
              publicReplyEnabled: decision.publicReplyEnabled,
              keywordConfigured: !!keyword,
              keywordMatched: decision.keywordMatched,
            });
            continue;
          }
          console.info('[meta automation] comment matched rule', {
            platform,
            connection: connection.id.slice(0, 8),
            publicReplyEnabled: publicReplyEnabled && !!String(rules.public_reply || '').trim(),
            privateReplyEnabled: privateReplyEnabled && !!String(rules.private_reply || '').trim(),
          });
          const actionErrors = [];
          for (const [field, edge] of [['private_reply', 'messages'], ['public_reply', commentReplyEdge(platform)]]) {
            const message = String(rules[field] || '').trim();
            if (!message) continue;
            if (field === 'private_reply' && !privateReplyEnabled) continue;
            if (field === 'public_reply' && !publicReplyEnabled) continue;
            try {
              await runAutomationAction(supabase, {
                event_id: `comment:${connection.id}:${commentId}:${field}`,
                user_id: connection.user_id,
                connection_id: connection.id,
                event_type: 'comment',
              }, async () => {
                if (field === 'private_reply') {
                  // Meta's Page Send API handles comment-triggered private replies
                  // for both Instagram and Facebook. The legacy `private_replies`
                  // comment edge is rejected for current Page integrations.
                  await sendInstagramPrivateReply({
                    pageId: platform === 'instagram' ? tokens.page_id : igId,
                    commentId,
                    message,
                    accessToken: token,
                  });
                  console.info('[meta automation] private comment reply accepted', { platform, connection: connection.id.slice(0, 8) });
                  return;
                }
                const response = await fetch(`https://graph.facebook.com/v26.0/${encodeURIComponent(commentId)}/${edge}`, {
                  method: 'POST', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ message: message.slice(0, 1000), access_token: token }),
                  signal: AbortSignal.timeout(12000),
                });
                if (!response.ok) throw new Error(`${field} failed: ${(await response.json().catch(() => ({}))).error?.message || response.status}`);
                console.info('[meta automation] public comment reply accepted', { platform, connection: connection.id.slice(0, 8) });
              });
            } catch (error) {
              // A denied public reply must not prevent a comment-triggered private
              // message (or vice versa). Keep the webhook retry for failed actions.
              console.error('[meta automation] comment reply failed', {
                platform,
                connection: connection.id.slice(0, 8),
                replyType: field,
                error: String(error?.message || error).slice(0, 240),
              });
              actionErrors.push(error);
            }
          }
          if (actionErrors.length) throw actionErrors[0];
        }
        if (!entry.messaging?.length) {
          console.info('[meta automation] webhook has no inbound messages', { platform, connection: connection.id.slice(0, 8), changes: entry.changes?.length || 0 });
        }
        for (const messaging of entry.messaging || []) {
          const event = messaging.message;
          const senderId = String(messaging.sender?.id || '');
          const messageId = String(event?.mid || '');
          const message = String(event?.text || '').trim();
          if (!messageId || !senderId || !message || event?.is_echo || event?.is_deleted) {
            console.info('[meta automation] inbound message ignored', {
              platform,
              connection: connection.id.slice(0, 8),
              hasMessageId: !!messageId,
              hasSender: !!senderId,
              hasText: !!message,
              isEcho: !!event?.is_echo,
              isDeleted: !!event?.is_deleted,
            });
            continue;
          }
          const keyword = String(rules.dm_keyword || '').trim();
          const keywordMatched = !!keyword && matchesAutomationKeyword(message, keyword);
          const replyText = incomingMessageReplyText(rules, message);
          if (!replyText) {
            console.info('[meta automation] inbound message has no configured reply', {
              platform,
              connection: connection.id.slice(0, 8),
              keywordConfigured: !!keyword,
              keywordMatched,
            });
            continue;
          }
          const action = await runAutomationAction(supabase, {
            event_id: `message:${connection.id}:${messageId}`,
            user_id: connection.user_id,
            connection_id: connection.id,
            event_type: 'message',
          }, async () => {
            // Instagram Messaging is delivered through the linked Facebook Page, so
            // replies must be sent from the Page endpoint even though the webhook
            // entry identifies the Instagram professional account.
            const replyEndpointId = platform === 'instagram' ? (tokens.page_id || igId) : igId;
            const response = await fetch(`https://graph.facebook.com/v26.0/${encodeURIComponent(replyEndpointId)}/messages`, {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...incomingMessageReply(platform, senderId, replyText), access_token: token }),
              signal: AbortSignal.timeout(12000),
            });
            if (!response.ok) throw new Error(`DM reply failed: ${(await response.json().catch(() => ({}))).error?.message || response.status}`);
          });
          console.info('[meta automation] inbound DM reply accepted by Meta', {
            platform,
            connection: connection.id.slice(0, 8),
            replyRule: keywordMatched ? 'keyword' : 'default',
            duplicate: action.duplicate,
          });
        }
      }
    }
    return res.sendStatus(200);
  } catch (error) {
    console.error('[meta automation] webhook processing failed:', error?.message || error);
    // A non-2xx response asks Meta to retry. Successful individual actions
    // remain deduplicated; only the failed action's claim is released.
    return res.sendStatus(500);
  }
});

// AI vision inputs are browser-resized preview copies only; this is a small
// per-image analysis payload limit, not a posting/media-storage file limit.
const aiImageUpload = multer({
  dest: path.join(os.tmpdir(), 'driftpost-ai-images'),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 10, fields: 20, fieldSize: 16 * 1024 },
  fileFilter: (_req, file, cb) => cb(null,
    ['image/jpeg', 'image/png'].includes(file.mimetype) || /^video\//.test(file.mimetype)),
});

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
// Instagram/Facebook webhooks handle incoming DMs & comments.

async function requireUser(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Sign in required' });
  if (token.length > 4096) return res.status(401).json({ error: 'Sign in required' });
  if (token.startsWith('dpm_')) {
    try {
      const session = await findMcpAccessToken(supabase, token);
      if (!session) return res.status(401).json({ error: 'MCP authorization expired or revoked. Reconnect Driftpost from Osien Stack.' });
      const requiredScope = mcpScopeForRequest(req);
      if (!requiredScope || !session.scopes.includes(requiredScope)) {
        return res.status(403).json({ error: 'This Driftpost MCP connection is not allowed to perform that action.' });
      }
      req.user = { id: session.user_id };
      req.mcpToken = session;
      return next();
    } catch (e) {
      console.error('[mcp auth] token lookup failed:', e?.message || e);
      return res.status(503).json({ error: 'Login service unreachable â€” try again in a minute.' });
    }
  }
  try {
    let data;
    let error;
    for (let attempt = 0; attempt < 3; attempt++) {
      ({ data, error } = await supabase.auth.getUser(token));
      if (!error) break;
      const status = Number(error.status);
      const transient = status >= 500 || status === 0 || /fetch failed|network error/i.test(error.message || '');
      if (!transient || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
    const user = data?.user;
    if (error || !user) {
      // Log the REAL reason in Render logs: 'invalid token' (re-login fixes)
      // vs Auth-server outage (waiting fixes). Never sent to the client.
      console.error('[auth] getUser failed:', error?.message || 'no user', '| status:', error?.status ?? '', '| code:', error?.code ?? '');
      const status = Number(error?.status);
      if (status >= 500 || status === 0 || /fetch failed|network error/i.test(error?.message || '')) {
        return res.status(503).json({ error: 'Login service unreachable â€” try again in a minute.' });
      }
      return res.status(401).json({ error: 'Session expired' });
    }
    req.user = user;
    next();
  } catch (e) {
    console.error('[auth] getUser threw:', e?.message || e);
    return res.status(503).json({ error: 'Login service unreachable â€” try again in a minute.' });
  }
}

// MCP tokens are deliberately narrower than a normal Driftpost login. If a
// route is not listed here, the token cannot call it even though its owner can.
function mcpScopeForRequest(req) {
  const method = String(req.method || '').toUpperCase();
  const route = String(req.path || '');
  if (method === 'GET' && route === '/api/connections') return 'accounts:read';
  if (method === 'GET' && /^\/api\/automations\/(instagram|facebook|google-business)$/.test(route)) return 'accounts:read';
  if (method === 'GET' && route === '/api/analytics/accounts') return 'accounts:read';
  if (method === 'DELETE' && /^\/api\/connections\/[^/]+$/.test(route)) return 'accounts:manage';
  if (method === 'POST' && /^\/api\/oauth\/(youtube|facebook|instagram|x)\/start$/.test(route)) return 'accounts:connect';
  if (method === 'PUT' && route === '/api/mcp/media') return 'media:upload';
  if (method === 'POST' && route === '/api/publish') return 'posts:publish';
  if (method === 'GET' && /^\/api\/jobs\/[^/]+$/.test(route)) return 'posts:read';
  if (method === 'GET' && route === '/api/schedules') return 'posts:read';
  if (method === 'POST' && route === '/api/schedule') return 'posts:schedule';
  if (method === 'DELETE' && /^\/api\/schedules\/[^/]+$/.test(route)) return 'posts:schedule';
  if (method === 'DELETE' && route === '/api/mcp/token') return 'mcp:revoke';
  return null;
}

// --- Abuse guards: in-memory sliding-window limits (single instance) ---
// Cheap endpoints get a wide burst allowance; money/queue endpoints are tight.
// Each limiter owns a namespaced bucket â€” cheap-endpoint traffic can never
// trip (or dodge) an unrelated endpoint's limit.
const buckets = new Map();
function limit({ windowMs, max, key, ns }) {
  return (req, res, next) => {
    const raw = typeof key === 'function' ? key(req) : String(req.ip);
    const id = `${ns || 'd'}:${raw}`;
    const now = Date.now();
    const arr = (buckets.get(id) || []).filter((t) => now - t < windowMs);
    if (arr.length >= max) {
      const retryAfter = Math.max(1, Math.ceil((arr[0] + windowMs - now) / 1000));
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ error: 'Too many requests. Slow down and retry.' });
    }
    arr.push(now);
    buckets.set(id, arr);
    next();
  };
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) {
    const f = v.filter((t) => now - t < 3600000);
    if (!f.length) buckets.delete(k);
    else buckets.set(k, f);
  }
}, 15 * 60 * 1000).unref();
const userKey = (req) => `u:${req.user?.id || req.ip}`;
const burstLimit = limit({ windowMs: 60 * 1000, max: 180, ns: 'burst', key: (req) => `ip:${req.ip}` });
const strictBurstLimit = limit({ windowMs: 60 * 1000, max: 30, ns: 'strict', key: (req) => `ip:${req.ip}` });
const publishLimit = limit({ windowMs: 60 * 1000, max: 10, ns: 'pub', key: userKey });
// Group scheduling makes one authenticated request per account. Keep a
// dedicated bound high enough for a 20â€“25-account batch without weakening the
// immediate-publish limit.
const scheduleRequestLimit = limit({ windowMs: 60 * 1000, max: 30, ns: 'schedule', key: userKey });
// A Post All fan-out may legitimately submit dozens of independent account
// jobs in one minute. Keep a firm per-IP/user bound without treating one
// reviewed batch like an abusive request burst.
const publishRequestBurstLimit = limit({ windowMs: 60 * 1000, max: 100, ns: 'publish-burst', key: (req) => `ip:${req.ip}` });
const publishQueueLimit = limit({ windowMs: 15 * 60 * 1000, max: 100, ns: 'publish-queue', key: userKey });
const mediaSignLimit = limit({ windowMs: 15 * 60 * 1000, max: 20, ns: 'media-sign', key: userKey });
const aiLimit = limit({ windowMs: 60 * 60 * 1000, max: 30, ns: 'ai', key: userKey });
const publicCaptionLimit = limit({ windowMs: 60 * 60 * 1000, max: 10, ns: 'caption-public', key: userKey });
const oauthLimit = limit({ windowMs: 60 * 1000, max: 20, ns: 'oauth', key: userKey });
const connectionsLimit = limit({ windowMs: 60 * 1000, max: 60, ns: 'conn', key: userKey });
const musicLimit = limit({ windowMs: 60 * 1000, max: 30, ns: 'music', key: userKey });
const musicPreviewResourceLimit = limit({ windowMs: 60 * 1000, max: 1200, ns: 'music-preview', key: (req) => `ip:${req.ip}` });
// The collaborator picker asks Meta on every settled keystroke, so it needs
// more headroom than the other read endpoints â€” while still being bounded.
const igLookupLimit = limit({ windowMs: 60 * 1000, max: 120, ns: 'iglookup', key: userKey });
const jobsLimit = limit({ windowMs: 60 * 1000, max: 180, ns: 'jobs', key: userKey });
const callbackLimit = limit({ windowMs: 60 * 1000, max: 30, ns: 'cb', key: (req) => `ip:${req.ip}` });

// Device authorization keeps social provider credentials and OAuth callbacks
// on Driftpost. The MCP receives only a scoped, revocable user token after the
// user signs in here and approves the one-time code.
app.post('/api/mcp/device/start', strictBurstLimit, async (_req, res) => {
  try {
    await supabase.from('mcp_device_authorizations').delete().lt('expires_at', new Date().toISOString());
    const device = await createMcpDeviceAuthorization(supabase);
    res.set('Cache-Control', 'no-store').json(device);
  } catch (error) {
    console.error('[mcp auth] device start failed:', error?.message || error);
    res.status(503).json({ error: 'Could not start Driftpost authorization. Try again shortly.' });
  }
});
app.post('/api/mcp/device/authorize', requireUser, strictBurstLimit, async (req, res) => {
  try {
    const result = await authorizeMcpDevice(supabase, req.body?.user_code, req.user.id);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.set('Cache-Control', 'no-store').json({ authorized: true });
  } catch (error) {
    console.error('[mcp auth] device approval failed:', error?.message || error);
    res.status(503).json({ error: 'Could not approve this connection. Try again shortly.' });
  }
});
app.post('/api/mcp/device/token', strictBurstLimit, async (req, res) => {
  try {
    const result = await pollMcpDeviceAuthorization(supabase, req.body?.device_code);
    if (!result.ok) return res.status(result.status).set('Cache-Control', 'no-store').json({ error: result.error });
    res.set('Cache-Control', 'no-store').json(result);
  } catch (error) {
    console.error('[mcp auth] device token exchange failed:', error?.message || error);
    res.status(503).json({ error: 'Could not complete Driftpost authorization. Try again shortly.' });
  }
});
app.delete('/api/mcp/token', requireUser, strictBurstLimit, async (req, res) => {
  if (!req.mcpToken?.id) return res.status(400).json({ error: 'Disconnect this MCP session from Osien Stack.' });
  const { error } = await supabase.from('mcp_access_tokens').update({ revoked_at: new Date().toISOString() })
    .eq('id', req.mcpToken.id).eq('user_id', req.user.id).is('revoked_at', null);
  if (error) return res.status(500).json({ error: 'Could not revoke the Driftpost MCP session.' });
  res.json({ revoked: true });
});

// Stream a video into the user's private bucket without buffering it in either
// the MCP process or this API. Publishing and scheduling reuse the validated
// owner-scoped object path returned here.
app.put('/api/mcp/media', requireUser, strictBurstLimit, async (req, res) => {
  const size = Number(req.headers['content-length']);
  const mimetype = String(req.headers['content-type'] || '').toLowerCase();
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_UPLOAD_BYTES) {
    return res.status(size > MAX_UPLOAD_BYTES ? 413 : 400).json({ error: 'Video must be between 1 byte and 400 MB.' });
  }
  if (!mimetype.startsWith('video/') || !ACCEPTED_MEDIA_TYPES.has(mimetype)) {
    return res.status(400).json({ error: 'Choose a supported video file.' });
  }
  let originalname = String(req.headers['x-file-name'] || 'video.mp4');
  try { originalname = decodeURIComponent(originalname); } catch { return res.status(400).json({ error: 'Video filename is invalid.' }); }
  originalname = originalname.split(/[\\/]/).pop().replace(/[\r\n\0]/g, '').slice(0, 180);
  const ext = path.extname(originalname).replace(/[^a-z0-9.]/gi, '').slice(1, 8).toLowerCase()
    || ({ 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v' }[mimetype] || 'mp4');
  const tempPath = path.join(os.tmpdir(), `driftpost-mcp-${crypto.randomUUID()}.${ext}`);
  let observedSize = 0;
  let prefix = Buffer.alloc(0);
  let objectPath = null;
  const guard = new Transform({
    transform(chunk, _encoding, done) {
      observedSize += chunk.length;
      if (observedSize > size || observedSize > MAX_UPLOAD_BYTES) return done(new Error('Uploaded video exceeded its declared size.'));
      if (prefix.length < 16) prefix = Buffer.concat([prefix, chunk.subarray(0, 16 - prefix.length)]);
      done(null, chunk);
    },
  });
  try {
    await pipeline(req, guard, createWriteStream(tempPath, { flags: 'wx' }));
    if (observedSize !== size || !videoBufferMatches(prefix, mimetype)) {
      return res.status(400).json({ error: 'The uploaded file does not match its declared video type.' });
    }
    objectPath = `${req.user.id}/${crypto.randomUUID()}.${ext}`;
    const { error } = await uploadMediaFile(supabase.storage.from(BUCKET), objectPath, {
      path: tempPath, size, mimetype, originalname,
    }, { upsert: false });
    if (error) throw error;
    res.status(201).json({ path: objectPath, name: originalname, mimetype, size });
  } catch (error) {
    if (objectPath) await supabase.storage.from(BUCKET).remove([objectPath]).catch(() => {});
    console.error('[mcp media] upload failed:', error?.message || error);
    if (!res.headersSent) res.status(502).json({ error: 'Driftpost could not store the video. Retry the upload.' });
  } finally {
    await fs.unlink(tempPath).catch(() => {});
  }
});
const aiUnlockLimit = limit({ windowMs: 15 * 60 * 1000, max: 5, ns: 'ai-unlock', key: userKey });

function isAiAllowedUser(user) {
  return canUsePrivateBrandData(user);
}

function aiGrantKey() {
  const passphrase = process.env.AI_UNLOCK_PASSPHRASE;
  if (!passphrase) return null;
  return crypto.createHmac('sha256', process.env.STATE_SIGNING_SECRET)
    .update('driftpost:ai-device-grant:v1\0')
    .update(passphrase)
    .digest();
}

function issueAiDeviceGrant(user) {
  const key = aiGrantKey();
  if (!key) return null;
  const payload = Buffer.from(JSON.stringify({
    v: 1,
    sub: user.id,
    exp: Date.now() + 10 * 365 * 24 * 60 * 60 * 1000,
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function hasValidAiDeviceGrant(req) {
  const key = aiGrantKey();
  const grant = String(req.get('X-Driftpost-AI-Grant') || '');
  if (!key || !grant || grant.length > 2048) return false;
  try {
    const [payload, signature, extra] = grant.split('.');
    if (!payload || !signature || extra) return false;
    const expected = crypto.createHmac('sha256', key).update(payload).digest();
    const received = Buffer.from(signature, 'base64url');
    if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return false;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return claims.v === 1 && claims.sub === req.user?.id && Number(claims.exp) > Date.now();
  } catch {
    return false;
  }
}

function requireAiAccess(req, res, next) {
  if (!isAiAllowedUser(req.user)) return res.status(403).json({ error: 'AI access is unavailable for this account.' });
  if (!hasValidAiDeviceGrant(req)) return res.status(403).json({ error: 'AI access must be unlocked on this browser.' });
  next();
}

function requireAiTeamVideoAccess(req, res, next) {
  if (req.get('X-Driftpost-Team-Video') === '1') {
    if (!isAiAllowedUser(req.user)) return res.status(403).json({ error: 'Team video is unavailable for this account.' });
    return next();
  }
  return requireAiAccess(req, res, next);
}

function requireCaptionAiAccess(req, res, next) {
  // The private automation bypass is limited to the approved team accounts.
  if (req.get('X-Driftpost-Team-Video') === '1') {
    if (!isAiAllowedUser(req.user)) return res.status(403).json({ error: 'Team video is unavailable for this account.' });
    return aiLimit(req, res, next);
  }
  // Team users retain their existing device-unlock flow. Other signed-in
  // users receive generic captioning only, with a lower per-user quota.
  if (isAiAllowedUser(req.user)) {
    if (!hasValidAiDeviceGrant(req)) return res.status(403).json({ error: 'AI access must be unlocked on this browser.' });
    return aiLimit(req, res, next);
  }
  return publicCaptionLimit(req, res, next);
}

function activeJobCount(userId) {
  let n = 0;
  for (const j of jobs.values()) {
    if (j.userId === userId && !['completed', 'failed'].includes(j.state)) n++;
  }
  return n;
}

// Bound simultaneous platform work across the whole Render instance. The
// accepted jobs stay pollable in `queued` state while their disk-backed media
// waits, avoiding both per-click serialization and an unbounded RAM spike.
const MAX_ACTIVE_PUBLISHES = 3;
const MAX_PENDING_PUBLISHES = 100;
const MAX_USER_PENDING_PUBLISHES = 50;
let activePublishes = 0;
const publishQueue = [];
function pumpPublishQueue() {
  while (activePublishes < MAX_ACTIVE_PUBLISHES && publishQueue.length) {
    const task = publishQueue.shift();
    activePublishes++;
    if (task.job) {
      task.job.startedAt = Date.now();
      task.job.message = 'Publishingâ€¦';
    }
    Promise.resolve().then(task.run).then(task.resolve, task.reject).finally(() => {
      activePublishes--;
      pumpPublishQueue();
    });
  }
}
function queuePublish(run, job = null) {
  return new Promise((resolve, reject) => {
    publishQueue.push({ run, resolve, reject, job });
    pumpPublishQueue();
  });
}

// Watchdog: a provider call that never returns must not lock a queue slot
// forever. Allow long queues, but expire jobs stuck in a provider call.
setInterval(() => {
  const now = Date.now();
  for (const j of jobs.values()) {
    const queuedTooLong = j.state === 'queued' && now - (j.createdAt || now) > 4 * 60 * 60 * 1000;
    const runningTooLong = j.startedAt && !['completed', 'failed'].includes(j.state) && now - j.startedAt > 20 * 60 * 1000;
    if (queuedTooLong || runningTooLong) {
      j.state = 'failed';
      j.message = 'Publish timed out â€” check the platform, it may still have posted.';
      j.completedAt = now;
    }
  }
}, 60 * 1000).unref();

app.get('/', (_req, res) => res.json({ ok: true, service: 'driftpost-api', platforms: ['youtube', 'instagram', 'facebook', 'x'] }));
app.get('/health', (_req, res) => res.set('Cache-Control', 'no-store').json({
  ok: true,
  revision: (process.env.RAILWAY_GIT_COMMIT_SHA || process.env.RENDER_GIT_COMMIT)?.slice(0, 12) || null,
  uptimeSeconds: Math.floor(process.uptime()),
  scheduler: {
    enabled: true,
    running: scheduleWorkerHealth.running,
    intervalSeconds: 15,
    lastTickAt: scheduleWorkerHealth.lastTickAt,
    lastSuccessAt: scheduleWorkerHealth.lastSuccessAt,
    lastClaimedCount: scheduleWorkerHealth.lastClaimedCount,
    lastError: scheduleWorkerHealth.lastError,
  },
}));

// Public (unauthenticated) configuration status. Booleans only â€” never secrets.
// Lets admins/users diagnose why a platform (especially Meta) won't connect
// without exposing keys. Used by the Connect page and uptime checks.
app.get('/api/config', (_req, res) => res.set('Cache-Control', 'no-store').json({
  youtube: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REDIRECT_URI),
  meta: !!(process.env.META_APP_ID && process.env.META_APP_SECRET && process.env.META_REDIRECT_URI),
  metaWebhooks: !!(process.env.META_WEBHOOK_VERIFY_TOKEN && process.env.META_APP_SECRET),
  metaBusinessLogin: !!process.env.META_CONFIG_ID,
  x: !!(process.env.X_CLIENT_ID && process.env.X_CLIENT_SECRET && process.env.X_REDIRECT_URI),
  ai: !!resolveProvider().hasKey,
  aiProvider: resolveProvider().id,
  supabase: !!(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY),
  drive: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
}));

// Epidemic Sound catalog access stays on the server so the provider key is
// never sent to the browser. Configure EPIDEMIC_SOUND_API_KEY in the API host.
const musicPreviewSessions = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [id, stream] of musicPreviewSessions) if (stream.expiresAt <= now) musicPreviewSessions.delete(id);
}, 60_000).unref();

app.get('/api/music/search', requireUser, musicLimit, async (req, res) => {
  const apiKey = String(process.env.EPIDEMIC_SOUND_API_KEY || '').trim();
  if (!apiKey) return res.status(503).json({ error: 'Epidemic Sound is not configured. Add EPIDEMIC_SOUND_API_KEY to the server environment.' });
  const term = String(req.query.term || '').trim().slice(0, 160);
  if (!term) return res.status(400).json({ error: 'Enter a search term.' });
  const limit = Math.max(1, Math.min(60, Number.parseInt(req.query.limit, 10) || 20));
  const offset = Math.max(0, Math.min(10000, Number.parseInt(req.query.offset, 10) || 0));
  const upstream = new URL('https://partner-content-api.epidemicsound.com/v0/tracks/search');
  upstream.searchParams.set('term', term);
  upstream.searchParams.set('limit', String(limit));
  upstream.searchParams.set('offset', String(offset));
  try {
    const response = await fetch(upstream, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'x-partner-user-id': crypto.createHash('sha256').update(String(req.user.id)).digest('hex'),
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      const status = response.status === 403 ? 403 : response.status === 429 ? 429 : 502;
      const message = response.status === 401
        ? 'Epidemic Sound rejected the API key. Check the server secret.'
        : response.status === 403
          ? 'This Epidemic Sound API key does not have catalog search access.'
          : response.status === 429
            ? 'Epidemic Sound rate limit reached. Try again shortly.'
            : 'Epidemic Sound catalog search failed. Try again shortly.';
      return res.status(status).json({ error: message });
    }
    const payload = await response.json().catch(() => ({}));
    res.set('Cache-Control', 'private, max-age=30').json({
      tracks: Array.isArray(payload.tracks) ? payload.tracks : [],
      pagination: payload.pagination || null,
      links: payload.links || null,
      aggregations: payload.aggregations || null,
    });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return res.status(502).json({ error: timedOut ? 'Epidemic Sound took too long to respond.' : 'Could not reach Epidemic Sound. Try again shortly.' });
  }
});

// Issue short-lived signed upload grants so large media can travel directly
// from the browser to Supabase Storage instead of consuming Railway egress.
// The service key stays on the API; the client receives permission for only
// the individual object paths listed in this request.
app.post('/api/storage/sign-uploads', requireUser, mediaSignLimit, async (req, res) => {
  const files = req.body?.files;
  if (!Array.isArray(files) || files.length < 1 || files.length > 20) {
    return res.status(400).json({ error: 'Choose between 1 and 20 media files.' });
  }
  let requestedBytes = 0;
  for (const item of files) {
    const size = Number(item?.size);
    if (!Number.isFinite(size) || size < 1 || size > MAX_UPLOAD_BYTES) {
      return res.status(400).json({ error: 'A media file has an invalid size (maximum 400 MB).' });
    }
    requestedBytes += size;
  }
  if (requestedBytes > MAX_UPLOAD_BATCH_BYTES) {
    return res.status(413).json({ error: 'A single upload batch cannot exceed 2 GB. Split the media into smaller batches.' });
  }
  const results = [];
  for (const item of files) {
    const name = String(item?.name || '').slice(0, 240);
    const mimetype = String(item?.mimetype || '').toLowerCase();
    const size = Number(item?.size);
    if (!name || !ACCEPTED_MEDIA_TYPES.has(mimetype) || !Number.isFinite(size) || size < 1 || size > MAX_UPLOAD_BYTES) {
      return res.status(400).json({ error: 'A media file has an invalid name, type, or size (maximum 400 MB).' });
    }
    const ext = path.extname(name).replace(/[^a-z0-9.]/gi, '').slice(1, 8)
      || (mimetype.startsWith('video/') ? 'mp4' : 'jpg');
    const key = `${req.user.id}/${crypto.randomUUID()}.${ext}`;
    const storage = supabase.storage.from(BUCKET);
    const { data, error } = await storage.createSignedUploadUrl(key, { upsert: false });
    if (error || !data?.token) {
      return res.status(502).json({ error: 'Could not prepare a direct media upload. Please retry.' });
    }
    results.push({ name, path: key, token: data.token, mimetype, size });
  }
  res.json({ results });
});

// Epidemic previews are HLS manifests. Prefer their simpler /stream endpoint;
// fall back to /hls for partner configurations that still require a short-lived
// CDN cookie. Proxy every playlist/segment so neither API keys nor CDN cookies
// are exposed to the browser.
app.get('/api/music/tracks/:trackId/preview', requireUser, musicLimit, async (req, res) => {
  const apiKey = String(process.env.EPIDEMIC_SOUND_API_KEY || '').trim();
  const trackId = String(req.params.trackId || '');
  if (!apiKey) return res.status(503).json({ error: 'Epidemic Sound is not configured on the server.' });
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(trackId)) return res.status(400).json({ error: 'Invalid music track.' });
  try {
    const upstreamHeaders = { Accept: 'application/json', Authorization: `Bearer ${apiKey}` };
    const fetchPreview = async (kind) => {
      const response = await fetch(`https://partner-content-api.epidemicsound.com/v0/tracks/${encodeURIComponent(trackId)}/${kind}`, {
        headers: upstreamHeaders,
        signal: AbortSignal.timeout(25000),
      });
      return { response, data: await response.json().catch(() => ({})), kind };
    };
    // HLS is the documented preview route and carries the CDN cookie needed
    // for its manifest/segments. Try it first; /stream is a compatible
    // fallback for partner keys that expose the cookie-free manifest only.
    let preview = null;
    for (const kind of ['hls', 'stream']) {
      const attempt = await fetchPreview(kind);
      preview = attempt;
      const usable = attempt.response.ok && !!attempt.data.url
        && (kind !== 'hls' || (!!attempt.data.cookie?.name && !!attempt.data.cookie?.value));
      if (usable) break;
    }
    if (!preview) return res.status(502).json({ error: 'No preview stream was returned by the music provider.' });
    const { response, data } = preview;
    if (!response.ok || !data.url || (preview.kind === 'hls' && (!data.cookie?.name || !data.cookie?.value))) {
      const status = response.status === 404 ? 404 : response.status === 429 ? 429 : response.status === 403 ? 403 : 502;
      const error = response.status === 401
        ? 'Epidemic Sound rejected the server API key. Check EPIDEMIC_SOUND_API_KEY.'
        : response.status === 403
          ? 'Epidemic Sound denied preview access to this track.'
          : response.status === 404
            ? 'This track is no longer available in the preview catalog.'
            : response.status === 429
              ? 'Epidemic Sound rate limit reached. Try again shortly.'
              : 'Epidemic Sound could not prepare a preview stream. Try again shortly.';
      return res.status(status).json({ error });
    }
    const streamUrl = new URL(data.url);
    const cookieName = String(data.cookie?.name || '');
    const cookieValue = String(data.cookie?.value || '');
    const cookieDomain = String(data.cookie?.domain || streamUrl.hostname).replace(/^\./, '').toLowerCase();
    const allowedHost = (host) => host === 'epidemicsite.com' || host.endsWith('.epidemicsite.com');
    if (streamUrl.protocol !== 'https:' || !allowedHost(streamUrl.hostname.toLowerCase()) || !(streamUrl.hostname === cookieDomain || streamUrl.hostname.endsWith(`.${cookieDomain}`)) || !allowedHost(cookieDomain) || (cookieName && !/^[A-Za-z0-9_-]{1,100}$/.test(cookieName)) || /[\r\n]/.test(cookieValue)) {
      return res.status(502).json({ error: 'Epidemic Sound returned an invalid preview URL.' });
    }
    const expiresAt = Math.min(Date.parse(data.cookie?.expires || data.expires) || Date.now() + 5 * 60_000, Date.now() + 15 * 60_000);
    if (expiresAt <= Date.now()) return res.status(502).json({ error: 'This track preview expired. Press Preview to try again.' });
    const id = crypto.randomBytes(24).toString('base64url');
    musicPreviewSessions.set(id, {
      host: streamUrl.hostname.toLowerCase(),
      baseUrl: streamUrl.href,
      cookieName: cookieName || null,
      cookieValue: cookieValue || null,
      cookieDomain,
      expiresAt,
    });
    res.set('Cache-Control', 'no-store').json({
      url: `/api/music/preview/${id}/resource?url=${encodeURIComponent(streamUrl.href)}`,
      expiresAt: new Date(expiresAt).toISOString(),
    });
  } catch (error) {
    return res.status(502).json({ error: error?.name === 'TimeoutError' ? 'Epidemic Sound preview took too long to prepare.' : 'Could not reach Epidemic Sound preview.' });
  }
});

app.get('/api/music/preview/:streamId/resource', musicPreviewResourceLimit, async (req, res) => {
  const stream = musicPreviewSessions.get(String(req.params.streamId || ''));
  if (!stream || stream.expiresAt <= Date.now()) {
    musicPreviewSessions.delete(String(req.params.streamId || ''));
    return res.status(410).json({ error: 'This preview expired. Press Preview to start it again.' });
  }
  let target;
  const requestedUrl = String(req.query.url || '');
  if (requestedUrl.length > 2048) return res.status(400).end();
  try { target = new URL(requestedUrl); } catch { return res.status(400).end(); }
  const host = target.hostname.toLowerCase();
  const allowedHost = (value) => value === 'epidemicsite.com' || value.endsWith('.epidemicsite.com');
  if (target.protocol !== 'https:' || !(host === stream.host || host.endsWith(`.${stream.cookieDomain}`)) || !allowedHost(host)) return res.status(400).end();
  try {
    const upstream = await fetch(target, {
      headers: stream.cookieName ? { Cookie: `${stream.cookieName}=${stream.cookieValue}` } : {},
      signal: AbortSignal.timeout(20000),
    });
    if (!upstream.ok || !upstream.body) return res.status(upstream.status || 502).end();
    const contentType = String(upstream.headers.get('content-type') || '');
    if (/mpegurl/i.test(contentType) || target.pathname.endsWith('.m3u8')) {
      const manifest = await upstream.text();
      const route = `/api/music/preview/${req.params.streamId}/resource?url=`;
      const rewrite = (reference) => {
        try {
          const absolute = new URL(reference, target);
          const name = absolute.hostname.toLowerCase();
          if (absolute.protocol !== 'https:' || !(name === stream.host || name.endsWith(`.${stream.cookieDomain}`)) || !allowedHost(name)) return reference;
          return `${route}${encodeURIComponent(absolute.href)}`;
        } catch { return reference; }
      };
      const rewritten = manifest
        .replace(/URI="([^"]+)"/g, (_match, uri) => `URI="${rewrite(uri)}"`)
        .split(/\r?\n/).map((line) => line && !line.startsWith('#') ? rewrite(line) : line).join('\n');
      return res.status(200).type('application/vnd.apple.mpegurl').set('Cache-Control', 'no-store').send(rewritten);
    }
    res.status(200).set({
      'Content-Type': contentType || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    Readable.fromWeb(upstream.body).pipe(res);
  } catch (error) {
    return res.status(502).json({ error: error?.name === 'TimeoutError' ? 'Music preview segment timed out.' : 'Could not load music preview.' });
  }
});

app.get('/api/music/tracks/:trackId/audio', requireUser, musicLimit, async (req, res) => {
  const apiKey = String(process.env.EPIDEMIC_SOUND_API_KEY || '').trim();
  const trackId = String(req.params.trackId || '');
  if (!apiKey) return res.status(503).json({ error: 'Epidemic Sound is not configured on the server.' });
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(trackId)) return res.status(400).json({ error: 'Invalid music track.' });
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${apiKey}`,
    'x-partner-user-id': crypto.createHash('sha256').update(String(req.user.id)).digest('hex'),
  };
  try {
    const grantResponse = await fetch(`https://partner-content-api.epidemicsound.com/v0/tracks/${encodeURIComponent(trackId)}/download?format=mp3&quality=normal`, {
      headers, signal: AbortSignal.timeout(12000),
    });
    const grant = await grantResponse.json().catch(() => ({}));
    if (!grantResponse.ok || !grant.url) {
      const status = grantResponse.status === 403 ? 403 : grantResponse.status === 404 ? 404 : grantResponse.status === 429 ? 429 : grantResponse.status === 401 ? 502 : 502;
      const message = grantResponse.status === 403
        ? 'This track is preview only or your Epidemic Sound plan does not include downloads.'
        : grantResponse.status === 404 ? 'This music track is no longer available.'
          : grantResponse.status === 429 ? 'Epidemic Sound rate limit reached. Try again shortly.'
            : 'Epidemic Sound could not authorize this track download.';
      return res.status(status).json({ error: message });
    }
    const audioUrl = new URL(grant.url);
    if (audioUrl.protocol !== 'https:' || !audioUrl.hostname.endsWith('.epidemicsound.com')) {
      return res.status(502).json({ error: 'Epidemic Sound returned an invalid audio link.' });
    }
    const audio = await fetch(audioUrl, { signal: AbortSignal.timeout(60000) });
    if (!audio.ok || !audio.body) return res.status(502).json({ error: 'Could not retrieve this music track.' });
    res.status(200).set({
      'Content-Type': 'audio/mpeg',
      'Content-Disposition': 'inline; filename="licensed-music.mp3"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    Readable.fromWeb(audio.body).pipe(res);
  } catch (error) {
    return res.status(502).json({ error: error?.name === 'TimeoutError' ? 'Epidemic Sound took too long to deliver the track.' : 'Could not retrieve music from Epidemic Sound.' });
  }
});

app.post('/api/ai/unlock', requireUser, aiUnlockLimit, (req, res) => {
  if (!isAiAllowedUser(req.user)) return res.status(403).json({ error: 'AI access is unavailable for this account.' });
  const expected = String(process.env.AI_UNLOCK_PASSPHRASE || '');
  if (!expected) return res.status(503).json({ error: 'AI access is not configured yet.' });
  const candidate = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!candidate || candidate.length > 256) return res.status(403).json({ error: 'Access could not be verified.' });
  const key = process.env.STATE_SIGNING_SECRET;
  const digest = (value) => crypto.createHmac('sha256', key)
    .update('driftpost:ai-passphrase-check:v1\0')
    .update(value)
    .digest();
  if (!crypto.timingSafeEqual(digest(candidate), digest(expected))) {
    return res.status(403).json({ error: 'Access could not be verified.' });
  }
  const grant = issueAiDeviceGrant(req.user);
  if (!grant) return res.status(503).json({ error: 'AI access is not configured yet.' });
  res.json({ grant });
});

app.get('/api/ai/access', strictBurstLimit, requireUser, requireAiAccess, (_req, res) => res.json({ unlocked: true }));

app.get('/api/connections', requireUser, connectionsLimit, burstLimit, async (req, res) => {
  try {
    const { data, error } = await supabase.from('platform_connections')
      .select('id, platform, platform_account_id, account_name, avatar_url, created_at, encrypted_tokens')
      .eq('user_id', req.user.id);
    if (error) return res.status(500).json({ error: 'Unable to load accounts' });
    // Instagram is connected through a Facebook Page in Meta OAuth. Use that
    // actual relationship for brand grouping instead of guessing from names
    // (which often differ, e.g. an IG handle vs the Page's display name).
    // Never send encrypted token material to the browser.
    const connections = (data || []).map(({ encrypted_tokens, ...connection }) => {
      if (connection.platform !== 'instagram') return connection;
      try {
        const pageId = decryptJson(encrypted_tokens)?.page_id;
        return pageId ? { ...connection, linked_page_id: String(pageId) } : connection;
      } catch { return connection; }
    });
    res.json({ connections });
  } catch {
    res.status(500).json({ error: 'Unable to load accounts' });
  }
});

app.get('/api/instagram/collaborators', requireUser, connectionsLimit, igLookupLimit, async (req, res) => {
  // Accepts one handle or a whole list, so the composer can show the resolved
  // account ID for every collaborator it is about to tag.
  const handles = [...new Set(String(req.query.q || '')
    .split(/[\s,;]+/)
    .map((name) => name.trim().replace(/^@+/, ''))
    .filter(Boolean))].slice(0, 5);
  if (!handles.length) return res.json({ accounts: [], results: [] });
  const { data, error } = await supabase.from('platform_connections')
    .select('id, platform_account_id, encrypted_tokens')
    .eq('user_id', req.user.id)
    .eq('platform', 'instagram');
  if (error) return res.status(500).json({ error: 'Could not load your Instagram accounts' });
  const list = data || [];
  if (!list.length) return res.json({ accounts: [], results: handles.map((username) => ({ username, account: null, reason: 'no-connection' })), reason: 'no-connection' });
  // Business Discovery has to run on a connected account. Try the one the
  // post will publish from first, then the rest as a fallback.
  const wanted = String(req.query.connection_id || '');
  const ordered = [wanted, ...list.map((c) => c.id)]
    .filter(Boolean)
    .map((id) => list.find((c) => c.id === id))
    .filter(Boolean);
  const tokens = [];
  for (const connection of ordered) {
    let pageToken = '';
    try { pageToken = decryptJson(connection.encrypted_tokens)?.access_token || ''; } catch { continue; }
    if (pageToken) tokens.push({ connection, pageToken });
  }
  const results = [];
  let usedConnection = '';
  let lastReason = 'not-found';
  for (const username of handles) {
    let account = null;
    let reason = 'not-found';
    for (const { connection, pageToken } of tokens) {
      const found = await discoverInstagramAccount({ igUserId: connection.platform_account_id, pageToken, username });
      if (found.ok) { account = found.account; usedConnection = usedConnection || connection.id; break; }
      reason = found.reason;
      // A token that cannot read other accounts will not do better on the next
      // account â€” stop instead of burning one Graph call per connection.
      if (reason === 'permission') break;
    }
    if (!account) lastReason = reason;
    results.push({ username, account, reason: account ? 'ok' : reason });
  }
  // A miss is a normal answer (unknown, personal or age-gated handle), not an
  // error: the composer keeps the typed username either way.
  const accounts = results.filter((r) => r.account).map((r) => r.account);
  res.json({
    accounts,
    results,
    ...(usedConnection ? { connection_id: usedConnection } : {}),
    ...(accounts.length ? {} : { reason: lastReason }),
  });
});

app.get('/api/automations/:platform', requireUser, connectionsLimit, burstLimit, async (req, res, next) => {
  const platform = req.params.platform;
  if (platform === 'google-business' || platform === 'meta-ads') return next();
  if (!['instagram', 'facebook'].includes(platform)) return res.status(404).json({ error: 'Unsupported automation platform' });
  const { data: connections, error: connectionError } = await supabase.from('platform_connections').select('id, account_name').eq('user_id', req.user.id).eq('platform', platform);
  if (connectionError) return res.status(500).json({ error: 'Could not load connected accounts' });
  const { data: saved, error } = await supabase.from('instagram_automations').select('connection_id, enabled, rules').eq('user_id', req.user.id);
  if (error) return res.status(500).json({ error: 'Automation storage is not ready. Apply the latest Supabase migrations.' });
  const byId = new Map((saved || []).map((row) => [row.connection_id, row]));
  res.json({ accounts: (connections || []).map((account) => ({ id: account.id, name: account.account_name, enabled: !!byId.get(account.id)?.enabled, rules: byId.get(account.id)?.rules || {} })), webhook_ready: !!(process.env.META_WEBHOOK_VERIFY_TOKEN && process.env.META_APP_SECRET) });
});

async function syncUnrepliedMetaComments(platform, connection, rules) {
  const { privateReplyEnabled, publicReplyEnabled } = commentReplyModes(rules);
  if (!privateReplyEnabled && !publicReplyEnabled) return { checked: 0, replied: 0, skipped: 0 };
  const tokens = decryptJson(connection.encrypted_tokens);
  const token = tokens?.access_token;
  const accountId = String(connection.platform_account_id || '');
  const pageId = String(tokens?.page_id || accountId);
  if (!token || !accountId) return { checked: 0, replied: 0, skipped: 0 };

  let posts = [];
  if (platform === 'facebook') {
    // Use /published_posts (requires pages_read_engagement, not pages_read_user_content)
    // and then read comments on each published post.
    const pubUrl = `https://graph.facebook.com/v26.0/${encodeURIComponent(accountId)}/published_posts?fields=id&limit=10&access_token=${encodeURIComponent(token)}`;
    const pubRes = await fetch(pubUrl, { signal: AbortSignal.timeout(15000) });
    const pubJson = await pubRes.json().catch(() => ({}));
    if (!pubRes.ok) {
      const errMsg = pubJson?.error?.message || `Could not fetch Facebook posts (${pubRes.status})`;
      if (/pages_read_user_content|pages_read_engagement|\(#10\)/i.test(errMsg)) {
        throw new Error('Meta blocked reading past Facebook comments for this Page token (new incoming comments still auto-reply via webhooks). Reconnect this Facebook Page with pages_read_engagement / pages_read_user_content enabled in Meta App to scan older comments.');
      }
      throw new Error(errMsg);
    }
    const rawPosts = Array.isArray(pubJson?.data) ? pubJson.data : [];
    for (const p of rawPosts) {
      if (!p?.id) continue;
      const cUrl = `https://graph.facebook.com/v26.0/${encodeURIComponent(p.id)}/comments?fields=id,message,created_time,from,comments.limit(5){id,from}&limit=25&access_token=${encodeURIComponent(token)}`;
      const cRes = await fetch(cUrl, { signal: AbortSignal.timeout(12000) });
      const cJson = await cRes.json().catch(() => ({}));
      if (cRes.ok) {
        posts.push({ id: p.id, comments: { data: Array.isArray(cJson?.data) ? cJson.data : [] } });
      }
    }
  } else {
    const listUrl = `https://graph.facebook.com/v26.0/${encodeURIComponent(accountId)}/media?fields=id,comments.limit(25){id,text,timestamp,from,username,replies.limit(5){id,from,username}}&limit=10&access_token=${encodeURIComponent(token)}`;
    const listRes = await fetch(listUrl, { signal: AbortSignal.timeout(15000) });
    const listJson = await listRes.json().catch(() => ({}));
    if (!listRes.ok) {
      throw new Error(listJson?.error?.message || `Could not fetch ${platform} comments (${listRes.status})`);
    }
    posts = Array.isArray(listJson?.data) ? listJson.data : [];
  }
  let checked = 0;
  let replied = 0;
  let skipped = 0;
  const MAX_REPLIES_PER_SWEEP = 25;

  for (const post of posts) {
    const comments = Array.isArray(post?.comments?.data) ? post.comments.data : [];
    for (const comment of comments) {
      if (replied >= MAX_REPLIES_PER_SWEEP) break;
      const commentId = String(comment?.id || '').trim();
      if (!commentId) continue;
      checked++;

      const authorId = String(comment?.from?.id || '');
      if (authorId && (authorId === accountId || authorId === pageId)) {
        skipped++;
        continue;
      }

      const existingReplies = platform === 'facebook'
        ? (Array.isArray(comment?.comments?.data) ? comment.comments.data : [])
        : (Array.isArray(comment?.replies?.data) ? comment.replies.data : []);
      const alreadyRepliedByOwner = existingReplies.some((rep) => {
        const repAuthor = String(rep?.from?.id || '');
        if (repAuthor && (repAuthor === accountId || repAuthor === pageId)) return true;
        return platform === 'instagram' && existingReplies.length > 0 && !repAuthor;
      });
      if (alreadyRepliedByOwner) {
        skipped++;
        continue;
      }

      const commentText = String(platform === 'facebook' ? comment?.message || '' : comment?.text || '');
      const decision = commentAutomationDecision(rules, commentText);
      if (!decision.shouldRun) {
        skipped++;
        continue;
      }

      const commentTimeMs = Date.parse(comment?.created_time || comment?.timestamp || '');
      const tooOldForPrivateReply = Number.isFinite(commentTimeMs) && (Date.now() - commentTimeMs > 6.5 * 24 * 60 * 60 * 1000);

      let didReply = false;
      for (const [field, edge] of [['private_reply', 'messages'], ['public_reply', commentReplyEdge(platform)]]) {
        const message = String(rules[field] || '').trim();
        if (!message) continue;
        if (field === 'private_reply' && (!privateReplyEnabled || tooOldForPrivateReply)) continue;
        if (field === 'public_reply' && !publicReplyEnabled) continue;
        try {
          const ran = await runAutomationAction(supabase, {
            event_id: `comment:${connection.id}:${commentId}:${field}`,
            user_id: connection.user_id,
            connection_id: connection.id,
            event_type: 'comment',
          }, async () => {
            if (field === 'private_reply') {
              await sendInstagramPrivateReply({
                pageId: platform === 'instagram' ? pageId : accountId,
                commentId,
                message,
                accessToken: token,
              });
              return;
            }
            const response = await fetch(`https://graph.facebook.com/v26.0/${encodeURIComponent(commentId)}/${edge}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ message: message.slice(0, 1000), access_token: token }),
              signal: AbortSignal.timeout(12000),
            });
            if (!response.ok) {
              throw new Error(`${field} failed: ${(await response.json().catch(() => ({}))).error?.message || response.status}`);
            }
          });
          if (ran !== false) didReply = true;
        } catch (err) {
          console.warn('[meta automation] backfill reply failed:', { platform, commentId, field, error: err?.message || err });
        }
      }
      if (didReply) replied++;
      else skipped++;
    }
    if (replied >= MAX_REPLIES_PER_SWEEP) break;
  }

  return { checked, replied, skipped };
}

app.put('/api/automations/:platform/:connectionId', requireUser, strictBurstLimit, async (req, res, next) => {
  const platform = req.params.platform;
  if (platform === 'google-business') return next();
  if (!['instagram', 'facebook'].includes(platform)) return res.status(404).json({ error: 'Unsupported automation platform' });
  const { data: connection } = await supabase.from('platform_connections')
    .select('id, user_id, platform_account_id, encrypted_tokens')
    .eq('id', req.params.connectionId).eq('user_id', req.user.id).eq('platform', platform).maybeSingle();
  if (!connection) return res.status(404).json({ error: 'Connected account not found' });
  const input = req.body || {};
  const rules = {
    comment_enabled: input.comment_enabled === true,
    public_reply_enabled: input.public_reply_enabled === undefined
      ? input.comment_enabled === true && !!String(input.public_reply || '').trim()
      : input.public_reply_enabled === true,
    comment_keyword: String(input.comment_keyword || '').trim().slice(0, 80),
    public_reply: String(input.public_reply || '').trim().slice(0, 1000),
    private_reply: String(input.private_reply || '').trim().slice(0, 1000),
    dm_keyword: String(input.dm_keyword || '').trim().slice(0, 80),
    dm_reply: String(input.dm_reply || '').trim().slice(0, 1000),
    default_reply: String(input.default_reply || '').trim().slice(0, 1000),
    excluded_words: String(input.excluded_words || '').trim().slice(0, 500),
    dm_excluded_words: String(input.dm_excluded_words || '').trim().slice(0, 500),
  };
  const enabled = input.enabled === true;
  const validationError = validateAutomationRules(enabled, rules);
  if (validationError) return res.status(400).json({ error: validationError });
  if (enabled && (!process.env.META_WEBHOOK_VERIFY_TOKEN || !process.env.META_APP_SECRET)) {
    return res.status(503).json({ error: 'Meta webhook setup is incomplete. Configure META_WEBHOOK_VERIFY_TOKEN and META_APP_SECRET on the API first.' });
  }
  const { error } = await supabase.from('instagram_automations').upsert({ connection_id: connection.id, user_id: req.user.id, enabled, rules, updated_at: new Date().toISOString() }, { onConflict: 'connection_id' });
  if (error) return res.status(500).json({ error: 'Could not save automation. Apply the latest Supabase migrations.' });

  // Respond instantly so the user never waits, then subscribe webhooks & backfill unreplied comments in the background.
  res.json({ ok: true, enabled, rules, background_sync: enabled });

  if (enabled) {
    setImmediate(async () => {
      try {
        const tokens = decryptJson(connection.encrypted_tokens);
        const subscriptions = automationWebhookSubscriptions(rules);
        if (platform === 'facebook') {
          await subscribeFacebookWebhooks({ pageId: connection.platform_account_id, accessToken: tokens.access_token, ...subscriptions });
        } else {
          await subscribeInstagramWebhooks({ igUserId: connection.platform_account_id, pageId: tokens.page_id, accessToken: tokens.access_token, ...subscriptions });
        }
      } catch (subErr) {
        console.warn('[meta automation] background webhook subscribe failed:', { platform, connection: connection.id.slice(0, 8), error: subErr?.message || subErr });
      }
      try {
        const stats = await syncUnrepliedMetaComments(platform, connection, rules);
        console.info('[meta automation] background unreplied comment sync done:', { platform, connection: connection.id.slice(0, 8), ...stats });
      } catch (syncErr) {
        console.warn('[meta automation] background unreplied comment sync failed:', { platform, connection: connection.id.slice(0, 8), error: syncErr?.message || syncErr });
      }
    });
  }
});

app.post('/api/automations/:platform/:connectionId/check', requireUser, strictBurstLimit, async (req, res, next) => {
  const platform = req.params.platform;
  if (platform === 'google-business') return next();
  if (!['instagram', 'facebook'].includes(platform)) return res.status(404).json({ error: 'Unsupported automation platform' });
  const { data: connection } = await supabase.from('platform_connections')
    .select('id, user_id, platform_account_id, encrypted_tokens')
    .eq('id', req.params.connectionId).eq('user_id', req.user.id).eq('platform', platform).maybeSingle();
  if (!connection) return res.status(404).json({ error: 'Connected account not found' });
  const { data: saved } = await supabase.from('instagram_automations')
    .select('enabled, rules').eq('connection_id', connection.id).eq('user_id', req.user.id).maybeSingle();
  if (!saved?.enabled) return res.status(400).json({ error: 'Enable and save the automation before checking unreplied comments.' });
  try {
    const stats = await syncUnrepliedMetaComments(platform, connection, saved.rules || {});
    return res.json({ ok: true, ...stats });
  } catch (err) {
    return res.status(502).json({ error: err?.message || `Could not check ${platform} comments right now.` });
  }
});

app.post('/api/oauth/google-business/start', requireUser, oauthLimit, (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) return res.status(503).json({ error: 'Google OAuth is not configured on the API.' });
  if (!process.env.GOOGLE_BUSINESS_REDIRECT_URI) return res.status(503).json({ error: 'Set GOOGLE_BUSINESS_REDIRECT_URI to the Google Business Profile callback URL /api/oauth/google-business/callback.' });
  res.json({ url: businessProfileAuthorizationUrl(signState({ purpose: 'google-business-profile', userId: req.user.id, nonce: crypto.randomUUID(), exp: Date.now() + 10 * 60 * 1000 })) });
});

async function syncGoogleBusinessLocations(connectionId, userId) {
  const { data: connection, error: connectionError } = await supabase.from('google_business_connections')
    .select('id, encrypted_tokens, token_expires_at').eq('id', connectionId).eq('user_id', userId).maybeSingle();
  if (connectionError) throw connectionError;
  if (!connection) throw new Error('Google Business Profile connection not found.');

  try {
    let tokens = decryptJson(connection.encrypted_tokens);
    const expiry = Date.parse(connection.token_expires_at || '');
    if ((!tokens.access_token || (Number.isFinite(expiry) && expiry <= Date.now() + 60_000)) && tokens.refresh_token) {
      const refreshed = await refreshBusinessProfileToken(tokens.refresh_token);
      tokens = { ...tokens, access_token: refreshed.access_token };
      const token_expires_at = refreshed.expires_in ? new Date(Date.now() + refreshed.expires_in * 1000).toISOString() : null;
      const { error } = await supabase.from('google_business_connections').update({ encrypted_tokens: encryptJson(tokens), token_expires_at }).eq('id', connection.id).eq('user_id', userId);
      if (error) throw error;
    }
    const locations = await listBusinessProfileLocations(tokens.access_token);
    if (locations.length) {
      const rows = locations.map((location) => ({
        connection_id: connection.id, user_id: userId, account_id: location.account_id,
        location_id: location.location_id, resource_name: location.resource_name,
        location_name: location.title, address: location.address,
        updated_at: new Date().toISOString(),
      }));
      const { error } = await supabase.from('google_business_locations').upsert(rows, { onConflict: 'connection_id,account_id,location_id' });
      if (error) throw error;
    }
    const syncedAt = new Date().toISOString();
    const { error: updateError } = await supabase.from('google_business_connections').update({ location_sync_error: null, locations_synced_at: syncedAt, locations_count: locations.length }).eq('id', connection.id).eq('user_id', userId);
    if (updateError) throw updateError;
    return { connection_id: connection.id, count: locations.length, synced_at: syncedAt };
  } catch (error) {
    const message = businessProfileErrorMessage(error);
    await supabase.from('google_business_connections').update({ location_sync_error: message }).eq('id', connection.id).eq('user_id', userId);
    throw new Error(message);
  }
}

app.get('/api/oauth/google-business/callback', callbackLimit, async (req, res) => {
  const back = new URL(FRONTEND_HOME);
  try {
    if (req.query.error) throw new Error(String(req.query.error_description || req.query.error));
    const state = verifyState(req.query.state);
    if (state.purpose !== 'google-business-profile' || !state.userId) throw new Error('Invalid Google Business Profile OAuth state.');
    burnState(state);
    const tokens = await exchangeBusinessProfileCode(String(req.query.code || ''));
    const identity = await getGoogleIdentity(tokens.access_token);
    if (!identity.verified) throw new Error('Use a verified Google account with access to the Business Profile locations.');
    if (!tokens.refresh_token) throw new Error('Google did not return offline access. Revoke Driftpost access in Google Account settings and connect again.');
    const { data: connection, error } = await supabase.from('google_business_connections').upsert({ user_id: state.userId, google_email: identity.email, encrypted_tokens: encryptJson({ access_token: tokens.access_token, refresh_token: tokens.refresh_token }), token_expires_at: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null, updated_at: new Date().toISOString() }, { onConflict: 'user_id,google_email' }).select('id').single();
    if (error) throw error;
    back.searchParams.set('connected', 'google-business');
    try { await syncGoogleBusinessLocations(connection.id, state.userId); }
    catch (syncError) { back.searchParams.set('google_business_error', String(syncError.message || 'Locations need to be retried.').slice(0, 1200)); }
  } catch (e) { back.searchParams.set('oauth_error', String(e.message || 'Google Business Profile connection failed').slice(0, 400)); }
  safeFrontendRedirect(res, back);
});

app.get('/api/automations/google-business', requireUser, connectionsLimit, burstLimit, async (req, res) => {
  const [{ data: locations, error: locationError }, { data: connections, error: connectionError }] = await Promise.all([
    supabase.from('google_business_locations').select('id, connection_id, location_name, address, enabled, rules').eq('user_id', req.user.id).order('location_name'),
    supabase.from('google_business_connections').select('id, google_email, locations_count, locations_synced_at, location_sync_error').eq('user_id', req.user.id).order('google_email'),
  ]);
  if (locationError || connectionError) return res.status(500).json({ error: 'Google Business Profile storage is not ready. Apply migrations 016 and 017.' });
  res.json({ connections: connections || [], locations: locations || [], default_replies: DEFAULT_REVIEW_REPLIES, hair_match_reply: HAIR_MATCH_SALON_REPLY });
});

app.post('/api/automations/google-business/connections/:connectionId/refresh', requireUser, strictBurstLimit, async (req, res) => {
  try {
    const result = await syncGoogleBusinessLocations(req.params.connectionId, req.user.id);
    res.json({ ok: true, ...result });
  } catch (error) {
    const status = /not found/i.test(String(error.message)) ? 404 : 502;
    res.status(status).json({ error: String(error.message || 'Could not refresh business locations.').slice(0, 1200) });
  }
});

async function withGoogleBusinessAccessToken(account, fn) {
  let tokens = decryptJson(account.encrypted_tokens);
  const expiry = Date.parse(account.token_expires_at || '');
  const needsProactiveRefresh = (!tokens.access_token || (Number.isFinite(expiry) && expiry <= Date.now() + 60_000)) && tokens.refresh_token;
  const refreshAndPersist = async () => {
    if (!tokens.refresh_token) throw new Error('Google Business Profile refresh token is missing. Reconnect your Google account.');
    const refreshed = await refreshBusinessProfileToken(tokens.refresh_token);
    tokens = {
      ...tokens,
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token || tokens.refresh_token,
    };
    const token_expires_at = refreshed.expires_in ? new Date(Date.now() + refreshed.expires_in * 1000).toISOString() : null;
    account.encrypted_tokens = encryptJson(tokens);
    account.token_expires_at = token_expires_at;
    await supabase.from('google_business_connections')
      .update({ encrypted_tokens: account.encrypted_tokens, token_expires_at })
      .eq('id', account.id);
    return tokens.access_token;
  };

  let accessToken = needsProactiveRefresh ? await refreshAndPersist() : tokens.access_token;
  if (!accessToken) accessToken = await refreshAndPersist();
  try {
    return await fn(accessToken);
  } catch (apiError) {
    if (apiError?.status === 401 && tokens.refresh_token) {
      accessToken = await refreshAndPersist();
      return await fn(accessToken);
    }
    throw apiError;
  }
}

async function processGoogleBusinessLocationReviews(location) {
  const account = Array.isArray(location.google_business_connections)
    ? location.google_business_connections[0]
    : location.google_business_connections;
  if (!account?.encrypted_tokens || !location.account_id || !location.location_id) {
    throw new Error('Google Business Profile connection is missing credentials or location IDs.');
  }

  const rules = location.rules || {};
  if (rules.mode === 'template' && !rules.use_default_replies && !String(rules.reply_text || '').trim()) {
    return { checked: 0, replied: 0, skipped: 0 };
  }

  const reviews = await withGoogleBusinessAccessToken(account, (accessToken) =>
    listBusinessReviews(accessToken, location.account_id, location.location_id),
  );

  let replied = 0;
  let skipped = 0;
  const enabled = location.enabled !== false;
  for (const review of reviews) {
    // One decision point owns the star-rating -> reply pairing. A reply is
    // always taken from the pool of this review's CURRENT rating, and an
    // existing reply is only ever rewritten when it is ours and belongs to a
    // different star bucket (reviewer edited their rating, or an older reply
    // was posted from the wrong bucket).
    const action = reviewAutoReplyAction({
      review,
      rules,
      locationName: location.location_name,
      enabled,
    });
    if (action.action === 'none') {
      skipped++;
      continue;
    }
    const existingReply = String(review?.reviewReply?.comment || '').trim();
    // New replies keep their original dedupe key. Replacements are keyed by
    // the text being corrected so a corrected review cannot loop, while a
    // later rating edit can still be repaired once.
    const eventId = action.action === 'replace'
      ? crypto.createHash('sha256').update(`review-reply-replace:${location.id}:${review.name}:${action.rating}:${existingReply}`).digest('hex')
      : crypto.createHash('sha256').update(`${location.id}:${review.name}:${review.updateTime || review.createTime || ''}`).digest('hex');
    const { error: claimError } = await supabase.from('google_business_review_events').insert({ event_id: eventId, user_id: location.user_id, location_row_id: location.id });
    if (claimError?.code === '23505') {
      skipped++;
      continue;
    }
    if (claimError) throw claimError;
    try {
      const reviewId = review.reviewId || String(review.name).split('/').pop();
      await withGoogleBusinessAccessToken(account, (accessToken) =>
        replyBusinessReview(accessToken, location.account_id, location.location_id, reviewId, action.reply),
      );
      replied++;
    } catch (replyError) {
      await supabase.from('google_business_review_events').delete().eq('event_id', eventId);
      throw replyError;
    }
  }
  return { checked: reviews.length, replied, skipped };
}

app.put('/api/automations/google-business/:locationId', requireUser, strictBurstLimit, async (req, res) => {
  const { data: location, error: lookupError } = await supabase.from('google_business_locations')
    .select('id, user_id, account_id, location_id, location_name, google_business_connections(id, encrypted_tokens, token_expires_at)')
    .eq('id', req.params.locationId).eq('user_id', req.user.id).maybeSingle();
  if (lookupError || !location) return res.status(404).json({ error: 'Business Profile location not found.' });
  const input = req.body || {};
  const mode = input.mode === 'ai' ? 'ai' : input.mode === 'template' ? 'template' : 'default';
  const star_replies = sanitizeStarReplies(input.star_replies);
  const rules = {
    mode,
    use_default_replies: mode === 'default',
    reply_text: String(input.reply_text || '').trim().slice(0, 4000),
    minimum_rating: Math.max(1, Math.min(5, Number(input.minimum_rating) || 1)),
    only_without_reply: true,
    ...(star_replies ? { star_replies } : {}),
  };
  const enabled = input.enabled === true;
  if (enabled && rules.mode === 'template' && !rules.reply_text) return res.status(400).json({ error: 'Add a custom reply template or use default star-based replies.' });
  if (enabled && rules.mode === 'ai') return res.status(400).json({ error: 'AI review replies are not enabled yet. Use default star-based replies instead.' });
  const { error } = await supabase.from('google_business_locations').update({ enabled, rules, updated_at: new Date().toISOString() }).eq('id', location.id).eq('user_id', req.user.id);
  if (error) return res.status(500).json({ error: 'Could not save the review automation.' });

  // Respond instantly so the user never waits; sync existing unreplied reviews in the background.
  res.json({ ok: true, enabled, rules, background_sync: enabled });

  if (enabled) {
    setImmediate(async () => {
      try {
        const stats = await processGoogleBusinessLocationReviews({ ...location, enabled, rules });
        console.info('[google business] background review sync done:', { locationId: location.id, ...stats });
      } catch (syncError) {
        console.warn('[google business] background review sync failed:', { locationId: location.id, error: businessProfileErrorMessage(syncError, 'reviews') });
      }
    });
  }
});

app.post('/api/automations/google-business/:locationId/check', requireUser, strictBurstLimit, async (req, res) => {
  const { data: location, error: lookupError } = await supabase.from('google_business_locations')
    .select('id, user_id, account_id, location_id, location_name, enabled, rules, google_business_connections(id, encrypted_tokens, token_expires_at)')
    .eq('id', req.params.locationId).eq('user_id', req.user.id).maybeSingle();
  if (lookupError || !location) return res.status(404).json({ error: 'Business Profile location not found.' });
  if (!location.enabled) return res.status(400).json({ error: 'Enable and save the review automation before checking reviews.' });
  if (location.rules?.mode === 'template' && !location.rules?.use_default_replies && !String(location.rules?.reply_text || '').trim()) {
    return res.status(400).json({ error: 'Add and save a reply template before checking reviews.' });
  }
  try {
    const result = await processGoogleBusinessLocationReviews(location);
    res.json({ ok: true, ...result });
  } catch (error) {
    res.status(502).json({ error: businessProfileErrorMessage(error, 'reviews') });
  }
});

app.get('/api/automations/google-business/:locationId/reviews', requireUser, burstLimit, async (req, res) => {
  const { data: location, error: lookupError } = await supabase.from('google_business_locations')
    .select('id, user_id, account_id, location_id, location_name, google_business_connections(id, encrypted_tokens, token_expires_at)')
    .eq('id', req.params.locationId).eq('user_id', req.user.id).maybeSingle();
  if (lookupError || !location) return res.status(404).json({ error: 'Business Profile location not found.' });
  const account = Array.isArray(location.google_business_connections) ? location.google_business_connections[0] : location.google_business_connections;
  if (!account?.encrypted_tokens) return res.status(400).json({ error: 'Google Business Profile connection is missing credentials.' });
  try {
    const rawReviews = await withGoogleBusinessAccessToken(account, (accessToken) =>
      listBusinessReviews(accessToken, location.account_id, location.location_id),
    );
    const reviews = rawReviews.slice(0, 50).map((r) => ({
      reviewId: r.reviewId || String(r.name || '').split('/').pop(),
      name: r.name || '',
      reviewerName: r.reviewer?.displayName || 'Google Reviewer',
      starRating: businessReviewRating(r.starRating),
      comment: String(r.comment || ''),
      createTime: r.createTime || null,
      updateTime: r.updateTime || null,
      replyComment: String(r.reviewReply?.comment || ''),
      replyUpdateTime: r.reviewReply?.updateTime || null,
    }));
    res.json({ ok: true, reviews });
  } catch (error) {
    res.status(502).json({ error: businessProfileErrorMessage(error, 'reviews') });
  }
});

app.put('/api/automations/google-business/:locationId/reviews/:reviewId/reply', requireUser, strictBurstLimit, async (req, res) => {
  const { data: location, error: lookupError } = await supabase.from('google_business_locations')
    .select('id, user_id, account_id, location_id, location_name, google_business_connections(id, encrypted_tokens, token_expires_at)')
    .eq('id', req.params.locationId).eq('user_id', req.user.id).maybeSingle();
  if (lookupError || !location) return res.status(404).json({ error: 'Business Profile location not found.' });
  const account = Array.isArray(location.google_business_connections) ? location.google_business_connections[0] : location.google_business_connections;
  if (!account?.encrypted_tokens) return res.status(400).json({ error: 'Google Business Profile connection is missing credentials.' });
  const comment = String(req.body?.comment || '').trim().slice(0, 4000);
  if (!comment) return res.status(400).json({ error: 'Enter a reply before saving.' });
  const reviewId = String(req.params.reviewId || '').trim();
  if (!reviewId) return res.status(400).json({ error: 'Missing review ID.' });
  try {
    await withGoogleBusinessAccessToken(account, (accessToken) =>
      replyBusinessReview(accessToken, location.account_id, location.location_id, reviewId, comment),
    );
    res.json({ ok: true, reviewId, comment });
  } catch (error) {
    res.status(502).json({ error: businessProfileErrorMessage(error, 'reviews') });
  }
});

let googleBusinessPollRunning = false;
async function pollGoogleBusinessReviews() {
  if (googleBusinessPollRunning) return;
  googleBusinessPollRunning = true;
  try {
    const { data: locations, error } = await supabase.from('google_business_locations')
      .select('id, user_id, account_id, location_id, location_name, enabled, rules, google_business_connections(id, encrypted_tokens, token_expires_at)')
      .or('enabled.eq.true,location_name.ilike.%Hair Match%').limit(500);
    if (error) throw error;
    for (const location of locations || []) {
      try {
        await processGoogleBusinessLocationReviews(location);
      } catch (locationError) {
        console.warn('[google business automation] location poll failed', { location: location.id, error: String(locationError.message || locationError).slice(0, 300) });
      }
    }
  } catch (error) { console.error('[google business automation] poll failed', String(error.message || error).slice(0, 300)); }
  finally { googleBusinessPollRunning = false; }
}
setTimeout(() => { void pollGoogleBusinessReviews(); }, 15 * 1000).unref();
setInterval(() => { void pollGoogleBusinessReviews(); }, 5 * 60 * 1000).unref();

// --- Meta Ad Automation (Engagement / Messaging Only, with Mandatory Approval Gate) ---
app.post('/api/oauth/meta-ads/start', requireUser, oauthLimit, (req, res) => {
  if (!process.env.META_APP_ID || !process.env.META_APP_SECRET || !process.env.META_REDIRECT_URI) {
    return res.status(503).json({ error: 'Meta is not configured on the API yet. Set META_APP_ID, META_APP_SECRET and META_REDIRECT_URI.' });
  }
  const state = signState({
    userId: req.user.id,
    platform: 'meta-ads',
    nonce: crypto.randomUUID(),
    exp: Date.now() + 10 * 60 * 1000,
  });
  res.json({ url: metaAdsAuthorizationUrl(state, { partnershipAds: req.body?.partnership_ads === true }) });
});

async function getLatestMetaAdConnection(userId, connectionId = null) {
  let query = supabase
    .from('meta_ad_connections')
    .select('id, meta_user_id, account_name, encrypted_tokens, token_expires_at, updated_at')
    .eq('user_id', userId);
  if (connectionId) query = query.eq('id', connectionId);
  const { data, error } = await query.order('updated_at', { ascending: false }).limit(1);
  if (error) throw new Error('Meta Ads storage is not ready. Apply Supabase migration 019_meta_ads_automation.sql.');
  return (data || [])[0] || null;
}

async function getMetaAdReadContext(req, { accountId = '', pageId = '' } = {}) {
  const connectionId = String(req.query?.connection_id || '').trim();
  const conn = await getLatestMetaAdConnection(req.user.id, connectionId || null);
  if (!conn) throw Object.assign(new Error(connectionId ? 'Selected Meta Ads connection not found.' : 'Connect Meta Ads first.'), { status: connectionId ? 404 : 400 });
  const userToken = conn.encrypted_tokens ? String(decryptJson(conn.encrypted_tokens)?.access_token || '').trim() : '';
  if (!userToken) throw Object.assign(new Error('Reconnect the selected Meta Ads connection.'), { status: 400 });
  let assets = null;
  if (accountId || pageId) {
    assets = await fetchMetaAdAssets(userToken);
    if (accountId && !assets.adAccounts.some((account) => account.id === accountId)) throw Object.assign(new Error('Ad Account is not available to the selected Meta connection.'), { status: 403 });
    if (pageId && !assets.pages.some((page) => page.id === pageId)) throw Object.assign(new Error('Page is not available to the selected Meta connection.'), { status: 403 });
  }
  return { conn, userToken, assets };
}

app.post('/api/automations/meta-ads/duplicate', requireUser, strictBurstLimit, async (req, res) => {
  try {
    const level = String(req.body?.level || '');
    const sourceId = String(req.body?.source_id || '').trim();
    const connectionId = String(req.body?.connection_id || '').trim();
    const conn = await getLatestMetaAdConnection(req.user.id, connectionId || null);
    if (!conn?.encrypted_tokens) return res.status(400).json({ error: 'Connect Meta Ads first.' });
    const userToken = String(decryptJson(conn.encrypted_tokens)?.access_token || '').trim();
    if (!userToken) return res.status(400).json({ error: 'Reconnect Meta Ads first.' });
    const { duplicateMetaChain } = await import('./meta-ads-duplicate.js');
    const name = String(req.body?.name || '').slice(0, 180);
    const dailyBudget = req.body?.daily_budget;
    let result;
    if (level === 'campaign') {
      result = await duplicateMetaChain({ sourceCampaignId: sourceId, name, userToken });
    } else if (level === 'adset') {
      result = await duplicateMetaChain({ sourceAdsetId: sourceId, targetCampaignId: String(req.body?.target_campaign_id || ''), name, dailyBudget, userToken });
    } else if (level === 'ad') {
      result = await duplicateMetaChain({ sourceAdId: sourceId, targetAdsetId: String(req.body?.target_adset_id || ''), name, userToken });
    } else if (level === 'chain') {
      result = await duplicateMetaChain({
        sourceCampaignId: String(req.body?.source_campaign_id || ''),
        sourceAdsetId: String(req.body?.source_adset_id || ''),
        sourceAdId: String(req.body?.source_ad_id || ''),
        targetCampaignId: String(req.body?.target_campaign_id || ''),
        targetAdsetId: String(req.body?.target_adset_id || ''),
        name, dailyBudget, userToken,
      });
    } else {
      return res.status(400).json({ error: 'Invalid duplication level.' });
    }
    res.json(result);
  } catch (error) {
    res.status(502).json({ error: String(error?.message || 'Duplication failed.').slice(0, 300) });
  }
});

app.get('/api/automations/meta-ads/drafts/:id', requireUser, burstLimit, async (req, res) => {
  try {
    const { data: row, error } = await supabase.from('meta_ad_campaigns')
      .select('*').eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle();
    if (error) return res.status(500).json({ error: 'Could not load ad details.' });
    if (!row) return res.status(404).json({ error: 'Ad draft not found.' });
    return res.json({ campaign: safeMetaAdDetail(row) });
  } catch {
    return res.status(500).json({ error: 'Could not load ad details.' });
  }
});

app.patch('/api/automations/meta-ads/drafts/:id', requireUser, strictBurstLimit, async (req, res) => {
  try {
    const { data: row, error } = await supabase.from('meta_ad_campaigns')
      .select('*').eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle();
    if (error) return res.status(500).json({ error: 'Could not load ad draft.' });
    if (!row) return res.status(404).json({ error: 'Ad draft not found.' });
    if (!['pending_approval', 'failed'].includes(row.status)) return res.status(409).json({ error: 'Only pending or failed drafts can be edited locally.' });
    const { draft_version, ...input } = req.body || {};
    if (draft_version !== undefined && (typeof draft_version !== 'string' || draft_version !== row.updated_at)) {
      return res.status(409).json({ error: 'Draft changed since review. Reload its details.' });
    }
    const changes = normalizeMetaAdDraftChanges(input, row);
    let account;
    if (changes.budget_amount !== undefined) {
      // Never substitute the latest connection when the draft's original connection is gone.
      if (!row.connection_id) return res.status(400).json({ error: 'The draftâ€™s original Meta connection is missing. Reconnect and prepare a new draft.' });
      const conn = await getLatestMetaAdConnection(req.user.id, row.connection_id);
      const userToken = conn?.encrypted_tokens ? String(decryptJson(conn.encrypted_tokens)?.access_token || '').trim() : '';
      if (!userToken) return res.status(400).json({ error: 'Reconnect the draftâ€™s original Meta connection before changing budget.' });
      const assets = await fetchMetaAdAssets(userToken);
      account = requireSelectedMetaAdAccount(assets.adAccounts, row.ad_account_id);
    }
    const update = buildMetaAdDraftUpdate(changes, row, { account });
    const { data: updated, error: updateError } = await supabase.from('meta_ad_campaigns')
      .update(update).eq('id', row.id).eq('user_id', req.user.id)
      .eq('status', row.status).eq('updated_at', row.updated_at)
      .select('*').maybeSingle();
    if (updateError) return res.status(500).json({ error: 'Could not update ad draft.' });
    if (!updated) return res.status(409).json({ error: 'Draft changed state or version. Reload its details.' });
    return res.json({ campaign: safeMetaAdDetail(updated) });
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Invalid draft review changes.' });
  }
});

app.get('/api/automations/meta-ads', requireUser, connectionsLimit, burstLimit, async (req, res) => {
  try {
    const { data: conns, error: connErr } = await supabase
      .from('meta_ad_connections')
      .select('id, meta_user_id, account_name, encrypted_tokens, token_expires_at, updated_at')
      .eq('user_id', req.user.id)
      .order('updated_at', { ascending: false });
    if (connErr) {
      return res.status(500).json({ error: 'Meta Ads tables are not ready yet. Apply Supabase migration 019_meta_ads_automation.sql.' });
    }

    const selectedConnectionId = String(req.query?.connection_id || '').trim();
    const activeConn = selectedConnectionId ? (conns || []).find((conn) => conn.id === selectedConnectionId) : (conns || [])[0] || null;
    if (selectedConnectionId && !activeConn) return res.status(404).json({ error: 'Selected Meta Ads connection not found.' });
    const requestedStatus = String(req.query?.status || 'all');
    if (!['all', 'published', 'paused', 'pending_approval', 'failed', 'publishing', 'rejected'].includes(requestedStatus)) return res.status(400).json({ error: 'Invalid ad status filter.' });
    const campaignLimit = Math.max(1, Math.min(30, Number(req.query?.limit) || 30));
    let campaignQuery = supabase
      .from('meta_ad_campaigns')
      .select('*', { count: 'exact' })
      .eq('user_id', req.user.id);
    if (selectedConnectionId) campaignQuery = campaignQuery.eq('connection_id', selectedConnectionId);
    if (req.query?.ad_account_id) campaignQuery = campaignQuery.eq('ad_account_id', String(req.query.ad_account_id));
    if (req.query?.page_id) campaignQuery = campaignQuery.eq('page_id', String(req.query.page_id));
    if (requestedStatus !== 'all') campaignQuery = campaignQuery.eq('status', requestedStatus);
    // Text filtering is deliberately literal and local; fetch a counted bounded source first.
    const search = String(req.query?.query || '').trim().toLowerCase();
    const { data: campaigns, count: campaignCount, error: campErr } = await campaignQuery
      .order('created_at', { ascending: false }).limit(search ? 1000 : campaignLimit);
    if (campErr) {
      return res.status(500).json({ error: 'Could not load Meta Ad campaigns.' });
    }

    let adAccounts = [];
    let pages = [];
    let assetError = '';
    let assetWarnings = [];
    if (activeConn && !activeConn.encrypted_tokens) assetError = 'Meta Ads token is missing. Reconnect the selected connection.';
    if (activeConn?.encrypted_tokens) {
      try {
        const tokens = decryptJson(activeConn.encrypted_tokens);
        if (tokens?.access_token) {
          const assets = await fetchMetaAdAssets(tokens.access_token);
          adAccounts = assets.adAccounts;
          pages = assets.pages;
          if (assets.assetErrors?.length) assetError = assets.assetErrors.join('; ');
          assetWarnings = assets.assetWarnings || [];
        } else assetError = 'Meta Ads token is missing. Reconnect the selected connection.';
      } catch (e) {
        assetError = e?.message || 'Could not load Meta Ad Accounts. Reconnect Meta Ads.';
      }
    }

    const filteredCampaigns = (campaigns || []).filter((row) => !search || [row.primary_text, row.headline, row.ad_account_name, row.page_name, row.id, row.meta_campaign_id].some((value) => String(value || '').toLowerCase().includes(search)));
    if (req.query?.ad_account_id && !adAccounts.some((account) => account.id === req.query.ad_account_id)) return res.status(403).json({ error: 'Ad Account is not available to the selected Meta connection.' });
    if (req.query?.page_id && !pages.some((page) => page.id === req.query.page_id)) return res.status(403).json({ error: 'Page is not available to the selected Meta connection.' });
    const searchComplete = !search || (campaignCount !== null && campaignCount <= (campaigns || []).length);
    res.json({
      connected: Boolean(activeConn),
      selected_connection_id: activeConn?.id || null,
      connections: (conns || []).map((c) => ({
        id: c.id,
        meta_user_id: c.meta_user_id,
        account_name: c.account_name,
        updated_at: c.updated_at,
      })),
      ad_accounts: adAccounts,
      pages,
      campaigns: filteredCampaigns.slice(0, campaignLimit).map(safeMetaAdDetail),
      campaigns_total: search ? (searchComplete ? filteredCampaigns.length : null) : campaignCount,
      campaigns_returned: Math.min(filteredCampaigns.length, campaignLimit),
      campaigns_truncated: !searchComplete || (search ? filteredCampaigns.length : campaignCount) > campaignLimit,
      assets_incomplete: Boolean(assetError || assetWarnings.length),
      asset_warnings: [...assetWarnings, ...(assetError ? [assetError] : [])],
      asset_error: assetError || null,
      meta_ads_ready: Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET && process.env.META_REDIRECT_URI),
    });
  } catch (e) {
    res.status(500).json({ error: e?.message || 'Could not load Meta Ad Automation.' });
  }
});

app.post('/api/automations/meta-ads/prepare', requireUser, strictBurstLimit, upload.single('media'), async (req, res) => {
  const tempPath = req.file?.path || null;
  let uploadedStoragePath = null;
  let savedCampaignRow = false;
  try {
    const conn = await getLatestMetaAdConnection(req.user.id, req.body?.connection_id || null);
    if (!conn?.encrypted_tokens) {
      return res.status(400).json({ error: 'Connect Meta Ads first so Driftpost can read your Ad Account and targeting data.' });
    }
    const tokens = decryptJson(conn.encrypted_tokens);
    const userToken = String(tokens?.access_token || '').trim();
    if (!userToken) {
      return res.status(400).json({ error: 'Meta Ads token is missing. Please reconnect Meta Ads.' });
    }

    const existingVideoUrl = String(req.body?.existing_video_url || '').trim();
    if (!req.file && !existingVideoUrl) {
      return res.status(400).json({ error: 'Upload an image/video/Reel OR paste an existing Instagram/Facebook video link.' });
    }
    const mimeType = req.file ? String(req.file.mimetype || '').toLowerCase() : 'video/mp4';
    const isVideo = existingVideoUrl ? true : mimeType.startsWith('video/');
    const isImage = !existingVideoUrl && mimeType.startsWith('image/');
    if (!isVideo && !isImage) {
      return res.status(400).json({ error: 'Only image or video files are supported for Meta Ads.' });
    }

    const objective = String(req.body?.objective || 'OUTCOME_ENGAGEMENT').trim().toUpperCase();
    if (!ALLOWED_OBJECTIVES.includes(objective)) {
      return res.status(400).json({ error: 'Select a valid campaign goal: Engagement, Awareness, or Leads.' });
    }

    let conversationPlatform = String(req.body?.conversation_platform || '').trim().toLowerCase();
    if (objective === 'OUTCOME_AWARENESS') {
      conversationPlatform = 'none';
    } else if (objective === 'OUTCOME_LEADS') {
      if (!['lead_form', 'whatsapp', 'instagram'].includes(conversationPlatform)) {
        conversationPlatform = 'lead_form';
      }
    } else if (!['whatsapp', 'instagram'].includes(conversationPlatform)) {
      return res.status(400).json({ error: 'Select a conversation destination: WhatsApp or Instagram.' });
    }
    if (!CONVERSATION_PLATFORMS.includes(conversationPlatform)) {
      return res.status(400).json({ error: 'Invalid destination for this campaign goal.' });
    }

    const adAccountId = String(req.body?.ad_account_id || '').trim();
    const pageId = String(req.body?.page_id || '').trim();
    const whatsappNumber = String(req.body?.whatsapp_number || '').trim();

    if (!adAccountId) return res.status(400).json({ error: 'Select a Meta Ad Account.' });
    if (!pageId) return res.status(400).json({ error: 'Select a Facebook Page for the ad identity.' });
    const verifiedAssets = await fetchMetaAdAssets(userToken);
    const verifiedAdAccount = verifiedAssets.adAccounts.find((account) => account.id === adAccountId);
    if (!verifiedAdAccount) {
      return res.status(403).json({ error: 'That Ad Account is not available to the connected Meta account. Refresh the account list and choose an accessible account.' });
    }
    try {
      requireSelectedMetaAdAccount(verifiedAssets.adAccounts, adAccountId);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const verifiedPage = verifiedAssets.pages.find((page) => page.id === pageId);
    if (!verifiedPage) {
      return res.status(403).json({ error: 'That Facebook Page is not available to the connected Meta account. Refresh the Page list and choose an accessible Page.' });
    }
    const adAccountName = verifiedAdAccount.name;
    const currency = String(verifiedAdAccount.currency || 'INR').trim().toUpperCase().slice(0, 8);
    const pageName = verifiedPage.name;
    const instagramActorId = verifiedPage.instagram_actor_id;
    if (conversationPlatform === 'instagram' && !instagramActorId) {
      return res.status(400).json({ error: 'The selected Facebook Page does not have a linked Instagram Business account. Pick a Page linked to Instagram or switch destination to WhatsApp.' });
    }

    const requestedParentCampaignId = String(req.body?.create_adset_under_campaign || '').trim();
    let parentCampaign = null;
    if (requestedParentCampaignId) {
      const liveCampaigns = await fetchMetaCampaigns({ adAccountId, userToken });
      parentCampaign = liveCampaigns.find((campaign) => campaign.id === requestedParentCampaignId) || null;
      if (!parentCampaign) {
        return res.status(400).json({ error: 'The selected parent campaign was not found in this verified Ad Account. Refresh campaigns and choose the exact campaign again.' });
      }
      if (parentCampaign.objective !== objective) {
        return res.status(400).json({ error: `This campaign uses the ${parentCampaign.objective} objective. Select that same objective before creating its new AdSet.` });
      }
      if (['DELETED', 'ARCHIVED'].includes(parentCampaign.status)) {
        return res.status(400).json({ error: 'A new AdSet cannot be added to an archived or deleted campaign.' });
      }
    }

    const suppliedLocationQuery = String(req.body?.location || '').trim();
    if (!suppliedLocationQuery && req.body?.locations == null) {
      return res.status(400).json({ error: 'Enter a target location (city, state, or country).' });
    }
    let requestedLocations = [];
    try {
      requestedLocations = normalizeMetaAdLocations(req.body?.locations);
    } catch (error) {
      return res.status(400).json({ error: error.message || 'Audience locations are invalid.' });
    }
    if (req.body?.locations != null && !requestedLocations.length) {
      return res.status(400).json({ error: 'Add at least one audience location on the map.' });
    }
    const locationQuery = suppliedLocationQuery || requestedLocations.map((item) => item.label).join('; ').slice(0, 1600);
    const locationSearchQuery = requestedLocations[0]?.label || locationQuery;
    const applyRequestedLocations = (resolved) => {
      if (!requestedLocations.length) return resolved;
      return {
        ...resolved,
        display_name: requestedLocations.map((item) => `${item.label} Â· ${item.radius_km} km`).join(' / '),
        country_code: requestedLocations.find((item) => item.country_code)?.country_code || resolved.country_code,
        locations: requestedLocations,
        geo_locations: toMetaCustomGeoLocations(requestedLocations),
      };
    };

    const campaignBudgetManaged = Boolean(parentCampaign?.daily_budget || parentCampaign?.lifetime_budget);
    const budgetType = parentCampaign?.lifetime_budget ? 'lifetime' : 'daily';
    let budgetAmount;
    try {
      budgetAmount = campaignBudgetManaged
        ? fromMinorBudget(parentCampaign?.daily_budget || parentCampaign?.lifetime_budget, currency)
        : validateMetaAdBudget(req.body?.budget_amount, verifiedAdAccount);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const startTime = new Date(String(req.body?.start_time || ''));
    const endTime = new Date(String(req.body?.end_time || ''));
    if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime())) {
      return res.status(400).json({ error: 'Provide valid start and end dates/times.' });
    }
    if (endTime.getTime() <= startTime.getTime() + 60 * 60 * 1000) {
      return res.status(400).json({ error: 'End time must be at least 1 hour after start time.' });
    }
    if (endTime.getTime() <= Date.now() + 15 * 60 * 1000) {
      return res.status(400).json({ error: 'End time must be in the future.' });
    }

    const userBrief = String(req.body?.ad_note || '').trim().slice(0, 800);

    let storagePath = '';
    let mediaAnalysis = null;
    let locationResolved = null;
    let finalMediaType = isVideo ? 'video' : 'image';
    let finalFilename = String(req.file?.originalname || '').slice(0, 180);

    if (existingVideoUrl) {
      // Zero-download path: resolve existing Instagram Reel/Post or Facebook Reel/Video directly via Graph API
      const [resolvedPost, geo] = await Promise.all([
        resolveExistingMetaVideoLink({
          url: existingVideoUrl,
          pageId,
          instagramActorId,
          userToken, partnershipAdCode: String(req.body?.partnership_ad_code || ''),
        }),
          resolveMetaGeoLocation(locationSearchQuery, userToken),
      ]);
      locationResolved = applyRequestedLocations(geo);
      if (!requestedLocations.length && !geo.matched) {
        return res.status(400).json({ error: `Meta could not verify â€œ${locationQuery}â€ as a specific audience location. Choose a location from the map instead of targeting a broader country.` });
      }
      finalMediaType = resolvedPost.media_type === 'image' ? 'image' : 'video';
      storagePath = `external:${resolvedPost.kind}:${resolvedPost.id}`;
      finalFilename = resolvedPost.permalink.slice(0, 180);
      mediaAnalysis = await analyzeExistingMetaPost({
        resolvedPost,
        locationQuery,
        objective,
        conversationPlatform,
        pageName,
        userBrief,
      });
    } else {
      // 1. Store uploaded media in private Supabase Storage so it survives until user approval
      const ext = path.extname(req.file.originalname || '').toLowerCase() || (isVideo ? '.mp4' : '.jpg');
      storagePath = `${req.user.id}/meta-ads/${crypto.randomUUID()}${ext}`;
      const fileBuf = await fs.readFile(tempPath);
      const { error: uploadErr } = await supabase.storage.from(BUCKET).upload(storagePath, fileBuf, {
        contentType: mimeType,
        upsert: false,
      });
      if (uploadErr) {
        return res.status(502).json({ error: 'Could not store ad media for review. Please retry.' });
      }
      uploadedStoragePath = storagePath;

      // 2. Analyze media + resolve Meta geo-location in parallel
      [mediaAnalysis, locationResolved] = await Promise.all([
        analyzeAdMedia({
          filePath: tempPath,
          mediaType: isVideo ? 'video' : 'image',
          mimeType,
          originalName: req.file.originalname,
          locationQuery,
          objective,
          conversationPlatform,
          pageName,
          userBrief,
        }),
        resolveMetaGeoLocation(locationSearchQuery, userToken),
      ]);
      locationResolved = applyRequestedLocations(locationResolved);
      if (!requestedLocations.length && !locationResolved.matched) {
        return res.status(400).json({ error: `Meta could not verify â€œ${locationQuery}â€ as a specific audience location. Choose a location from the map instead of targeting a broader country.` });
      }
    }

    if (!mediaAnalysis || typeof mediaAnalysis !== 'object' || !locationResolved) {
      return res.status(502).json({ error: 'Could not complete Meta ad analysis. Please retry or choose the audience location on the map.' });
    }

    // 3. Search Meta Ad Library + resolve real Meta Interest IDs in parallel
    const [adLibraryInsights, resolvedInterests] = await Promise.all([
      searchMetaAdLibrary({
        searchTerms: mediaAnalysis.ad_library_search_terms,
        countryCode: locationResolved.country_code,
        userToken,
      }),
      resolveMetaInterests(
        mediaAnalysis.interest_keywords,
        userToken,
        [mediaAnalysis.niche, mediaAnalysis.product_or_service]
      ),
    ]);

    // 4. Generate Primary Text, Headline, Pre-filled Message / Lead Form Question
    const copy = await generateEngagementAdCopy({
      mediaAnalysis,
      adLibraryInsights,
      objective,
      conversationPlatform,
      locationDisplay: locationResolved.display_name,
      pageName,
    });

    const placements = conversationPlatform === 'instagram'
      ? ['instagram', 'reels']
      : [...DEFAULT_PLACEMENTS];

    const targeting = {
      age_min: mediaAnalysis.recommended_age_min,
      age_max: mediaAnalysis.recommended_age_max,
      genders: mediaAnalysis.recommended_genders,
      interests: resolvedInterests,
      placements,
      optimization_goal: objective === 'OUTCOME_AWARENESS' ? 'REACH' : (objective === 'OUTCOME_LEADS' && conversationPlatform === 'lead_form') ? 'LEAD_GENERATION' : 'CONVERSATIONS',
      budget_level: 'adset',
      lead_form_question: copy.lead_form_question || '',
      locations: requestedLocations,
      rationale: copy.targeting_rationale,
    };

    // 5. Save as pending_approval (NEVER publishes until explicit user approval!)
    const { data: saved, error: saveErr } = await supabase
      .from('meta_ad_campaigns')
      .insert({
        user_id: req.user.id,
        connection_id: conn.id,
        ad_account_id: adAccountId,
        ad_account_name: adAccountName,
        currency,
        page_id: pageId,
        page_name: pageName,
        instagram_actor_id: instagramActorId || null,
        whatsapp_number: whatsappNumber || null,
        objective,
        conversation_platform: conversationPlatform,
        status: 'pending_approval',
        media_type: finalMediaType,
        media_storage_path: storagePath,
        media_filename: finalFilename,
        media_mime: mimeType,
        location_query: locationQuery,
        location_resolved: locationResolved,
        budget_type: budgetType,
        budget_amount: budgetAmount,
        start_time: startTime.toISOString(),
        end_time: endTime.toISOString(),
        media_analysis: {
          ...mediaAnalysis,
          ...(parentCampaign ? {
            create_adset_under_existing_campaign: true,
            campaign_budget_managed: campaignBudgetManaged,
            parent_campaign_name: parentCampaign.name,
            parent_campaign_status: parentCampaign.status,
          } : {}),
        },
        ad_library_insights: adLibraryInsights,
        targeting,
        meta_campaign_id: parentCampaign?.id || null,
        primary_text: copy.primary_text,
        headline: copy.headline,
        prefilled_message: copy.prefilled_message,
        ice_breakers: copy.ice_breakers,
        launch_status: 'ACTIVE',
      })
      .select('*')
      .single();

    if (saveErr || !saved) {
      await supabase.storage.from(BUCKET).remove([storagePath]).catch(() => {});
      uploadedStoragePath = null;
      return res.status(500).json({ error: saveErr?.message || 'Could not save ad draft for approval.' });
    }
    savedCampaignRow = true;

    res.json({ campaign: saved });
  } catch (e) {
    if (uploadedStoragePath && !savedCampaignRow) {
      await supabase.storage.from(BUCKET).remove([uploadedStoragePath]).catch(() => {});
    }
    res.status(400).json({ error: e?.message || 'Could not analyze media and prepare Meta Ad.' });
  } finally {
    if (tempPath) await fs.unlink(tempPath).catch(() => {});
  }
});

app.post('/api/automations/meta-ads/:id/approve', requireUser, strictBurstLimit, async (req, res) => {
  const campaignRowId = String(req.params.id || '').trim();
  if (!campaignRowId) return res.status(400).json({ error: 'Missing campaign ID.' });

  let tempVideoPath = null;
  try {
    const { data: existing, error: fetchErr } = await supabase
      .from('meta_ad_campaigns')
      .select('*')
      .eq('id', campaignRowId)
      .eq('user_id', req.user.id)
      .single();
    if (fetchErr || !existing) return res.status(404).json({ error: 'Ad draft not found.' });
    try {
      assertMetaAdDraftVersion(req.body?.draft_version, existing);
    } catch (error) {
      return res.status(409).json({ error: error.message });
    }
    if (existing.status === 'publishing') {
      return res.status(409).json({ error: 'This ad is already being published to Meta.' });
    }
    if (existing.status === 'published') {
      return res.status(409).json({ error: 'This ad has already been published to Meta.' });
    }
    if (!['pending_approval', 'failed'].includes(existing.status)) {
      return res.status(400).json({ error: `Cannot approve an ad with status "${existing.status}".` });
    }
    const requestedReview = {};
    for (const key of ['primary_text', 'headline', 'prefilled_message', 'age_min', 'age_max', 'genders', 'interests', 'placements', 'lead_form_question', 'launch_status']) {
      if (req.body?.[key] !== undefined) requestedReview[key] = req.body[key];
    }
    try {
      req.body ||= {};
      Object.assign(req.body, normalizeMetaAdReviewChanges(requestedReview, existing));
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const conn = await getLatestMetaAdConnection(req.user.id, existing.connection_id || null);
    if (!conn?.encrypted_tokens) {
      return res.status(400).json({ error: 'Reconnect Meta Ads before publishing.' });
    }
    const userToken = String(decryptJson(conn.encrypted_tokens)?.access_token || '').trim();
    if (!userToken) return res.status(400).json({ error: 'Meta Ads token missing. Reconnect Meta Ads.' });

    // Apply user's final approval edits cleanly
    const requestedAdAccountId = String(req.body?.ad_account_id ?? existing.ad_account_id ?? '').trim();
    const isExistingAdsetDraft = Boolean(
      existing.meta_adset_id
      && (existing.parent_campaign_row_id || existing.media_analysis?.use_existing_adset)
    );
    const isNewAdsetInExistingCampaign = Boolean(existing.meta_campaign_id && existing.media_analysis?.create_adset_under_existing_campaign);
    if (isExistingAdsetDraft || isNewAdsetInExistingCampaign) {
      const storedAccountId = String(existing.ad_account_id || '').replace(/^act_/, '');
      const requestedAccountId = requestedAdAccountId.replace(/^act_/, '');
      if (!storedAccountId || requestedAccountId !== storedAccountId) {
        return res.status(400).json({ error: 'An ad under an existing Meta campaign or AdSet must stay in its original Ad Account.' });
      }
    }
    const approvedAssets = await fetchMetaAdAssets(userToken);
    const verifiedAdAccount = approvedAssets.adAccounts.find((account) => account.id === requestedAdAccountId);
    if (!verifiedAdAccount) {
      return res.status(403).json({ error: 'The selected Ad Account is not accessible through this Meta connection. Choose one of the available accounts and retry.' });
    }
    try {
      requireSelectedMetaAdAccount(approvedAssets.adAccounts, requestedAdAccountId);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    if (existing.page_id && !approvedAssets.pages.some((page) => page.id === existing.page_id)) {
      return res.status(403).json({ error: 'The Facebook Page saved on this draft is no longer available to the connected Meta account. Reconnect Meta and prepare the ad again.' });
    }
    if (isExistingAdsetDraft) {
      const adsets = await fetchMetaAdsets({ adAccountId: verifiedAdAccount.id, userToken });
      try {
        const verifiedAdset = requireSelectedMetaAdset(adsets, existing.meta_adset_id, existing.meta_campaign_id || '');
        if (verifiedAdset.page_id && verifiedAdset.page_id !== existing.page_id) {
          return res.status(403).json({ error: 'The saved Facebook Page does not match the selected AdSet identity. Prepare this ad again from the AdSet list.' });
        }
      } catch (error) {
        return res.status(403).json({ error: error.message });
      }
    }
    const nextAdAccountId = verifiedAdAccount.id;
    const nextAdAccountName = verifiedAdAccount.name;
    const nextCurrency = String(verifiedAdAccount.currency || existing.currency || 'INR').trim().toUpperCase().slice(0, 8);
    const nextPrimaryText = String(req.body?.primary_text ?? existing.primary_text ?? '').trim().slice(0, 600);
    const nextHeadline = String(req.body?.headline ?? existing.headline ?? '').trim().slice(0, 80);
    const nextPrefilled = String(req.body?.prefilled_message ?? existing.prefilled_message ?? '').trim().slice(0, 300);
    const nextLaunchStatus = (req.body?.launch_status ?? existing.launch_status) === 'PAUSED' ? 'PAUSED' : 'ACTIVE';
    let nextBudget = Number(existing.budget_amount);
    if (!nextPrimaryText) return res.status(400).json({ error: 'Primary text cannot be empty.' });
    if (!nextHeadline) return res.status(400).json({ error: 'Headline cannot be empty.' });
    if (existing.objective !== 'OUTCOME_AWARENESS' && !nextPrefilled) {
      return res.status(400).json({ error: existing.conversation_platform === 'lead_form' ? 'Lead form intro cannot be empty.' : 'Default pre-filled message cannot be empty.' });
    }
    if (!isExistingAdsetDraft) {
      try {
        nextBudget = validateMetaAdBudget(
          req.body?.budget_amount !== undefined ? req.body.budget_amount : nextBudget,
          verifiedAdAccount
        );
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
    }

    const existingTargeting = existing.targeting || {};
    const nextAgeMin = Math.max(18, Math.min(60, Number(req.body?.age_min ?? existingTargeting.age_min) || 21));
    const nextAgeMax = Math.max(nextAgeMin, Math.min(65, Number(req.body?.age_max ?? existingTargeting.age_max) || 55));
    const rawGender = String(req.body?.genders ?? existingTargeting.genders ?? 'all').toLowerCase();
    const nextGenders = ['all', 'male', 'female'].includes(rawGender) ? rawGender : 'all';
    const nextInterests = Array.isArray(req.body?.interests)
      ? req.body.interests.filter((i) => i?.id && i?.name).slice(0, 10)
      : (Array.isArray(existingTargeting.interests) ? existingTargeting.interests : []);
    const nextPlacements = Array.isArray(req.body?.placements) && req.body.placements.length
      ? req.body.placements.map((p) => String(p).toLowerCase()).filter((p) => ['facebook', 'instagram', 'reels'].includes(p))
      : (Array.isArray(existingTargeting.placements) ? existingTargeting.placements : DEFAULT_PLACEMENTS);

    const nextTargeting = {
      ...existingTargeting,
      age_min: nextAgeMin,
      age_max: nextAgeMax,
      genders: nextGenders,
      interests: nextInterests,
      placements: nextPlacements.length ? nextPlacements : DEFAULT_PLACEMENTS,
      ...(req.body?.lead_form_question !== undefined
        ? { lead_form_question: String(req.body.lead_form_question || '').trim().slice(0, 140) }
        : {}),
    };

    // Atomic idempotency lock: pending_approval/failed -> publishing
    const { data: locked, error: lockErr } = await supabase
      .from('meta_ad_campaigns')
      .update({
        status: 'publishing',
        ad_account_id: nextAdAccountId || existing.ad_account_id,
        ad_account_name: nextAdAccountName || existing.ad_account_name,
        currency: nextCurrency || existing.currency,
        primary_text: nextPrimaryText,
        headline: nextHeadline,
        prefilled_message: nextPrefilled,
        budget_amount: nextBudget,
        targeting: nextTargeting,
        launch_status: nextLaunchStatus,
        approved_at: new Date().toISOString(),
        error_message: null,
      })
      .eq('id', campaignRowId)
      .eq('user_id', req.user.id)
      .in('status', ['pending_approval', 'failed'])
      .eq('updated_at', existing.updated_at)
      .select('*')
      .single();

    if (lockErr || !locked) {
      return res.status(409).json({ error: 'Could not lock ad draft for publishing. Please refresh.' });
    }

    try {
      const isExternalExisting = String(locked.media_storage_path || '').startsWith('external:');
      let mediaBuffer = null;
      let thumbnailBuffer = null;

      if (!isExternalExisting) {
        // Download stored media from Supabase Storage
        const { data: blob, error: dlErr } = await supabase.storage.from(BUCKET).download(locked.media_storage_path);
        if (dlErr || !blob) {
          throw new Error('Stored ad media could not be retrieved. Please re-upload and prepare again.');
        }
        mediaBuffer = Buffer.from(await blob.arrayBuffer());

        if (locked.media_type === 'video') {
          tempVideoPath = path.join(os.tmpdir(), `driftpost-adpub-${crypto.randomUUID()}.mp4`);
          await fs.writeFile(tempVideoPath, mediaBuffer);
          thumbnailBuffer = await extractVideoThumbnailBuffer(tempVideoPath).catch(() => null);
        }
      }

      const published = await publishWithFundingCascade({
        row: locked,
        userToken,
        mediaBuffer,
        thumbnailBuffer,
      });

      const finalStatus = published.launch_status === 'PAUSED' ? 'paused' : 'published';
      const { data: updated, error: publishSaveError } = await supabase
        .from('meta_ad_campaigns')
        .update({
          status: finalStatus,
          ad_account_id: published.ad_account_id || locked.ad_account_id,
          ad_account_name: published.ad_account_name || locked.ad_account_name,
          currency: published.currency || locked.currency,
          meta_campaign_id: published.meta_campaign_id,
          meta_adset_id: published.meta_adset_id,
          meta_creative_id: published.meta_creative_id,
          meta_ad_id: published.meta_ad_id,
          meta_media_ref: published.meta_media_ref,
          published_at: new Date().toISOString(),
          error_message: null,
        })
        .eq('id', campaignRowId)
        .select('*')
        .single();

      if (publishSaveError || !updated) {
        console.error('[meta-ads] Meta accepted ad but Driftpost could not save publish confirmation:', campaignRowId, publishSaveError?.message || 'No updated row returned');
        return res.status(502).json({
          error: `Meta accepted this ad (Campaign ID: ${published.meta_campaign_id || 'unknown'}), but Driftpost could not save its confirmation. Do not retry publishing; refresh Ads Manager and contact support to reconcile this draft.`,
        });
      }
      res.json({ campaign: updated });
    } catch (metaErr) {
      const msg = String(metaErr?.message || 'Meta Marketing API rejected this ad.').slice(0, 600);
      await supabase
        .from('meta_ad_campaigns')
        .update({ status: 'failed', error_message: msg })
        .eq('id', campaignRowId);
      res.status(502).json({ error: msg });
    }
  } catch (e) {
    res.status(500).json({ error: e?.message || 'Could not publish Meta Ad.' });
  } finally {
    if (tempVideoPath) await fs.unlink(tempVideoPath).catch(() => {});
  }
});

app.post('/api/automations/meta-ads/:id/reject', requireUser, strictBurstLimit, async (req, res) => {
  const id = String(req.params.id || '').trim();
  const { data: row } = await supabase
    .from('meta_ad_campaigns')
    .select('id, status, media_storage_path')
    .eq('id', id)
    .eq('user_id', req.user.id)
    .single();
  if (!row) return res.status(404).json({ error: 'Ad draft not found.' });
  if (row.status === 'published' || row.status === 'publishing') {
    return res.status(400).json({ error: 'Cannot reject an already published ad.' });
  }
  const { data: rejected, error: rejectError } = await supabase
    .from('meta_ad_campaigns')
    .update({ status: 'rejected' })
    .eq('id', id)
    .eq('user_id', req.user.id)
    .in('status', ['pending_approval', 'failed'])
    .select('id')
    .maybeSingle();
  if (rejectError) return res.status(500).json({ error: 'Could not discard this Meta ad draft.' });
  if (!rejected) return res.status(409).json({ error: 'This ad changed state while you were discarding it. Refresh and try again.' });
  if (row.media_storage_path && !String(row.media_storage_path).startsWith('external:')) {
    await supabase.storage.from(BUCKET).remove([row.media_storage_path]).catch(() => {});
  }
  res.json({ ok: true, id, campaign_id: id, status: 'rejected' });
});

app.post('/api/automations/meta-ads/:id/pause', requireUser, strictBurstLimit, async (req, res) => {
  const id = String(req.params.id || '').trim();
  try {
    const { data: row } = await supabase
      .from('meta_ad_campaigns')
      .select('*')
      .eq('id', id)
      .eq('user_id', req.user.id)
      .single();
    if (!row || !row.meta_campaign_id) {
      return res.status(404).json({ error: 'Published Meta campaign not found.' });
    }
    const conn = await getLatestMetaAdConnection(req.user.id, row.connection_id || null);
    const userToken = conn?.encrypted_tokens ? String(decryptJson(conn.encrypted_tokens)?.access_token || '') : '';
    if (!userToken) return res.status(400).json({ error: 'Reconnect Meta Ads to pause this campaign.' });

    await pauseMetaAdCampaign({ metaCampaignId: row.meta_campaign_id, userToken });
    const { data: updated } = await supabase
      .from('meta_ad_campaigns')
      .update({ status: 'paused', launch_status: 'PAUSED' })
      .eq('id', id)
      .select('*')
      .single();
    res.json({ campaign: updated });
  } catch (e) {
    res.status(502).json({ error: e?.message || 'Could not pause campaign on Meta.' });
  }
});

app.patch('/api/automations/meta-ads/:id', requireUser, strictBurstLimit, async (req, res) => {
  const id = String(req.params.id || '').trim();
  try {
    const { data: row, error: rowError } = await supabase
      .from('meta_ad_campaigns')
      .select('*')
      .eq('id', id)
      .eq('user_id', req.user.id)
      .maybeSingle();
    if (rowError) throw rowError;
    if (!row || !['published', 'paused'].includes(row.status)) {
      return res.status(404).json({ error: 'Published Meta ad not found.' });
    }
    try {
      assertMetaAdDraftVersion(req.body?.draft_version, row);
    } catch (error) {
      return res.status(409).json({ error: error.message });
    }
    const requested = req.body && typeof req.body === 'object' ? req.body : {};
    const updates = {};
    const dbUpdates = {};

    if (requested.daily_budget !== undefined) {
      const amount = Number(requested.daily_budget);
      if (!Number.isFinite(amount) || amount < 1 || amount > 1_000_000) {
        return res.status(400).json({ error: 'Daily budget must be between 1 and 1,000,000 in the campaign currency.' });
      }
      updates.daily_budget = amount;
      dbUpdates.budget_amount = amount;
    }
    if (requested.end_time !== undefined) {
      const endTime = new Date(String(requested.end_time));
      if (Number.isNaN(endTime.getTime()) || endTime.getTime() <= Date.now() + 15 * 60 * 1000) {
        return res.status(400).json({ error: 'The new end time must be at least 15 minutes in the future.' });
      }
      updates.end_time = endTime.toISOString();
      dbUpdates.end_time = endTime.toISOString();
    }
    if (requested.status !== undefined) {
      const status = String(requested.status).trim().toLowerCase();
      if (!['active', 'paused'].includes(status)) return res.status(400).json({ error: 'Choose active or paused for campaign status.' });
      updates.status = status;
      dbUpdates.status = status === 'paused' ? 'paused' : 'published';
      dbUpdates.launch_status = status.toUpperCase();
    }
    if (requested.name !== undefined) {
      const name = String(requested.name || '').trim().slice(0, 180);
      if (!name) return res.status(400).json({ error: 'Campaign name cannot be empty.' });
      updates.name = name;
    }
    const targeting = {};
    if (requested.age_min !== undefined || requested.age_max !== undefined) {
      const ageMin = Number(requested.age_min ?? row.targeting?.age_min ?? 21);
      const ageMax = Number(requested.age_max ?? row.targeting?.age_max ?? 55);
      if (!Number.isInteger(ageMin) || !Number.isInteger(ageMax) || ageMin < 18 || ageMax > 65 || ageMin > ageMax) {
        return res.status(400).json({ error: 'Choose an age range between 18 and 65, with minimum no greater than maximum.' });
      }
      targeting.age_min = ageMin;
      targeting.age_max = ageMax;
    }
    if (requested.genders !== undefined) {
      const genders = String(requested.genders || '').toLowerCase();
      if (!['all', 'male', 'female'].includes(genders)) return res.status(400).json({ error: 'Choose all, male, or female for gender targeting.' });
      targeting.genders = genders;
    }
    if (Object.keys(targeting).length) {
      updates.targeting = targeting;
      dbUpdates.targeting = { ...(row.targeting || {}), ...targeting };
    }
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Choose at least one campaign setting to update.' });

    const conn = await getLatestMetaAdConnection(req.user.id, row.connection_id || null);
    const userToken = conn?.encrypted_tokens ? String(decryptJson(conn.encrypted_tokens)?.access_token || '').trim() : '';
    if (!userToken) return res.status(400).json({ error: 'Reconnect Meta Ads to edit this campaign.' });
    if (updates.daily_budget !== undefined) {
      const assets = await fetchMetaAdAssets(userToken);
      try {
        const account = requireSelectedMetaAdAccount(assets.adAccounts, row.ad_account_id);
        updates.daily_budget = validateMetaAdBudget(updates.daily_budget, account);
        dbUpdates.budget_amount = updates.daily_budget;
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
    }
    const metaResult = await updatePublishedMetaAd({ row, userToken, updates });
    const { data: updated, error: saveError } = await supabase
      .from('meta_ad_campaigns')
      .update({ ...dbUpdates, error_message: null })
      .eq('id', id)
      .eq('user_id', req.user.id)
      .select('*')
      .single();
    if (saveError) throw saveError;
    res.json({ campaign: updated, meta: metaResult });
  } catch (error) {
    res.status(502).json({ error: String(error?.message || 'Could not update this Meta campaign.').slice(0, 500) });
  }
});

app.get('/api/automations/meta-ads/campaigns', requireUser, burstLimit, async (req, res) => {
  try {
    const adAccountId = String(req.query?.ad_account_id || '').trim();
    if (!adAccountId) return res.status(400).json({ error: 'Select an ad account first.' });
    const { userToken, conn } = await getMetaAdReadContext(req, { accountId: adAccountId });
    const campaigns = await fetchMetaCampaigns({ adAccountId, userToken });
    res.json({ campaigns, total: campaigns.length, connection_id: conn.id, truncated: false });
  } catch (e) {
    res.status(e.status || 502).json({ error: e?.message || 'Could not load existing Meta campaigns.' });
  }
});

app.get('/api/automations/meta-ads/adsets', requireUser, burstLimit, async (req, res) => {
  try {
    const adAccountId = String(req.query?.ad_account_id || '').trim();
    if (!adAccountId) return res.status(400).json({ error: 'Select an ad account first.' });
    const { userToken, conn } = await getMetaAdReadContext(req, { accountId: adAccountId });
    const allAdsets = await fetchMetaAdsets({ adAccountId, userToken });
    const campaignId = String(req.query?.campaign_id || '').trim();
    const adsets = allAdsets.filter((adset) => !campaignId || adset.campaign_id === campaignId);
    res.json({ adsets, total: adsets.length, connection_id: conn.id, truncated: false });
  } catch (e) {
    res.status(e.status || 502).json({ error: e?.message || 'Could not load existing Meta AdSets.' });
  }
});

app.post('/api/automations/meta-ads/prepare-in-adset', requireUser, strictBurstLimit, upload.single('media'), async (req, res) => {
  const tempPath = req.file?.path || null;
  let uploadedStoragePath = null;
  let savedRow = false;
  try {
    const conn = await getLatestMetaAdConnection(req.user.id, req.body?.connection_id || null);
    const userToken = conn?.encrypted_tokens ? String(decryptJson(conn.encrypted_tokens)?.access_token || '').trim() : '';
    if (!userToken) return res.status(400).json({ error: 'Reconnect Meta Ads first.' });

    const metaAdsetId = String(req.body?.meta_adset_id || '').trim();
    let metaAdsetName = String(req.body?.meta_adset_name || '').trim();
    let metaCampaignId = String(req.body?.meta_campaign_id || '').trim();
    const adAccountId = String(req.body?.ad_account_id || '').trim();
    let adAccountName = String(req.body?.ad_account_name || '').trim();
    let currency = String(req.body?.currency || 'INR').trim().toUpperCase().slice(0, 8);
    let pageId = String(req.body?.page_id || '').trim();
    let pageName = String(req.body?.page_name || '').trim();
    let instagramActorId = String(req.body?.instagram_actor_id || '').trim();
    let whatsappNumber = String(req.body?.whatsapp_number || '').trim();

    if (!metaAdsetId || !adAccountId) return res.status(400).json({ error: 'Select an existing Meta AdSet first.' });
    if (!pageId) return res.status(400).json({ error: 'Select the Facebook Page for this AdSet.' });

    const verifiedAssets = await fetchMetaAdAssets(userToken);
    const verifiedAdAccount = verifiedAssets.adAccounts.find((account) => account.id === adAccountId);
    if (!verifiedAdAccount) return res.status(403).json({ error: 'That Ad Account is not available to the connected Meta account.' });
    try {
      requireSelectedMetaAdAccount(verifiedAssets.adAccounts, adAccountId);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const verifiedAdsets = await fetchMetaAdsets({ adAccountId: verifiedAdAccount.id, userToken });
    let verifiedAdset;
    try {
      verifiedAdset = requireSelectedMetaAdset(verifiedAdsets, metaAdsetId, metaCampaignId);
    } catch (error) {
      return res.status(403).json({ error: error.message });
    }
    const selectedPageId = verifiedAdset.page_id || pageId;
    if (verifiedAdset.page_id && pageId !== verifiedAdset.page_id) {
      return res.status(400).json({ error: 'The selected Facebook Page does not match the Page identity configured on this AdSet.' });
    }
    const verifiedPage = verifiedAssets.pages.find((page) => page.id === selectedPageId);
    if (!verifiedPage) return res.status(403).json({ error: 'The Page identity for this AdSet is not available to the connected Meta account.' });

    // Treat browser-supplied account, campaign, AdSet, and Page metadata as
    // display hints only; persist authoritative values returned by Meta.
    metaAdsetName = verifiedAdset.name;
    metaCampaignId = verifiedAdset.campaign_id;
    adAccountName = verifiedAdAccount.name;
    currency = String(verifiedAdAccount.currency || 'INR').trim().toUpperCase().slice(0, 8);
    pageId = verifiedPage.id;
    pageName = verifiedPage.name;
    instagramActorId = verifiedPage.instagram_actor_id;
    whatsappNumber = verifiedAdset.whatsapp_number || verifiedPage.whatsapp_number || '';

    const rawObj = String(verifiedAdset.objective || 'OUTCOME_ENGAGEMENT').trim().toUpperCase();
    if (!ALLOWED_OBJECTIVES.includes(rawObj)) {
      return res.status(400).json({ error: `Adding an ad for the existing ${rawObj} objective is not supported.` });
    }
    const objective = rawObj;
    const rawDestType = String(verifiedAdset.destination_type || '').trim().toUpperCase();
    const conversationPlatform = objective === 'OUTCOME_AWARENESS'
      ? 'none'
      : rawDestType === 'ON_AD'
        ? 'lead_form'
        : rawDestType === 'INSTAGRAM_DIRECT'
          ? 'instagram'
          : 'whatsapp';

    const existingVideoUrl = String(req.body?.existing_video_url || '').trim();
    if (!req.file && !existingVideoUrl) {
      return res.status(400).json({ error: 'Upload new media OR paste an existing Instagram/Facebook video link.' });
    }
    const mimeType = req.file ? String(req.file.mimetype || '').toLowerCase() : 'video/mp4';
    const isVideo = existingVideoUrl ? true : mimeType.startsWith('video/');
    const isImage = !existingVideoUrl && mimeType.startsWith('image/');
    if (!isVideo && !isImage) return res.status(400).json({ error: 'Only image or video files are supported.' });

    const userBrief = String(req.body?.ad_note || '').trim().slice(0, 800);
    let storagePath = '';
    let mediaAnalysis = null;
    let finalMediaType = isVideo ? 'video' : 'image';
    let finalFilename = String(req.file?.originalname || '').slice(0, 180);

    if (existingVideoUrl) {
      const resolvedPost = await resolveExistingMetaVideoLink({
        url: existingVideoUrl,
        pageId,
        instagramActorId,
        userToken, partnershipAdCode: String(req.body?.partnership_ad_code || ''),
      });
      finalMediaType = resolvedPost.media_type === 'image' ? 'image' : 'video';
      storagePath = `external:${resolvedPost.kind}:${resolvedPost.id}`;
      finalFilename = resolvedPost.permalink.slice(0, 180);
      mediaAnalysis = await analyzeExistingMetaPost({
        resolvedPost,
        locationQuery: metaAdsetName || 'Existing AdSet audience',
        objective,
        conversationPlatform,
        pageName,
        userBrief,
      });
    } else {
      const ext = path.extname(req.file.originalname || '').toLowerCase() || (isVideo ? '.mp4' : '.jpg');
      storagePath = `${req.user.id}/meta-ads/${crypto.randomUUID()}${ext}`;
      const fileBuf = await fs.readFile(tempPath);
      const { error: uploadErr } = await supabase.storage.from(BUCKET).upload(storagePath, fileBuf, {
        contentType: mimeType,
        upsert: false,
      });
      if (uploadErr) return res.status(502).json({ error: 'Could not store new ad media. Please retry.' });
      uploadedStoragePath = storagePath;

      mediaAnalysis = await analyzeAdMedia({
        filePath: tempPath,
        mediaType: isVideo ? 'video' : 'image',
        mimeType,
        originalName: req.file.originalname,
        locationQuery: metaAdsetName || 'Existing AdSet audience',
        objective,
        conversationPlatform,
        pageName,
        userBrief,
      });
    }

    mediaAnalysis.use_existing_adset = true;
    mediaAnalysis.existing_adset_name = metaAdsetName;

    const adLibraryInsights = await searchMetaAdLibrary({
      searchTerms: mediaAnalysis.ad_library_search_terms,
      countryCode: 'IN',
      userToken,
    });

    const copy = await generateEngagementAdCopy({
      mediaAnalysis,
      adLibraryInsights,
      objective,
      conversationPlatform,
      locationDisplay: metaAdsetName || 'Existing AdSet audience',
      pageName,
    });

    const now = new Date();
    const weekLater = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const { data: saved, error: saveErr } = await supabase
      .from('meta_ad_campaigns')
      .insert({
        user_id: req.user.id,
        connection_id: conn.id,
        ad_account_id: adAccountId,
        ad_account_name: adAccountName,
        currency,
        page_id: pageId,
        page_name: pageName,
        instagram_actor_id: instagramActorId || null,
        whatsapp_number: whatsappNumber || null,
        objective,
        conversation_platform: conversationPlatform,
        status: 'pending_approval',
        media_type: finalMediaType,
        media_storage_path: storagePath,
        media_filename: finalFilename,
        media_mime: mimeType,
        location_query: metaAdsetName || `AdSet ${metaAdsetId}`,
        location_resolved: { display_name: `Inherited from AdSet: ${metaAdsetName || metaAdsetId}` },
        budget_type: 'daily',
        budget_amount: Number(req.body?.budget_amount) > 0 ? Number(req.body.budget_amount) : 100,
        start_time: now.toISOString(),
        end_time: weekLater.toISOString(),
        media_analysis: mediaAnalysis,
        ad_library_insights: adLibraryInsights,
        targeting: {
          inherited_adset: true,
          lead_form_question: copy.lead_form_question || '',
          rationale: copy.targeting_rationale,
        },
        primary_text: copy.primary_text,
        headline: copy.headline,
        prefilled_message: copy.prefilled_message,
        ice_breakers: copy.ice_breakers,
        meta_campaign_id: metaCampaignId || null,
        meta_adset_id: metaAdsetId,
        launch_status: 'ACTIVE',
      })
      .select('*')
      .single();

    if (saveErr || !saved) {
      if (uploadedStoragePath) await supabase.storage.from(BUCKET).remove([uploadedStoragePath]).catch(() => {});
      return res.status(500).json({ error: saveErr?.message || 'Could not save new ad draft.' });
    }
    savedRow = true;
    res.json({ campaign: saved });
  } catch (e) {
    if (uploadedStoragePath && !savedRow) {
      await supabase.storage.from(BUCKET).remove([uploadedStoragePath]).catch(() => {});
    }
    res.status(400).json({ error: e?.message || 'Could not prepare new Ad in selected AdSet.' });
  } finally {
    if (tempPath) await fs.unlink(tempPath).catch(() => {});
  }
});

app.post('/api/automations/meta-ads/:id/add-ad', requireUser, strictBurstLimit, upload.single('media'), async (req, res) => {
  const parentId = String(req.params.id || '').trim();
  const tempPath = req.file?.path || null;
  let uploadedStoragePath = null;
  let savedRow = false;
  try {
    const { data: parent, error: pErr } = await supabase
      .from('meta_ad_campaigns')
      .select('*')
      .eq('id', parentId)
      .eq('user_id', req.user.id)
      .single();
    if (pErr || !parent || !parent.meta_adset_id) {
      return res.status(404).json({ error: 'Parent published AdSet not found. Publish a campaign first before adding ads to its AdSet.' });
    }

    const conn = await getLatestMetaAdConnection(req.user.id, parent.connection_id || null);
    const userToken = conn?.encrypted_tokens ? String(decryptJson(conn.encrypted_tokens)?.access_token || '').trim() : '';
    if (!userToken) return res.status(400).json({ error: 'Reconnect Meta Ads first.' });

    const existingVideoUrl = String(req.body?.existing_video_url || '').trim();
    if (!req.file && !existingVideoUrl) {
      return res.status(400).json({ error: 'Upload new media OR paste an existing Instagram/Facebook video link.' });
    }
    const mimeType = req.file ? String(req.file.mimetype || '').toLowerCase() : 'video/mp4';
    const isVideo = existingVideoUrl ? true : mimeType.startsWith('video/');
    const isImage = !existingVideoUrl && mimeType.startsWith('image/');
    if (!isVideo && !isImage) {
      return res.status(400).json({ error: 'Only image or video files are supported.' });
    }

    const userBrief = String(req.body?.ad_note || '').trim().slice(0, 800);
    let storagePath = '';
    let mediaAnalysis = null;
    let finalMediaType = isVideo ? 'video' : 'image';
    let finalFilename = String(req.file?.originalname || '').slice(0, 180);

    if (existingVideoUrl) {
      const resolvedPost = await resolveExistingMetaVideoLink({
        url: existingVideoUrl,
        pageId: parent.page_id,
        instagramActorId: parent.instagram_actor_id || '',
        userToken, partnershipAdCode: String(req.body?.partnership_ad_code || ''),
      });
      finalMediaType = resolvedPost.media_type === 'image' ? 'image' : 'video';
      storagePath = `external:${resolvedPost.kind}:${resolvedPost.id}`;
      finalFilename = resolvedPost.permalink.slice(0, 180);
      mediaAnalysis = await analyzeExistingMetaPost({
        resolvedPost,
        locationQuery: parent.location_query,
        objective: parent.objective || 'OUTCOME_ENGAGEMENT',
        conversationPlatform: parent.conversation_platform,
        pageName: parent.page_name,
        userBrief,
      });
    } else {
      const ext = path.extname(req.file.originalname || '').toLowerCase() || (isVideo ? '.mp4' : '.jpg');
      storagePath = `${req.user.id}/meta-ads/${crypto.randomUUID()}${ext}`;
      const fileBuf = await fs.readFile(tempPath);
      const { error: uploadErr } = await supabase.storage.from(BUCKET).upload(storagePath, fileBuf, {
        contentType: mimeType,
        upsert: false,
      });
      if (uploadErr) return res.status(502).json({ error: 'Could not store new ad media. Please retry.' });
      uploadedStoragePath = storagePath;

      mediaAnalysis = await analyzeAdMedia({
        filePath: tempPath,
        mediaType: isVideo ? 'video' : 'image',
        mimeType,
        originalName: req.file.originalname,
        locationQuery: parent.location_query,
        objective: parent.objective,
        conversationPlatform: parent.conversation_platform,
        pageName: parent.page_name,
        userBrief,
      });
    }

    const adLibraryInsights = await searchMetaAdLibrary({
      searchTerms: mediaAnalysis.ad_library_search_terms,
      countryCode: parent.location_resolved?.country_code || 'IN',
      userToken,
    });

    const copy = await generateEngagementAdCopy({
      mediaAnalysis,
      adLibraryInsights,
      objective: parent.objective,
      conversationPlatform: parent.conversation_platform,
      locationDisplay: parent.location_resolved?.display_name || parent.location_query,
      pageName: parent.page_name,
    });

    const { data: saved, error: saveErr } = await supabase
      .from('meta_ad_campaigns')
      .insert({
        user_id: req.user.id,
        connection_id: parent.connection_id,
        parent_campaign_row_id: parent.id,
        ad_account_id: parent.ad_account_id,
        ad_account_name: parent.ad_account_name,
        currency: parent.currency,
        page_id: parent.page_id,
        page_name: parent.page_name,
        instagram_actor_id: parent.instagram_actor_id,
        whatsapp_number: parent.whatsapp_number,
        objective: parent.objective,
        conversation_platform: parent.conversation_platform,
        status: 'pending_approval',
        media_type: finalMediaType,
        media_storage_path: storagePath,
        media_filename: finalFilename,
        media_mime: mimeType,
        location_query: parent.location_query,
        location_resolved: parent.location_resolved,
        budget_type: parent.budget_type,
        budget_amount: parent.budget_amount,
        start_time: parent.start_time,
        end_time: parent.end_time,
        media_analysis: mediaAnalysis,
        ad_library_insights: adLibraryInsights,
        targeting: {
          ...(parent.targeting || {}),
          lead_form_question: copy.lead_form_question || parent.targeting?.lead_form_question || '',
        },
        primary_text: copy.primary_text,
        headline: copy.headline,
        prefilled_message: copy.prefilled_message,
        ice_breakers: copy.ice_breakers,
        meta_campaign_id: parent.meta_campaign_id,
        meta_adset_id: parent.meta_adset_id,
        launch_status: 'ACTIVE',
      })
      .select('*')
      .single();

    if (saveErr || !saved) {
      if (uploadedStoragePath) await supabase.storage.from(BUCKET).remove([uploadedStoragePath]).catch(() => {});
      return res.status(500).json({ error: saveErr?.message || 'Could not save new ad draft for this AdSet.' });
    }
    savedRow = true;
    res.json({ campaign: saved });
  } catch (e) {
    if (uploadedStoragePath && !savedRow) {
      await supabase.storage.from(BUCKET).remove([uploadedStoragePath]).catch(() => {});
    }
    res.status(400).json({ error: e?.message || 'Could not prepare new Ad for existing AdSet.' });
  } finally {
    if (tempPath) await fs.unlink(tempPath).catch(() => {});
  }
});

app.post('/api/automations/meta-ads/:id/regenerate', requireUser, strictBurstLimit, async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const customInstruction = String(req.body?.instruction || '').trim().slice(0, 400);
    const { data: row, error } = await supabase
      .from('meta_ad_campaigns')
      .select('*')
      .eq('id', id)
      .eq('user_id', req.user.id)
      .single();
    if (error || !row) return res.status(404).json({ error: 'Meta ad draft not found.' });
    if (!['pending_approval', 'failed'].includes(row.status)) {
      return res.status(400).json({ error: 'Only pending or failed drafts can be regenerated.' });
    }

    const mediaAnalysis = row.media_analysis || {};
    const copy = await generateEngagementAdCopy({
      mediaAnalysis,
      adLibraryInsights: row.ad_library_insights || null,
      objective: row.objective || 'OUTCOME_ENGAGEMENT',
      conversationPlatform: row.conversation_platform || 'whatsapp',
      locationDisplay: row.location_resolved?.display_name || row.location_query || '',
      pageName: row.page_name || '',
      customInstruction,
    });

    const nextTargeting = {
      ...(row.targeting || {}),
      lead_form_question: copy.lead_form_question || row.targeting?.lead_form_question || '',
      rationale: copy.targeting_rationale || row.targeting?.rationale || '',
    };

    // If targeting had zero interests on a new-campaign draft, backfill from Meta now
    if (!row.parent_campaign_row_id && !mediaAnalysis.use_existing_adset && (!Array.isArray(nextTargeting.interests) || nextTargeting.interests.length === 0)) {
      try {
        const conn = await getLatestMetaAdConnection(req.user.id, row.connection_id);
        const userToken = conn?.encrypted_tokens ? String(decryptJson(conn.encrypted_tokens)?.access_token || '').trim() : '';
        if (userToken) {
          const backfilled = await resolveMetaInterests(
            mediaAnalysis.interest_keywords || [],
            userToken,
            [mediaAnalysis.niche, mediaAnalysis.product_or_service]
          );
          if (backfilled.length) nextTargeting.interests = backfilled;
        }
      } catch {
        // non-blocking
      }
    }

    const { data: updated, error: updateErr } = await supabase
      .from('meta_ad_campaigns')
      .update({
        primary_text: copy.primary_text,
        headline: copy.headline,
        prefilled_message: copy.prefilled_message,
        ice_breakers: copy.ice_breakers,
        targeting: nextTargeting,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id)
      .eq('user_id', req.user.id)
      .select('*')
      .single();

    if (updateErr || !updated) {
      return res.status(500).json({ error: updateErr?.message || 'Could not save regenerated ad copy.' });
    }
    res.json({ campaign: updated });
  } catch (e) {
    res.status(400).json({ error: e?.message || 'Could not regenerate ad copy.' });
  }
});

app.get('/api/automations/meta-ads/interests', requireUser, burstLimit, async (req, res) => {
  try {
    const q = String(req.query?.q || '').trim().slice(0, 80);
    const { userToken, conn } = await getMetaAdReadContext(req);
    if (q.length < 2) return res.json({ interests: [], total: 0, connection_id: conn.id });
    const interests = await resolveMetaInterests([q], userToken);
    res.json({ interests, total: interests.length, connection_id: conn.id, incomplete: true, warnings: ['Existing helper returns only best matches and may suppress individual lookup errors.'] });
  } catch (e) {
    res.status(e.status || 500).json({ error: e?.message || 'Could not search Meta interests.' });
  }
});

app.get('/api/automations/meta-ads/partnership-status', requireUser, burstLimit, async (req, res) => {
  try {
    const { userToken, conn, assets } = await getMetaAdReadContext(req);
    const pageId = String(req.query?.page_id || '').trim();
    const page = assets.pages.find((item) => item.id === pageId);
    if (!page) return res.status(400).json({ error: 'Select a verified Page first.' });
    const status = await partnershipAdPermissionStatus({ pageId, instagramActorId: page.instagram_actor_id || '', userToken });
    res.json({ ...status, page_id: page.id, page_name: page.name, connection_id: conn.id });
  } catch (error) {
    res.status(error.status || 502).json({ error: error.message || 'Could not verify collaboration-ad permission.' });
  }
});
app.get('/api/automations/meta-ads/media-check', requireUser, burstLimit, async (req, res) => {
  try {
    const pageId = String(req.query?.page_id || '').trim();
    const url = validateExistingMetaMediaUrl(String(req.query?.url || '').trim());
    if (!pageId || !url) return res.status(400).json({ error: 'Select a Page and provide the existing media URL.' });
    const { userToken, conn, assets } = await getMetaAdReadContext(req, { pageId });
    const page = assets.pages.find((item) => item.id === pageId);
    if (!page) return res.status(403).json({ error: 'Choose a Page from the verified accessible Page list.' });
    try {
      const media = await resolveExistingMetaVideoLink({ url, pageId, instagramActorId: page.instagram_actor_id || '', userToken, businessIdHint: String(req.query?.business_id || '').trim() });
      if (media.kind !== 'ig_media') {
        return res.json({ status: 'resolved', ownership_verified: false, page_id: page.id,
          message: 'The Facebook link was resolved, but this read helper does not verify that the selected Page owns it. Choose a verified Page post or upload the original creative.' });
      }
      res.json({ status: 'verified', page_id: page.id, page_name: page.name, connection_id: conn.id,
        media: { id: media.id, kind: media.kind, permalink: media.permalink, media_type: media.media_type,
          usage: media.partnership_ad ? 'partnership_ad' : 'owned_media',
          ...(media.partnership_ad ? { creator_username: media.creator_username, sponsor_page_id: page.id } : {}) } });
    } catch (error) {
      let partnershipPermission = null;
      try { partnershipPermission = await partnershipAdPermissionStatus({ pageId, instagramActorId: page.instagram_actor_id || '', userToken }); } catch { partnershipPermission = null; }
      res.json({ status: 'unverified', page_id: page.id, message: String(error.message || 'Could not verify the source media.').slice(0, 500),
        ...(partnershipPermission ? { partnership_permission: partnershipPermission } : {}),
        next_step: partnershipPermission && !partnershipPermission.ready
          ? 'Use Enable collaboration ads in Meta Ads to reconnect with partnership permissions, then retry. Keep the selected account and Page.'
          : 'Ask the Reel creator for the partnership ad code or partnership-ad permission for this Page, then retry with that code; or upload the original file you have permission to advertise.' });
    }
  } catch (error) {
    res.status(error.status || 502).json({ error: error.message || 'Could not verify media identity.' });
  }
});

app.get('/api/automations/meta-ads/posts', requireUser, burstLimit, async (req, res) => {
  try {
    const pageId = String(req.query?.page_id || '').trim();
    if (!pageId) return res.status(400).json({ error: 'Select a Facebook Page first.' });
    const { userToken, conn, assets } = await getMetaAdReadContext(req, { pageId });
    const instagramActorId = assets.pages.find((page) => page.id === pageId)?.instagram_actor_id || '';
    if (req.query?.instagram_actor_id && req.query.instagram_actor_id !== instagramActorId) return res.status(403).json({ error: 'Instagram identity does not match the verified Page.' });
    const posts = await listPageRecentMedia({ pageId, instagramActorId, userToken });
    res.json({ posts, returned: posts.length, total: null, connection_id: conn.id, incomplete: true, warnings: ['Recent media is capped at 30; individual Page or Instagram lookup errors may be suppressed.'] });
  } catch (e) {
    res.status(e.status || 500).json({ error: e?.message || 'Could not load recent Reels/Videos.' });
  }
});

app.get('/api/automations/meta-ads/locations', requireUser, burstLimit, async (req, res) => {
  try {
    const q = String(req.query?.q || '').trim();
    if (!q || q.length > 180) return res.status(400).json({ error: 'Provide a location query of 1â€“180 characters.' });
    const { userToken, conn } = await getMetaAdReadContext(req);
    const location = await resolveMetaGeoLocation(q, userToken);
    res.json({ location, connection_id: conn.id, warnings: location.matched ? [] : ['Unverified fallback country, not a confirmed location match.'] });
  } catch (error) {
    res.status(error.status || 502).json({ error: error.message || 'Could not resolve Meta location.' });
  }
});

app.get('/api/automations/meta-ads/ad-library', requireUser, burstLimit, async (req, res) => {
  try {
    const q = String(req.query?.q || '').trim();
    const countryCode = String(req.query?.country_code || '').trim().toUpperCase();
    if (!q || q.length > 180 || !/^[A-Z]{2}$/.test(countryCode)) return res.status(400).json({ error: 'Provide a query (1â€“180 characters) and two-letter country_code.' });
    const { userToken, conn } = await getMetaAdReadContext(req);
    const result = await searchMetaAdLibrary({ searchTerms: [q], countryCode, userToken });
    res.json({ ...result, connection_id: conn.id, incomplete: true, warnings: ['Creative examples only; no performance or winning-ad insights. Results are capped and depend on permissions.'] });
  } catch (error) {
    res.status(error.status || 502).json({ error: error.message || 'Could not search Meta Ad Library.' });
  }
});

// --- Synced Account Groups (Stage 1 + Google Drive & Team Video filename routing) ---
app.get('/api/groups', requireUser, connectionsLimit, burstLimit, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('account_groups')
      .select('id, name, account_ids, platforms, updated_at')
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: true });
    if (error) return res.json({ groups: [] });
    const groups = (data || []).map((row) => ({
      id: String(row.id),
      name: String(row.name || ''),
      accountIds: Array.isArray(row.account_ids) ? row.account_ids.map(String) : [],
      platforms: Array.isArray(row.platforms) ? row.platforms.map(String) : [],
    }));
    res.json({ groups });
  } catch {
    res.json({ groups: [] });
  }
});

app.put('/api/groups', requireUser, strictBurstLimit, async (req, res) => {
  try {
    const raw = Array.isArray(req.body?.groups) ? req.body.groups : [];
    const cleaned = raw
      .slice(0, 40)
      .map((g) => ({
        user_id: req.user.id,
        id: String(g?.id || '').trim().slice(0, 80),
        name: String(g?.name || '').trim().slice(0, 120),
        account_ids: Array.isArray(g?.accountIds)
          ? [...new Set(g.accountIds.map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 100)
          : [],
        platforms: Array.isArray(g?.platforms)
          ? [...new Set(g.platforms.map((x) => String(x || '').trim().toLowerCase()).filter((p) => ['instagram', 'facebook', 'youtube', 'x'].includes(p)))]
          : [],
        updated_at: new Date().toISOString(),
      }))
      .filter((g) => g.id && g.name);

    if (cleaned.length) {
      const { error: upErr } = await supabase
        .from('account_groups')
        .upsert(cleaned, { onConflict: 'user_id,id' });
      if (upErr) return res.status(500).json({ error: 'Could not save account groups.' });
    }

    const keepIds = new Set(cleaned.map((g) => g.id));
    const { data: existing } = await supabase
      .from('account_groups')
      .select('id')
      .eq('user_id', req.user.id);
    const staleIds = (existing || []).map((r) => String(r.id)).filter((id) => !keepIds.has(id));
    if (staleIds.length) {
      await supabase
        .from('account_groups')
        .delete()
        .eq('user_id', req.user.id)
        .in('id', staleIds);
    }

    res.json({
      ok: true,
      groups: cleaned.map((g) => ({
        id: g.id,
        name: g.name,
        accountIds: g.account_ids,
        platforms: g.platforms,
      })),
    });
  } catch (e) {
    res.status(500).json({ error: e?.message || 'Could not sync account groups.' });
  }
});

// Read account-level metrics from the official platform APIs using the
// already-connected account token. A platform may reject metrics if the
// account type or granted scopes do not allow them; keep that error local to
// the account instead of failing the complete dashboard response.
app.get('/api/analytics/accounts', requireUser, connectionsLimit, burstLimit, async (req, res) => {
  try {
    const { data: connections, error } = await supabase.from('platform_connections')
      .select('id, platform, platform_account_id, account_name, encrypted_tokens, token_expires_at')
      .eq('user_id', req.user.id);
    if (error) return res.status(500).json({ error: 'Could not load connected accounts' });
    const results = await Promise.all((connections || []).map(async (connection) => {
      try {
        const tokens = decryptJson(connection.encrypted_tokens);
        const accessToken = tokens.access_token;
        let metrics = {};
        if (connection.platform === 'youtube') {
          const accessToken = await validAccessToken(supabase, connection);
          const params = new URLSearchParams({ part: 'statistics', id: connection.platform_account_id });
          const response = await fetch(`https://www.googleapis.com/youtube/v3/channels?${params}`, {
            headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000),
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.error?.message || 'YouTube could not return channel analytics');
          const stats = payload.items?.[0]?.statistics || {};
          metrics = {
            subscribers: stats.hiddenSubscriberCount ? null : (stats.subscriberCount == null ? null : Number(stats.subscriberCount)),
            views: Number(stats.viewCount || 0), posts: Number(stats.videoCount || 0),
          };
        } else if (connection.platform === 'instagram') {
          const params = new URLSearchParams({ fields: 'username,followers_count,follows_count,media_count', access_token: accessToken });
          const response = await fetch(`https://graph.facebook.com/v26.0/${encodeURIComponent(connection.platform_account_id)}?${params}`, { signal: AbortSignal.timeout(15000) });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.error?.message || 'Instagram could not return account analytics');
          metrics = { followers: Number(payload.followers_count || 0), following: Number(payload.follows_count || 0), posts: Number(payload.media_count || 0) };
        } else if (connection.platform === 'facebook') {
          const params = new URLSearchParams({ fields: 'followers_count,fan_count', access_token: accessToken });
          const response = await fetch(`https://graph.facebook.com/v26.0/${encodeURIComponent(connection.platform_account_id)}?${params}`, { signal: AbortSignal.timeout(15000) });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.error?.message || 'Facebook could not return Page analytics');
          metrics = { followers: Number(payload.followers_count ?? payload.fan_count ?? 0) };
        } else if (connection.platform === 'x') {
          const accessToken = await validXAccessToken(supabase, connection);
          const params = new URLSearchParams({ 'user.fields': 'public_metrics' });
          const response = await fetch(`https://api.x.com/2/users/${encodeURIComponent(connection.platform_account_id)}?${params}`, {
            headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000),
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.detail || payload.errors?.[0]?.message || 'X could not return account analytics');
          const stats = payload.data?.public_metrics || {};
          metrics = { followers: Number(stats.followers_count || 0), following: Number(stats.following_count || 0), posts: Number(stats.tweet_count || 0) };
        }
        return { id: connection.id, platform: connection.platform, name: connection.account_name, metrics };
      } catch (e) {
        return { id: connection.id, platform: connection.platform, name: connection.account_name, metrics: null, error: e.message || 'Metrics unavailable' };
      }
    }));
    res.json({ accounts: results, updated_at: new Date().toISOString() });
  } catch {
    res.status(500).json({ error: 'Could not load account analytics' });
  }
});

// Fetch recent published content and its interaction totals from each selected
// account. Tokens remain server-side; client history is not required.
app.post('/api/analytics/content', requireUser, connectionsLimit, burstLimit, async (req, res) => {
  const connectionIds = [...new Set((Array.isArray(req.body?.connectionIds) ? req.body.connectionIds : [])
    .filter((id) => /^[A-Za-z0-9-]{1,100}$/.test(String(id || ''))).map(String))].slice(0, 20);
  if (!connectionIds.length) return res.json({ posts: [], updated_at: new Date().toISOString() });
  try {
    const { data: connections, error } = await supabase.from('platform_connections')
      .select('id, platform, platform_account_id, account_name, encrypted_tokens, token_expires_at')
      .eq('user_id', req.user.id).in('id', connectionIds);
    if (error) return res.status(500).json({ error: 'Could not load connected accounts for content analytics' });
    const results = await Promise.all((connections || []).map(async (connection) => {
      const base = { connectionId: connection.id, platform: connection.platform, accountName: connection.account_name };
      try {
        const tokens = decryptJson(connection.encrypted_tokens);
        const accessToken = connection.platform === 'youtube'
          ? await validAccessToken(supabase, connection)
          : connection.platform === 'x' ? await validXAccessToken(supabase, connection) : tokens.access_token;
        let content = [];
        if (connection.platform === 'youtube') {
          const channelParams = new URLSearchParams({ part: 'contentDetails', id: connection.platform_account_id });
          let response = await fetch(`https://www.googleapis.com/youtube/v3/channels?${channelParams}`, {
            headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(12000),
          });
          let payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.error?.message || 'YouTube could not list channel videos.');
          const uploads = payload.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
          if (uploads) {
            const playlistParams = new URLSearchParams({ part: 'snippet,contentDetails', playlistId: uploads, maxResults: '25' });
            response = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?${playlistParams}`, {
              headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(12000),
            });
            payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.error?.message || 'YouTube could not list recent videos.');
            const videos = (payload.items || []).map((item) => ({
              postId: item.contentDetails?.videoId,
              text: item.snippet?.title || 'YouTube video',
              at: Date.parse(item.contentDetails?.videoPublishedAt || item.snippet?.publishedAt || ''),
            })).filter((item) => item.postId);
            if (videos.length) {
              const videoParams = new URLSearchParams({ part: 'statistics', id: videos.map((item) => item.postId).join(',') });
              response = await fetch(`https://www.googleapis.com/youtube/v3/videos?${videoParams}`, {
                headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(12000),
              });
              payload = await response.json().catch(() => ({}));
              if (!response.ok) throw new Error(payload.error?.message || 'YouTube interaction totals are unavailable.');
              const statistics = new Map((payload.items || []).map((item) => [item.id, item.statistics || {}]));
              content = videos.map((item) => {
                const stats = statistics.get(item.postId) || {};
                const likes = Number(stats.likeCount || 0);
                const comments = Number(stats.commentCount || 0);
                return { ...base, ...item, url: `https://www.youtube.com/watch?v=${encodeURIComponent(item.postId)}`, likes, comments, shares: 0, views: Number(stats.viewCount || 0), interactions: likes + comments };
              });
            }
          }
        } else if (connection.platform === 'instagram') {
          const params = new URLSearchParams({ fields: 'id,caption,permalink,timestamp,like_count,comments_count,media_type', limit: '25', access_token: accessToken });
          const response = await fetch(`https://graph.facebook.com/v26.0/${encodeURIComponent(connection.platform_account_id)}/media?${params}`, { signal: AbortSignal.timeout(12000) });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.error?.message || 'Instagram could not load recent posts and insights.');
          content = (payload.data || []).map((item) => {
            const likes = Number(item.like_count || 0);
            const comments = Number(item.comments_count || 0);
            return { ...base, postId: item.id, text: item.caption || item.media_type || 'Instagram post', at: Date.parse(item.timestamp || ''), url: item.permalink || '', likes, comments, shares: 0, views: null, interactions: likes + comments };
          });
        } else if (connection.platform === 'facebook') {
          const params = new URLSearchParams({ fields: 'id,message,permalink_url,created_time,shares,likes.limit(0).summary(true),comments.limit(0).summary(true)', limit: '25', access_token: accessToken });
          const response = await fetch(`https://graph.facebook.com/v26.0/${encodeURIComponent(connection.platform_account_id)}/posts?${params}`, { signal: AbortSignal.timeout(12000) });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.error?.message || 'Facebook could not load recent posts and insights.');
          content = (payload.data || []).map((item) => {
            const likes = Number(item.likes?.summary?.total_count || 0);
            const comments = Number(item.comments?.summary?.total_count || 0);
            const shares = Number(item.shares?.count || 0);
            return { ...base, postId: item.id, text: item.message || 'Facebook post', at: Date.parse(item.created_time || ''), url: item.permalink_url || '', likes, comments, shares, views: null, interactions: likes + comments + shares };
          });
        } else if (connection.platform === 'x') {
          const params = new URLSearchParams({ max_results: '25', 'tweet.fields': 'public_metrics,created_at,text' });
          const response = await fetch(`https://api.x.com/2/users/${encodeURIComponent(connection.platform_account_id)}/tweets?${params}`, {
            headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(12000),
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.detail || payload.errors?.[0]?.message || 'X could not load recent posts and insights.');
          content = (payload.data || []).map((item) => {
            const stats = item.public_metrics || {};
            const likes = Number(stats.like_count || 0);
            const comments = Number(stats.reply_count || 0);
            const shares = Number(stats.repost_count || 0) + Number(stats.quote_count || 0);
            return { ...base, postId: item.id, text: item.text || 'X post', at: Date.parse(item.created_at || ''), url: `https://x.com/i/status/${encodeURIComponent(item.id)}`, likes, comments, shares, views: null, interactions: likes + comments + shares };
          });
        }
        if (!content.length) content = [{ ...base, isEmpty: true }];
        return content;
      } catch (error) {
        return [{ ...base, error: String(error?.message || 'Post analytics unavailable.').slice(0, 240) }];
      }
    }));
    res.json({ posts: results.flat(), updated_at: new Date().toISOString() });
  } catch {
    res.status(500).json({ error: 'Could not load content interaction totals' });
  }
});

app.delete('/api/connections/:id', requireUser, connectionsLimit, async (req, res) => {
  try {
    const connId = req.params.id;
    let { data, error } = await supabase.from('platform_connections').delete()
      .eq('id', connId).eq('user_id', req.user.id).select('id').maybeSingle();
    if (error && error.code === '23503') {
      await Promise.allSettled([
        supabase.from('instagram_automations').delete().eq('connection_id', connId).eq('user_id', req.user.id),
        supabase.from('instagram_automation_events').delete().eq('connection_id', connId).eq('user_id', req.user.id),
        supabase.from('google_business_locations').delete().eq('connection_id', connId).eq('user_id', req.user.id),
      ]);
      ({ data, error } = await supabase.from('platform_connections').delete()
        .eq('id', connId).eq('user_id', req.user.id).select('id').maybeSingle());
    }
    if (error) {
      console.warn('[connections] delete failed:', error.code, error.message);
      return res.status(500).json({ error: 'Unable to disconnect this account right now.' });
    }
    if (!data) return res.status(404).json({ error: 'Account not found or already disconnected.' });
    res.json({ disconnected: data });
  } catch (e) {
    console.warn('[connections] delete threw:', String(e?.message || e));
    res.status(500).json({ error: 'Unable to disconnect this account right now.' });
  }
});

app.get('/api/jobs/:id', requireUser, jobsLimit, (req, res) => {
  const j = jobs.get(req.params.id);
  if (!j || j.userId !== req.user.id) return res.status(404).json({ error: 'Job not found' });
  res.json({ job: j });
});

// Full account erasure: remove owned storage objects and records before deleting
// the login. Storage objects are public for platform publishing, so leaving
// them behind after account deletion would leave the user's media accessible.
app.delete('/api/account', requireUser, limit({ windowMs: 60 * 1000, max: 5, key: userKey }), async (req, res) => {
  try {
    const uid = req.user.id;
    await eraseUserMedia(supabase.storage.from(BUCKET), uid);
    await eraseUserAvatars(supabase.storage.from('driftpost-avatars'), uid);
    await forgetUser(supabase, uid);
    const c = await supabase.from('platform_connections').delete().eq('user_id', uid);
    if (c.error) throw c.error;
    const h = await supabase.from('post_history').delete().eq('user_id', uid);
    if (h.error) throw h.error;
    // Generated captions and the consent trail are personal data too; both are
    // checked before we erase the login so a database error cannot be hidden.
    for (const [id, j] of jobs) if (j.userId === uid) jobs.delete(id);
    const { error: uErr } = await supabase.auth.admin.deleteUser(uid);
    if (uErr) throw uErr;
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Deletion failed. Email famebros.studio@gmail.com and we will finish it within 7 days.' });
  }
});

// --- AI captions (Grok + local brand memory, server-side key) ---
function friendlySpeechWarning(error) {
  const detail = String(error?.message || error || '').toLowerCase();
  if (/badformat|failed to decode audio|unsupported.*audio|audio.*format/.test(detail)) {
    return 'Speech analysis could not read this videoâ€™s audio format. Your captions were still generated from the prompt and video frames. For spoken words to be included, export the video with AAC audio in an MP4 file.';
  }
  if (/timeout|timed out|aborterror/.test(detail)) {
    return 'Speech analysis took too long, but your captions were still generated. Retry later if you want the spoken audio included.';
  }
  return 'Speech analysis was unavailable, but your captions were still generated from the prompt and video frames. Try again later if you want the spoken audio included.';
}

app.post('/api/assistant/turn', requireUser, requireCaptionAiAccess, async (req, res) => {
  res.status(200);
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  const send = (event) => {
    if (!res.writableEnded) res.write(`${JSON.stringify(event)}\n`);
  };
  try {
    const authorization = String(req.get('authorization') || '');
    const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || '';
    const result = await runAssistantTurn({
      userId: req.user.id,
      accessToken,
      aiGrant: String(req.get('X-Driftpost-AI-Grant') || ''),
      port,
      message: req.body?.message,
      history: req.body?.history,
      currentView: req.body?.current_view,
      pageContext: req.body?.page_context,
      onEvent: send,
    });
    send(result);
  } catch (error) {
    send({ type: 'error', message: String(error?.message || 'Assistant could not complete that request.').slice(0, 400) });
  } finally {
    res.end();
  }
});

app.post('/api/assistant/cancel', requireUser, requireCaptionAiAccess, (req, res) => {
  try {
    res.json(cancelAssistantAction({ actionId: req.body?.action_id, userId: req.user.id }));
  } catch (error) {
    res.status(403).json({ error: String(error?.message || 'Could not cancel that confirmation.').slice(0, 200) });
  }
});

app.post('/api/assistant/confirm', requireUser, requireCaptionAiAccess, async (req, res) => {
  try {
    const authorization = String(req.get('authorization') || '');
    const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || '';
    const result = await confirmAssistantAction({
      actionId: req.body?.action_id,
      userId: req.user.id,
      accessToken,
      aiGrant: String(req.get('X-Driftpost-AI-Grant') || ''),
      port,
    });
    res.json({ ok: true, ...result });
  } catch (error) {
    res.status(400).json({ error: String(error?.message || 'Could not confirm that action.').slice(0, 400) });
  }
});

app.post('/api/ai/captions', requireUser, requireCaptionAiAccess, (req, res, next) => {
  if (req.is('multipart/form-data')) return aiImageUpload.fields([
    { name: 'images', maxCount: 9 }, { name: 'video', maxCount: 1 },
  ])(req, res, next);
  next();
}, async (req, res) => {
  const uploads = [...(req.files?.images || []), ...(req.files?.video || [])];
  try {
    const imageFiles = req.files?.images || [];
    const videoFile = req.files?.video?.[0] || null;
    if (imageFiles.some((file) => file.size > 2 * 1024 * 1024)) {
      return res.status(413).json({ error: 'Each image for caption analysis must be 2 MB or smaller.' });
    }
    let transcript = '';
    let transcriptLanguage = null;
    let videoAnalysisWarning = '';
    if (videoFile) {
      try {
        const speech = await transcribeVideo(videoFile.path, videoFile.originalname, videoFile.mimetype);
        transcript = speech.text;
        transcriptLanguage = speech.language;
      } catch (error) {
        videoAnalysisWarning = friendlySpeechWarning(error);
        console.warn('[ai] video transcription failed:', String(error?.message || error).slice(0, 500));
      }
    }
    const privateBrandAccess = canUsePrivateBrandData(req.user);
    const requestedBrandId = String(req.body?.brand_id || '').slice(0, 160);
    // Defense in depth: even if generic AI access is later opened to other
    // accounts, private catalogue IDs/labels must never be resolved for them.
    const submittedBrandLabel = String(req.body?.brand || '').slice(0, 160);
    // Non-team users may use a supplied brand/project name as a plain label,
    // but cannot resolve private catalogue IDs, facts, contacts or voice data.
    let brandLabel = privateBrandAccess ? submittedBrandLabel : '';
    // Feed It records live in object storage so a fresh API instance can read
    // them. Hydrate before resolving the selected brand or assembling its RAG
    // prompt; otherwise manual captions silently fall back to generic copy.
    const fedBrandsReady = privateBrandAccess ? await hydrateFedBrandsFromCloud() : true;
    if (!fedBrandsReady) {
      return res.status(503).json({ error: 'Saved brand guidance could not be loaded. Retry caption generation so the correct brand data is applied.' });
    }
    // Resolved once and reused: the brand's confirmed contacts are the
    // allow-list that stops PII scrubbing from deleting a public business
    // phone number out of a caption footer.
    const resolvedBrandContext = resolveCaptionBrandContext({
      allowPrivateBrandData: privateBrandAccess, brandId: requestedBrandId,
      brand: brandLabel, brief: req.body?.summary,
    });
    const brandRecord = resolvedBrandContext.brand;
    if (brandRecord) brandLabel = brandRecord.name;
    if (videoFile && privateBrandAccess && (requestedBrandId || brandLabel.trim())) {
      if (!brandRecord) {
        return res.status(409).json({ error: 'Choose a valid Stage 1 brand profile before generating captions for a video.' });
      }
      const verificationFrames = await Promise.all(imageFiles.slice(0, 8).map(async (file) => ({
        name: file.originalname,
        mimetype: file.mimetype,
        base64: (await fs.readFile(file.path)).toString('base64'),
      })));
      try {
        const match = await assessVideoBrandMatch(brandRecord, verificationFrames, transcript);
        if (match.verdict !== 'match') {
          let brandSuggestions = [];
          if (req.get('X-Driftpost-Team-Video') === '1') {
            try { brandSuggestions = await inferLikelyVideoBrands(verificationFrames, transcript, [brandRecord.id]); }
            catch (suggestionError) { console.warn('[ai] video alternative brand search failed:', String(suggestionError?.message || suggestionError).slice(0, 250)); }
          }
          return res.status(409).json({
            error: `Caption generation stopped: the video could not be confidently matched to Stage 1 brand â€œ${brandRecord.name}â€. ${match.reason} Go back to Stage 1, select the correct brand/account group, then try again.`,
            brandCheck: { verdict: match.verdict, confidence: match.confidence, reason: match.reason },
            brandSuggestions,
          });
        }
      } catch (error) {
        console.warn('[ai] video brand verification failed:', String(error?.message || error).slice(0, 350));
        return res.status(503).json({ error: 'The video brand check could not complete, so captions were not generated. Retry when video analysis is available.' });
      }
    }
    let videoCoverFrameIndex = null;
    let videoCoverSelectionWarning = '';
    if (videoFile && privateBrandAccess && imageFiles.length) {
      try {
        videoCoverFrameIndex = await chooseVideoCoverFrame(await Promise.all(imageFiles.slice(0, 8).map(async (file) => ({
          name: file.originalname,
          mimetype: file.mimetype,
          base64: (await fs.readFile(file.path)).toString('base64'),
        }))), {
          brand: brandRecord,
          brandId: brandRecord?.id || requestedBrandId,
          brief: req.body?.summary,
          transcript,
        });
        if (videoCoverFrameIndex === null) videoCoverSelectionWarning = 'AI could not select a cover frame; a balanced middle frame will be used.';
      } catch (error) {
        videoCoverSelectionWarning = 'AI cover selection was unavailable; a balanced middle frame will be used.';
        console.warn('[ai] video cover selection failed:', String(error?.message || error).slice(0, 300));
      }
    }
    // What this user has already approved for this brand, so each generation
    // starts closer to their voice than the last one did.
    const learned = await learnedVoice(supabase, {
      userId: req.user.id,
      brandLabel,
      platform: ['youtube', 'instagram', 'facebook', 'x'].includes(req.body?.only) ? req.body.only : null,
    });
    const out = await generateCaptions(req.body?.summary, {
      brand: brandLabel,
      brandId: privateBrandAccess ? (brandRecord?.id || requestedBrandId) : '',
      brandContextSource: resolvedBrandContext.source,
      allowPrivateBrandData: privateBrandAccess,
      assetHint: req.body?.asset_description || req.body?.assetHint,
      creatorContext: privateBrandAccess ? '' : submittedBrandLabel,
      goal: req.body?.goal,
      trends: req.body?.trends === true || req.body?.trends === '1' || req.body?.trends === 1,
      tone: req.body?.tone,
      emoji: req.body?.emoji,
      length: req.body?.length,
      only: req.body?.only,
      platforms: req.body?.platforms,
      learned,
      transcript,
      images: await Promise.all(imageFiles.map(async (file, index) => ({
        name: file.originalname,
        mimetype: file.mimetype,
        base64: (await fs.readFile(file.path)).toString('base64'),
        detail: (Array.isArray(req.body?.image_details) ? req.body.image_details[index] : index === 0 ? req.body?.image_details : '') === 'low' ? 'low' : 'high',
      }))),
    });
    // Persist before returning so an immediate approve/publish action cannot
    // race the insert and lose its feedback. This is still opt-in and best-effort.
    let captionMemoryStatus = 'disabled';
    try {
      const c = out?.captions || out;
      const entries = [
        ['instagram', c?.instagram?.caption],
        ['facebook', c?.facebook?.message],
        ['youtube', [c?.youtube?.title, c?.youtube?.description].filter(Boolean).join('\n\n')],
        ['x', c?.x?.text],
      ]
        .filter(([, body]) => typeof body === 'string' && body.trim())
        .map(([platform, body]) => ({ platform, body }));
      // Stored per user, never in the shared brand files: one account's writing
      // must not become another account's default.
      const optedIn = await hasPersonalisationConsent(supabase, req.user.id);
      if (optedIn) captionMemoryStatus = 'unavailable';
      const saved = await recordGeneration(supabase, {
        userId: req.user.id,
        brandLabel,
        brand: brandRecord,
        brief: req.body?.summary,
        settings: { tone: req.body?.tone, emoji: req.body?.emoji, length: req.body?.length },
      }, entries);
      if (optedIn) captionMemoryStatus = saved.length === entries.length && entries.length > 0 ? 'saved' : 'unavailable';
    } catch {
      // Memory is best-effort; generation can continue if storage is unavailable.
    }
    res.json({ ...out, captionMemoryStatus, transcriptLanguage, transcript, videoAnalysisWarning, videoCoverFrameIndex, videoCoverSelectionWarning });
  } catch (e) {
    const msg = String(e.message || 'AI failed');
    const isBrandMismatch = /^This prompt names .+, but the selected account is .+\.|^This prompt names multiple saved brands\.|^The selected brand profile is no longer available\./i.test(msg);
    const isBriefValidation = /^Write a short summary first/i.test(msg);
    // Quality issues are user-fixable (rewrite the draft), so they answer 422
    // instead of a generic 500. The platform slot may name two platforms when
    // two cards came back as near-duplicates.
    const validation = captionValidationMatch(msg);
    const code = /credits/i.test(msg) ? 402
      : /configured/i.test(msg) ? 503
        : isBrandMismatch ? 409
          : isBriefValidation ? 400
            : validation ? 422
            : /transcription|video audio/i.test(msg) ? 502 : 500;
    // Keep server/provider failures diagnosable without logging prompts, media,
    // captions, or account tokens. The reference is safe to show the user.
    const errorId = code >= 500 ? crypto.randomUUID().slice(0, 8) : null;
    if (errorId) {
      const category = validation ? `caption_validation_${validation[1].toLowerCase()}_${/mentions another brand/i.test(validation[2]) ? 'brand' : /title|exceeds/i.test(validation[2]) ? 'format' : /filler/i.test(validation[2]) ? 'filler' : /nearly identical/i.test(validation[2]) ? 'duplicate' : 'empty'}`
        : /xai|provider|model/i.test(msg) ? 'provider'
        : /json|unreadable|empty answer/i.test(msg) ? 'response_format'
          : /caption quality check/i.test(msg) ? 'caption_validation' : 'internal';
      console.error(`[ai] caption generation failed ref=${errorId} status=${code} category=${category}`);
    }
    res.status(code).json({ error: msg, ...(errorId ? { errorId } : {}) });
  } finally {
    await Promise.all(uploads.map((file) => fs.unlink(file.path).catch(() => {})));
  }
});

app.delete('/api/posts', requireUser, strictBurstLimit, async (req, res) => {
  const requested = Array.isArray(req.body?.posts) ? req.body.posts.slice(0, 10) : [];
  if (!requested.length) return res.status(400).json({ error: 'No published posts selected' });
  const results = [];
  for (const item of requested) {
    const platform = String(item?.platform || '');
    const postId = String(item?.postId || '');
    const connectionId = String(item?.connectionId || '');
    if (!['facebook', 'youtube', 'x'].includes(platform)) {
      results.push({ platform, postId, ok: false, error: platform === 'instagram'
        ? 'Instagram does not allow deleting published media through its official API. Delete it in Instagram.'
        : 'This platform cannot be deleted from Driftpost.' });
      continue;
    }
    if (!postId || postId.length > 160 || !/^[A-Za-z0-9_.:-]+$/.test(postId) || !connectionId) {
      results.push({ platform, postId, ok: false, error: 'This history entry is missing its platform post ID or account link.' });
      continue;
    }
    try {
      const { data: connection, error } = await supabase.from('platform_connections')
        .select('*').eq('id', connectionId).eq('user_id', req.user.id).eq('platform', platform).maybeSingle();
      if (error || !connection) throw new Error('Reconnect the account used for this post before deleting it.');
      if (platform === 'facebook') {
        const tokens = decryptJson(connection.encrypted_tokens);
        await deleteFacebookPost({ postId, pageToken: tokens.access_token });
      } else if (platform === 'youtube') {
        const accessToken = await validAccessToken(supabase, connection);
        const response = await fetch(`https://www.googleapis.com/youtube/v3/videos?id=${encodeURIComponent(postId)}`, {
          method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (response.status === 204) {
          results.push({ platform, postId, ok: true });
          continue;
        }
        const body = await response.json().catch(() => ({}));
        if (response.status === 403) throw new Error('YouTube refused deletion. Reconnect YouTube to grant the new delete permission, then try again.');
        throw new Error(body.error?.message || 'YouTube could not delete this video.');
      } else {
        const accessToken = await validXAccessToken(supabase, connection);
        await deleteXPost(accessToken, postId);
      }
      results.push({ platform, postId, ok: true });
    } catch (error) {
      results.push({ platform, postId, ok: false, error: error.message || 'Delete failed' });
    }
  }
  const failed = results.filter((result) => !result.ok);
  // Content-free audit trail for provider failures; never log captions, IDs,
  // or account tokens.
  console.info('[post-delete] finished', results.map(({ platform: name, ok }) => `${name}:${ok ? 'deleted' : 'failed'}`).join(','));
  // Provider-level delete denials are valid per-item outcomes, not a server
  // outage. Always use 207 when any target failed so the client receives the
  // detailed results instead of treating 502 as a transient Railway error.
  res.status(deleteResultsStatus(results))
    .json({ results, deleted: results.length - failed.length });
});

// Consent for the optional personalisation purpose. Read returns the current
// state so the client can show the right screen; write appends a decision to
// the immutable log. Declining is a first-class answer, not an error.
app.get('/api/ai/consent', requireUser, burstLimit, async (req, res) => {
  try {
    const state = await consentState(supabase, req.user.id);
    res.json({
      ...state,
      version: POLICY_VERSION,
      purposes: PURPOSES,
    });
  } catch {
    res.status(500).json({ error: 'Could not read your consent settings' });
  }
});

app.post('/api/ai/consent', requireUser, burstLimit, async (req, res) => {
  try {
    const purpose = String(req.body?.purpose || '');
    if (!PURPOSES[purpose]) return res.status(400).json({ error: 'Unknown purpose' });
    // The 'service' purpose cannot be declined - it is the product itself.
    const granted = purpose === 'service' ? true : req.body?.granted === true;
    const ok = await recordConsent(supabase, {
      userId: req.user.id,
      purpose,
      granted,
      version: String(req.body?.version || POLICY_VERSION).slice(0, 32),
    });
    if (!ok) return res.status(500).json({ error: 'Could not save that choice' });
    res.json({ ok: true, purpose, granted, version: POLICY_VERSION });
  } catch {
    res.status(500).json({ error: 'Could not save that choice' });
  }
});

// Explicit "stop using my data": revoke consent and delete what was stored.
// Reversible only by opting in again, which starts from an empty history.
app.post('/api/ai/consent/revoke', requireUser, burstLimit, async (req, res) => {
  try {
    await recordConsent(supabase, { userId: req.user.id, purpose: 'personalisation', granted: false });
    await forgetUser(supabase, req.user.id);
    res.json({ ok: true, personalisation: false, historyCleared: true });
  } catch {
    res.status(500).json({ error: 'Could not clear your data' });
  }
});

// The user approved or published a caption: promote it to a future example.
app.post('/api/ai/feedback', requireUser, requireAiAccess, burstLimit, async (req, res) => {
  try {
    if (canUsePrivateBrandData(req.user) && !await hydrateFedBrandsFromCloud()) {
      return res.status(503).json({ error: 'Saved brand guidance could not be loaded. Please retry.' });
    }
    if (!(await hasPersonalisationConsent(supabase, req.user.id))) {
      // No consent means no storage, so there is nothing to approve. This is a
      // normal outcome, not an error the user needs to see.
      return res.json({ ok: false, reason: 'no_consent' });
    }
    const platform = String(req.body?.platform || '');
    if (!['youtube', 'instagram', 'facebook', 'x'].includes(platform)) {
      return res.status(400).json({ error: 'Unknown platform' });
    }
    const ok = req.body?.id
      ? await markUsed(supabase, { userId: req.user.id, id: req.body.id })
      : await markLatestUsed(supabase, {
        userId: req.user.id,
        brandLabel: req.body?.brand,
        platform,
        caption: req.body?.caption,
        brand: (await import('./brand-memory/index.js')).resolveBrand(String(req.body?.brand || ''), 20)?.brand || null,
      });
    res.json({ ok });
  } catch {
    res.status(500).json({ error: 'Could not save that preference' });
  }
});

// Brand memory â€” all local, zero LLM tokens.
app.get('/api/ai/brand-context', requireUser, burstLimit, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) {
    return res.status(403).json({ error: 'Saved brand profiles are unavailable for this account.' });
  }
  try {
    if (!await hydrateFedBrandsFromCloud()) {
      return res.status(503).json({ error: 'Saved brand guidance could not be loaded. Please retry.' });
    }
    const { assistantBrandProfile } = await import('./assistant-brand-profile.js');
    res.json(assistantBrandProfile({ query: req.query?.q, brandId: req.query?.brand_id }));
  } catch {
    res.status(500).json({ error: 'Saved brand context could not be loaded.' });
  }
});

app.get('/api/ai/brands', requireUser, burstLimit, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) {
    return res.status(403).json({ error: 'Saved brand profiles are unavailable for this account.' });
  }
  try {
    if (!await hydrateFedBrandsFromCloud()) {
      return res.status(503).json({ error: 'Saved brand profiles could not be loaded. Please retry.' });
    }
    const { searchBrands } = await import('./brand-memory/index.js');
    const requested = Number.parseInt(String(req.query?.limit || '8'), 10);
    const count = Number.isFinite(requested) ? Math.max(1, Math.min(200, requested)) : 8;
    res.json({ brands: searchBrands(req.query?.q, count) });
  } catch (e) {
    res.status(500).json({ error: 'Brand lookup failed' });
  }
});

// Save an approved caption / correction into memory (no LLM call, file append).
app.post('/api/ai/learn', requireUser, requireAiAccess, burstLimit, async (req, res) => {
  try {
    if (canUsePrivateBrandData(req.user) && !await hydrateFedBrandsFromCloud()) {
      return res.status(503).json({ error: 'Saved brand guidance could not be loaded. Please retry.' });
    }
    const { resolveBrand, learnBrand } = await import('./brand-memory/index.js');
    const q = String(req.body?.brand || '').slice(0, 160);
    const hit = resolveBrand(q);
    if (!hit) return res.status(404).json({ error: 'Brand not in database â€” nothing saved' });
    const entry = learnBrand(hit.brand.id, {
      assetHint: String(req.body?.asset_description || '').slice(0, 200),
      finalCaption: String(req.body?.finalCaption || req.body?.caption || '').slice(0, 2000),
      correction: String(req.body?.correction || '').slice(0, 300),
    });
    res.json({ saved: hit.brand.id, count: entry.count });
  } catch (e) {
    res.status(500).json({ error: 'Learn failed' });
  }
});

// Feed It: private team-only brand onboarding (restricted to famebros.studio@gmail.com & kabirsayed.k@gmail.com)
const FED_BRANDS_STORAGE_KEY = 'system/fed-brands-registry.json';
let fedBrandsHydrated = false;
let fedBrandsHydratePromise = null;

async function hydrateFedBrandsFromCloud() {
  if (fedBrandsHydrated) return true;
  if (fedBrandsHydratePromise) return fedBrandsHydratePromise;
  fedBrandsHydratePromise = (async () => {
    try {
      const { data, error } = await supabase.storage.from(BUCKET).download(FED_BRANDS_STORAGE_KEY);
      if (error || !data) {
        const status = Number(error?.statusCode || error?.status || 0);
        if (error && status !== 404) throw error;
        fedBrandsHydrated = true;
        return true;
      }
      const text = await data.text();
      const bundle = JSON.parse(text);
      const { hydrateFedBrandsBundle } = await import('./brand-memory/index.js');
      hydrateFedBrandsBundle(bundle);
      fedBrandsHydrated = true;
      return true;
    } catch (e) {
      console.warn('[feed-it] cloud hydrate skipped:', e?.message || e);
      return false;
    } finally {
      fedBrandsHydratePromise = null;
    }
  })();
  return fedBrandsHydratePromise;
}

async function syncFedBrandsToCloud() {
  try {
    const { exportFedBrandsBundle } = await import('./brand-memory/index.js');
    const payload = Buffer.from(JSON.stringify(exportFedBrandsBundle()), 'utf8');
    let { error } = await supabase.storage.from(BUCKET).upload(FED_BRANDS_STORAGE_KEY, payload, {
      contentType: 'application/json',
      upsert: true,
    });
    if (error && /mime type/i.test(String(error.message || ''))) {
      ({ error } = await supabase.storage.from(BUCKET).upload(FED_BRANDS_STORAGE_KEY, payload, {
        contentType: 'image/png',
        upsert: true,
      }));
    }
    if (error) {
      console.warn('[feed-it] cloud sync failed:', error.message);
      return false;
    }
    fedBrandsHydrated = true;
    return true;
  } catch (e) {
    console.warn('[feed-it] cloud sync failed:', e?.message || e);
    return false;
  }
}

app.get('/api/ai/feed-it', requireUser, burstLimit, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) {
    return res.status(403).json({ error: 'Feed It is only available to authorized team accounts.' });
  }
  try {
    await hydrateFedBrandsFromCloud();
    const { listFedBrands } = await import('./brand-memory/index.js');
    res.json({ brands: listFedBrands() });
  } catch (e) {
    console.error('[feed-it] list failed:', e);
    res.status(500).json({ error: 'Could not load fed brands.' });
  }
});

app.post('/api/ai/feed-it', requireUser, burstLimit, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) {
    return res.status(403).json({ error: 'Feed It is only available to authorized team accounts.' });
  }
  try {
    await hydrateFedBrandsFromCloud();
    const { feedBrand } = await import('./brand-memory/index.js');
    const brandName = String(req.body?.brandName || '').slice(0, 120);
    const rawText = String(req.body?.rawText || '').slice(0, 12000);
    const brand = feedBrand({ brandName, rawText });
    const cloudSaved = await syncFedBrandsToCloud();
    res.json({ ok: true, brand: { ...brand, persisted: cloudSaved ? 'cloud' : 'local' } });
  } catch (e) {
    console.error('[feed-it] save failed:', e);
    res.status(400).json({ error: e?.message || 'Could not save brand data.' });
  }
});

app.delete('/api/ai/feed-it/:brandId', requireUser, burstLimit, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) {
    return res.status(403).json({ error: 'Feed It is only available to authorized team accounts.' });
  }
  try {
    await hydrateFedBrandsFromCloud();
    const { deleteFedBrand } = await import('./brand-memory/index.js');
    const ok = deleteFedBrand(String(req.params.brandId || ''));
    if (!ok) return res.status(404).json({ error: 'Brand not found.' });
    await syncFedBrandsToCloud();
    res.json({ ok: true });
  } catch (e) {
    console.error('[feed-it] delete failed:', e);
    res.status(500).json({ error: 'Could not delete fed brand.' });
  }
});

app.get('/api/ai/feed-it/captions', requireUser, burstLimit, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) {
    return res.status(403).json({ error: 'Feed It is only available to authorized team accounts.' });
  }
  try {
    await hydrateFedBrandsFromCloud();
    const { listEditableCaptionBrands } = await import('./brand-memory/index.js');
    res.json({ brands: listEditableCaptionBrands() });
  } catch (e) {
    console.error('[feed-it] caption list failed:', e);
    res.status(500).json({ error: 'Could not load saved caption data.' });
  }
});

app.patch('/api/ai/feed-it/captions/:brandId', requireUser, burstLimit, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) {
    return res.status(403).json({ error: 'Feed It is only available to authorized team accounts.' });
  }
  try {
    await hydrateFedBrandsFromCloud();
    const { updateSavedCaptionData } = await import('./brand-memory/index.js');
    const brand = updateSavedCaptionData(String(req.params.brandId || ''), req.body || {});
    const cloudSaved = await syncFedBrandsToCloud();
    res.json({ ok: true, brand: { ...brand, persisted: cloudSaved ? 'cloud' : 'local' } });
  } catch (e) {
    console.error('[feed-it] caption update failed:', e);
    res.status(400).json({ error: e?.message || 'Could not update saved caption data.' });
  }
});

// Meta deauthorize callback: fired when a user removes Drift Post from their
// Facebook settings. Verifies the signed_request, purges stored Meta tokens
// we can attribute, and returns the confirmation Meta's review expects.
function requireMetaSignedRequest(req, res, next) {
  try {
    const secret = process.env.META_APP_SECRET || '';
    const [sig, payload] = String(req.body?.signed_request || '').split('.');
    if (!sig || !payload || !secret) throw new Error('bad request');
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error('bad signature');
    req.metaSignedPayload = JSON.parse(Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return next();
  } catch {
    return res.status(400).json({ error: 'Invalid signed request' });
  }
}

app.post('/api/meta/deauthorize', callbackLimit, express.urlencoded({ extended: false }), requireMetaSignedRequest, async (req, res) => {
  const fbUserId = String(req.metaSignedPayload?.user_id || '');
  // We store Page/IG ids, not the app-scoped user id, so attribute by
  // attempting token invalidation per Meta connection is not possible here;
  // purge nothing blindly â€” user-bound rows are removed via Disconnect or
  // the deletion email flow. Log for audit and confirm receipt to Meta.
  console.log(`Meta deauthorize: app user ${fbUserId} revoked access`);
  const code = crypto.randomUUID().slice(0, 8);
  res.json({
    url: `${FRONTEND_HOME}/#/data-deletion?code=${code}`,
    confirmation_code: code,
  });
});

// First configured origin only â€” FRONTEND_URL may hold a comma list for
// CORS, but redirects need exactly one home. The fallback keeps OAuth
// callbacks alive (redirect, not crash) even if the env var is unset.
const FRONTEND_HOME = String(process.env.FRONTEND_URL || 'https://driftpostpage.vercel.app').split(',')[0].trim() || 'https://driftpostpage.vercel.app';
function safeFrontendRedirect(res, targetUrl) {
  try {
    const allowedOrigin = new URL(FRONTEND_HOME).origin;
    const parsed = new URL(String(targetUrl || FRONTEND_HOME), FRONTEND_HOME);
    if (parsed.origin === allowedOrigin && parsed.pathname.startsWith('/')) {
      return res.redirect(parsed.toString());
    }
  } catch {}
  return res.redirect(FRONTEND_HOME);
}
// Single-use OAuth states: verifyState checks signature + expiry; this map
// additionally burns each nonce so a captured callback URL can't be replayed
// to attach someone else's channel to the attacker's account.
const usedStates = new Map();
function burnState(state) {
  const n = String(state?.nonce || '');
  if (!n) throw new Error('Invalid OAuth state');
  const now = Date.now();
  for (const [k, exp] of usedStates) if (exp < now) usedStates.delete(k);
  if (usedStates.has(n)) throw new Error('OAuth link already used â€” start over.');
  usedStates.set(n, state.exp || now + 10 * 60 * 1000);
}

// --- OAuth: YouTube (Google) ---
app.get('/api/intake/drive/status', requireUser, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) return res.status(403).json({ error: 'Private team access required.' });
  const { data, error } = await supabase.from('google_drive_intake_connections')
    .select('google_email, drive_folder_id, status, updated_at').eq('user_id', req.user.id).maybeSingle();
  if (error) return res.status(503).json({ error: 'Drive intake is not initialized yet. Apply the Google Drive intake migration, then retry.' });
  const scanError = getDriveScanError(req.user.id);
  res.json({ configured: true, connected: data?.status === 'connected', google_email: data?.google_email || null,
    folder_id: data?.drive_folder_id || process.env.DRIFTPOST_DRIVE_FOLDER_ID || null,
    folder_url: data?.drive_folder_id ? `https://drive.google.com/drive/folders/${encodeURIComponent(data.drive_folder_id)}` : null,
    ...(scanError ? { error: scanError } : {}),
    updated_at: data?.updated_at || null });
});

app.post('/api/intake/drive/connect', requireUser, oauthLimit, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) return res.status(403).json({ error: 'Private team access required.' });
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET || !process.env.GOOGLE_REDIRECT_URI) {
    return res.status(503).json({ error: 'Google OAuth is not configured on the Driftpost server.' });
  }
  const folderId = String(process.env.DRIFTPOST_DRIVE_FOLDER_ID || '').trim();
  if (!folderId) return res.status(503).json({ error: 'Set DRIFTPOST_DRIVE_FOLDER_ID on the Driftpost API first.' });
  const state = signState({ purpose: 'google-drive-intake', userId: req.user.id, nonce: crypto.randomUUID(), exp: Date.now() + 10 * 60 * 1000 });
  res.json({ url: driveIntakeAuthorizationUrl(state) });
});

app.post('/api/intake/drive/disconnect', requireUser, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) return res.status(403).json({ error: 'Private team access required.' });
  const { error } = await supabase.from('google_drive_intake_connections').update({ status: 'disconnected', encrypted_tokens: null, updated_at: new Date().toISOString() }).eq('user_id', req.user.id);
  if (error) return res.status(503).json({ error: 'Could not disconnect Drive intake.' });
  res.json({ ok: true });
});

app.get('/api/intake/drive/jobs', requireUser, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) return res.status(403).json({ error: 'Private team access required.' });
  if (String(req.query?.scan || '') === '1') {
    try { await triggerDriveScan(supabase, req.user.id); } catch {}
  }
  const { data, error } = await supabase.from('google_drive_video_jobs')
    .select('id, file_name, mime_type, file_size, account_name, platforms, status, error, result, created_at, updated_at')
    .eq('owner_user_id', req.user.id).order('created_at', { ascending: false }).limit(200);
  if (error) return res.status(503).json({ error: 'Drive intake jobs are not initialized yet. Apply the Google Drive intake migration, then retry.' });
  const scanError = getDriveScanError(req.user.id);
  res.json({ jobs: data || [], ...(scanError ? { scan_error: scanError } : {}) });
});

app.post('/api/intake/direct', requireUser, upload.fields([{ name: 'media', maxCount: 10 }, { name: 'cover', maxCount: 1 }]), async (req, res) => {
  const mediaFiles = Array.isArray(req.files?.media) ? req.files.media : [];
  const coverFile = Array.isArray(req.files?.cover) ? req.files.cover[0] || null : null;
  if (!canUsePrivateBrandData(req.user)) {
    for (const f of [...mediaFiles, ...(coverFile ? [coverFile] : [])]) if (f?.path) fs.rm(f.path, { force: true }).catch(() => {});
    return res.status(403).json({ error: 'Private team access required.' });
  }
  try {
    const scheduledAtRaw = String(req.body?.scheduledAt || '').trim();
    let scheduledAt = '';
    if (scheduledAtRaw) {
      const parsedMs = Date.parse(scheduledAtRaw);
      if (!Number.isFinite(parsedMs) || parsedMs < Date.now() - 60_000) {
        return res.status(400).json({ error: 'Choose a valid future date and time to schedule.' });
      }
      scheduledAt = new Date(parsedMs).toISOString();
    }
    const repeatEveryDays = Math.max(0, Math.min(365, parseInt(req.body?.repeatEveryDays || '0', 10) || 0));
    const repeatRemaining = repeatEveryDays > 0 ? Math.max(1, Math.min(50, parseInt(req.body?.repeatRemaining || '1', 10) || 1)) : 0;
    let customCaptions = null;
    if (req.body?.captions) {
      try {
        const parsedCaps = typeof req.body.captions === 'string' ? JSON.parse(req.body.captions) : req.body.captions;
        if (parsedCaps && typeof parsedCaps === 'object') customCaptions = parsedCaps;
      } catch {}
    }
    const out = await enqueueDirectUpload(supabase, req.user.id, mediaFiles, String(req.body?.description || ''), {
      coverFile,
      scheduledAt,
      repeatEveryDays,
      repeatRemaining,
      customCaptions,
      accountGroupId: String(req.body?.accountGroupId || '').slice(0, 80),
      folderName: String(req.body?.folderName || '').trim().slice(0, 120),
    });
    res.json(out);
  } catch (e) {
    res.status(400).json({ error: e?.message || 'Could not queue your upload.' });
  }
});

app.post('/api/intake/preview-captions', requireUser, upload.fields([{ name: 'images', maxCount: 10 }, { name: 'video', maxCount: 1 }]), async (req, res) => {
  const imageFiles = Array.isArray(req.files?.images) ? req.files.images : [];
  const videoFile = Array.isArray(req.files?.video) ? req.files.video[0] || null : null;
  const cleanup = async () => {
    for (const f of [...imageFiles, ...(videoFile ? [videoFile] : [])]) {
      if (f?.path) await fs.rm(f.path, { force: true }).catch(() => {});
    }
  };
  if (!canUsePrivateBrandData(req.user)) {
    await cleanup();
    return res.status(403).json({ error: 'Private team access required.' });
  }
  try {
    const fileName = String(req.body?.fileName || videoFile?.originalname || imageFiles[0]?.originalname || '').trim();
    const description = String(req.body?.description || '').trim();
    const isVideo = Boolean(videoFile) || req.body?.isVideo === '1';
    const frameImages = await Promise.all(imageFiles.slice(0, 8).map(async (file) => ({
      name: file.originalname,
      mimetype: file.mimetype,
      base64: (await fs.readFile(file.path)).toString('base64'),
      detail: isVideo ? 'low' : 'high',
    })));
    let transcript = '';
    if (videoFile) {
      try {
        const spoken = await transcribeVideo(videoFile.path, videoFile.originalname, videoFile.mimetype);
        transcript = spoken?.text || '';
      } catch (err) {
        console.warn('[intake-preview] video transcription skipped:', String(err?.message || err).slice(0, 200));
      }
    }
    const target = await resolveIntakePreviewTarget(supabase, req.user.id, {
      fileName,
      frames: frameImages,
      transcript,
      accountGroupId: String(req.body?.accountGroupId || '').slice(0, 80),
    });
    const out = await generateCaptions(description, {
      brand: target.brand?.name || '',
      brandId: target.brand?.id || '',
      allowPrivateBrandData: Boolean(target.brand?.id),
      transcript,
      platforms: target.platforms,
      video_frame_analysis: isVideo,
      images: frameImages,
    });
    res.json({
      brand: target.brand,
      platforms: target.platforms,
      destinations: target.destinations,
      instagramTags: target.instagramTags,
      transcript,
      captions: out.captions || out,
    });
  } catch (e) {
    console.warn('[intake-preview] failed:', String(e?.message || e).slice(0, 300));
    res.status(e?.status || 400).json({ error: e?.message || 'Could not analyze media and generate captions.' });
  } finally {
    await cleanup();
  }
});

app.post('/api/intake/drive/jobs/:jobId/retry', requireUser, strictBurstLimit, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) return res.status(403).json({ error: 'Private team access required.' });
  try {
    const result = await retryIntakeJob(supabase, req.user.id, String(req.params.jobId || ''), {
      confirmedUncertain: req.body?.confirmed_uncertain === true,
    });
    res.json(result);
  } catch (error) {
    res.status(error.cause?.status || 500).json({ error: error.message || 'Could not retry this job.', code: error.cause?.code || 'RETRY_FAILED' });
  }
});

app.post('/api/intake/drive/jobs/:jobId/stop', requireUser, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) return res.status(403).json({ error: 'Private team access required.' });
  const jobId = String(req.params.jobId || '');
  const { data: job, error: jobError } = await supabase.from('google_drive_video_jobs')
    .select('id, owner_user_id, status, result, updated_at')
    .eq('id', jobId).eq('owner_user_id', req.user.id).maybeSingle();
  if (jobError) return res.status(503).json({ error: 'Could not load this job.' });
  if (!job) return res.status(404).json({ error: 'Job not found.' });
  if (['completed', 'stopped'].includes(job.status)) {
    return res.status(409).json({ error: 'This post has already finished or been stopped.' });
  }
  if (job.status === 'publishing') {
    const destinations = Array.isArray(job.result?.destinations) ? job.result.destinations.map((d) => d.id).filter(Boolean) : [];
    const { data: rows } = destinations.length
      ? await supabase.from('scheduled_posts').select('id, status, updated_at').in('id', destinations)
      : { data: [] };
    const staleBefore = Date.now() - 2 * 60 * 1000;
    const activelyPublishing = (rows || []).some((r) => r.status === 'publishing' && Date.parse(r.updated_at || 0) > staleBefore);
    if (activelyPublishing) {
      return res.status(409).json({ error: 'Already publishing to the platforms â€” too late to stop.' });
    }
    if (destinations.length) {
      await supabase.from('scheduled_posts')
        .update({ status: 'failed', error: 'Stopped by user.', updated_at: new Date().toISOString() })
        .in('id', destinations)
        .in('status', ['scheduled', 'publishing']);
    }
  }
  const nowIso = new Date().toISOString();
  const { error: updateError } = await supabase.from('google_drive_video_jobs').update({
    status: 'stopped',
    error: 'Stopped by user.',
    result: { ...(job.result || {}), progress: { stage: 'stopped', detail: 'Stopped by user', percent: 100, updated_at: nowIso } },
    updated_at: nowIso,
  }).eq('id', jobId).eq('owner_user_id', req.user.id);
  if (updateError) return res.status(503).json({ error: 'Could not stop this job.' });
  if (Array.isArray(job.result?.direct_storage_paths) && job.result.direct_storage_paths.length) {
    await supabase.storage.from(process.env.MEDIA_BUCKET || 'driftpost-media').remove(job.result.direct_storage_paths).catch(() => {});
  }
  res.json({ ok: true, status: 'stopped' });
});

const LEGACY_BRAND_REVIEW_ERROR = 'Automatic brand verification stopped the post, but Driftpost could not save the result.';
const hasBrandReviewData = (job) => !['stopped', 'send'].includes(job?.result?.review_decision?.action) && (
  job?.result?.review || Array.isArray(job?.result?.brand_reviews) || (
    job?.status === 'failed' && String(job?.error || '').includes(LEGACY_BRAND_REVIEW_ERROR)
  )
);

app.post('/api/intake/drive/jobs/:jobId/review', requireUser, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) return res.status(403).json({ error: 'Private team access required.' });
  const jobId = String(req.params.jobId || '');
  const { data: job, error: jobError } = await supabase.from('google_drive_video_jobs')
    .select('id, owner_user_id, status, result, account_name, error')
    .eq('id', jobId).eq('owner_user_id', req.user.id).maybeSingle();
  if (jobError) return res.status(503).json({ error: 'Could not load this review item.' });
  if (!job || !['review', 'failed'].includes(job.status) || !hasBrandReviewData(job)) return res.status(409).json({ error: 'This item is no longer awaiting a brand decision.' });
  const action = String(req.body?.action || '');
  if (action === 'stop') {
    const result = { ...job.result, review_decision: { action: 'stopped', user_id: req.user.id, decided_at: new Date().toISOString() } };
    const update = await supabase.from('google_drive_video_jobs').update({
      status: 'stopped', error: null,
      result,
      updated_at: new Date().toISOString(),
    }).eq('id', job.id).eq('owner_user_id', req.user.id).in('status', ['review', 'failed']);
    if (update.error) {
      // Migration 015 adds `stopped`; remain functional on an older schema by
      // storing the decision in the existing `failed` status instead.
      const fallback = await supabase.from('google_drive_video_jobs').update({
        status: 'failed', error: null, result, updated_at: new Date().toISOString(),
      }).eq('id', job.id).eq('owner_user_id', req.user.id).in('status', ['review', 'failed']);
      if (fallback.error) return res.status(503).json({ error: 'Could not stop this intake job.' });
    }
    return res.json({ ok: true, status: 'stopped' });
  }
  if (action !== 'send') return res.status(400).json({ error: 'Choose Send or Stop.' });

  if (!await hydrateFedBrandsFromCloud()) {
    return res.status(503).json({ error: 'Saved brand profiles could not be loaded. Please retry before sending.' });
  }
  const brandId = String(req.body?.brand_id || '').slice(0, 160);
  const connectionIds = [...new Set((Array.isArray(req.body?.connection_ids) ? req.body.connection_ids : []).map((id) => String(id || '')).filter(Boolean))];
  if (!brandId || !connectionIds.length || connectionIds.length > 25) return res.status(400).json({ error: 'Choose a saved brand and at least one connected destination.' });
  const { getBrandById } = await import('./brand-memory/index.js');
  const brand = getBrandById(brandId);
  if (!brand) return res.status(400).json({ error: 'That saved brand profile is no longer available. Refresh and choose another.' });
  const { data: connections, error: connectionError } = await supabase.from('platform_connections')
    .select('id, platform, account_name').eq('user_id', req.user.id).in('id', connectionIds);
  if (connectionError) return res.status(503).json({ error: 'Could not verify the selected publishing accounts.' });
  if (!connections || connections.length !== connectionIds.length) return res.status(400).json({ error: 'One or more selected accounts are unavailable or belong to another user.' });
  const captions = req.body?.captions && typeof req.body.captions === 'object' ? req.body.captions : {};
  const platforms = [...new Set(connections.map((item) => String(item.platform || '').toLowerCase()))];
  if (platforms.some((platform) => !['youtube', 'instagram', 'facebook', 'x'].includes(platform))) return res.status(400).json({ error: 'A selected platform is not supported for this workflow.' });
  for (const platform of platforms) {
    const text = platform === 'instagram' ? captions.instagram?.caption
      : platform === 'facebook' ? captions.facebook?.message
        : platform === 'youtube' ? captions.youtube?.description : captions.x?.text;
    if (!String(text || '').trim()) return res.status(400).json({ error: `Add a caption for ${platform} before sending.` });
    if (platform === 'instagram' && String(text).length > 2200) return res.status(400).json({ error: 'Instagram captions must be 2,200 characters or fewer.' });
    if (platform === 'x' && Array.from(String(text)).length > 280) return res.status(400).json({ error: 'X captions must be 280 characters or fewer.' });
    if (platform === 'youtube' && (!String(captions.youtube?.title || '').trim() || String(captions.youtube.title).length > 100)) return res.status(400).json({ error: 'Add a YouTube title of 100 characters or fewer.' });
  }
  const { getAssignedInstagramTags } = await import('./brand-routing.js');
  const rawTags = Array.isArray(req.body?.instagram_tags)
    ? req.body.instagram_tags.join(',')
    : typeof req.body?.instagram_tags === 'string'
      ? req.body.instagram_tags
      : '';
  const parsedManualTags = rawTags ? parseInstagramCollaborators(rawTags).usernames : [];
  const autoTags = getAssignedInstagramTags({ brandId: brand.id, brandName: brand.name, accounts: connections });
  const instagramTags = (parsedManualTags.length ? parsedManualTags : autoTags).slice(0, 3);
  const reviewApproval = {
    approved: true,
    approved_by: req.user.id,
    approved_at: new Date().toISOString(),
    brand_id: brand.id,
    captions,
    ...(instagramTags.length ? { instagram_tags: instagramTags } : {}),
  };
  const target = {
    brand_id: brand.id,
    brand_name: brand.name,
    destination_connection_ids: connectionIds,
    ...(instagramTags.length ? { instagram_tags: instagramTags } : {}),
  };
  const { error: updateError } = await supabase.from('google_drive_video_jobs').update({
    account_name: brand.name, platforms, status: 'queued', error: null,
    result: { ...job.result, target_brands: [target], brand_id: brand.id, ...(instagramTags.length ? { instagram_tags: instagramTags } : {}), destination_connection_ids: connectionIds, review_approval: reviewApproval, review_decision: { action: 'send', user_id: req.user.id, decided_at: reviewApproval.approved_at } },
    updated_at: new Date().toISOString(),
  }).eq('id', job.id).eq('owner_user_id', req.user.id).in('status', ['review', 'failed']);
  if (updateError) return res.status(503).json({ error: 'Could not queue this approved post. Retry once the service is available.' });
  return res.json({ ok: true, status: 'queued' });
});

app.get('/api/intake/drive/jobs/:jobId/media', requireUser, async (req, res) => {
  if (!canUsePrivateBrandData(req.user)) return res.status(403).json({ error: 'Private team access required.' });
  const { data: job, error } = await supabase.from('google_drive_video_jobs')
    .select('id, drive_file_id, owner_user_id, status, file_name, result, error')
    .eq('id', req.params.jobId).eq('owner_user_id', req.user.id).maybeSingle();
  if (error) return res.status(503).json({ error: 'Could not load this private review item.' });
  if (!job) return res.status(404).json({ error: 'Review item not found.' });
  if (!['review', 'failed'].includes(job.status) || !(hasBrandReviewData(job) || job.result?.review)) return res.status(409).json({ error: 'This media is not waiting for a brand decision.' });
  try {
    let mediaJob = job;
    let mediaName = job.file_name || 'review-video.mp4';
    if (job.result?.media_kind === 'carousel') {
      const index = Number.parseInt(String(req.query.index || '0'), 10);
      const item = job.result?.source_drive_files?.[index];
      if (!Number.isInteger(index) || index < 0 || !item) return res.status(400).json({ error: 'Carousel image index is invalid.' });
      mediaJob = { ...job, drive_file_id: item.id };
      mediaName = item.name || `carousel-${index + 1}.jpg`;
    }
    const upstream = await getDriveReviewFile(supabase, mediaJob);
    res.setHeader('Content-Disposition', `inline; filename="${String(mediaName).replace(/[\r\n"\\]/g, '_').slice(0, 180)}"`);
    streamDriveReviewFile(upstream, res);
  } catch (mediaError) {
    if (!res.headersSent) res.status(502).json({ error: String(mediaError?.message || 'Could not load this video for review.').slice(0, 300) });
    else res.destroy(mediaError);
  }
});

app.post('/api/oauth/youtube/start', requireUser, oauthLimit, (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID) return res.status(503).json({ error: 'YouTube OAuth not configured' });
  res.json({ url: youtubeAuthorizationUrl(signState({ userId: req.user.id, nonce: crypto.randomUUID(), exp: Date.now() + 10 * 60 * 1000 })) });
});

app.get('/api/oauth/youtube/callback', callbackLimit, async (req, res) => {
  const back = new URL(FRONTEND_HOME);
  try {
    if (req.query.error) throw new Error(String(req.query.error_description || req.query.error));
    const state = verifyState(req.query.state);
    burnState(state);
    const tokens = await exchangeGoogleCode(String(req.query.code || ''));
    if (state.purpose === 'google-drive-intake') {
      const identity = await getGoogleIdentity(tokens.access_token);
      if (!identity.verified || identity.email !== 'famebros.studio@gmail.com') {
        throw new Error('Connect the Drive owned by famebros.studio@gmail.com.');
      }
      if (!tokens.refresh_token) throw new Error('Google did not return a refresh token. Remove Driftpost access from your Google account and connect again.');
      const folderId = String(process.env.DRIFTPOST_DRIVE_FOLDER_ID || '').trim();
      const { error: saveError } = await supabase.from('google_drive_intake_connections').upsert({
        user_id: state.userId,
        google_email: identity.email,
        drive_folder_id: folderId,
        encrypted_tokens: encryptJson({ access_token: tokens.access_token, refresh_token: tokens.refresh_token }),
        token_expires_at: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null,
        status: 'connected', updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
      if (saveError) throw saveError;
      back.searchParams.set('connected', 'google-drive-intake');
      return safeFrontendRedirect(res, back);
    }
    const ch = await getYouTubeChannel(tokens.access_token);
    const { error } = await supabase.from('platform_connections').upsert({
      user_id: state.userId, platform: 'youtube', platform_account_id: ch.id,
      account_name: ch.name, avatar_url: ch.avatar_url,
      encrypted_tokens: encryptJson({ access_token: tokens.access_token, refresh_token: tokens.refresh_token }),
      token_expires_at: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,platform,platform_account_id' });
    if (error) throw error;
    back.searchParams.set('connected', `youtube (${ch.name})`);
  } catch (e) { back.searchParams.set('oauth_error', e.message); }
  safeFrontendRedirect(res, back);
});

// --- OAuth: Meta (Facebook: regular Login / Instagram: Login for Business) ---
app.post('/api/oauth/facebook/start', requireUser, oauthLimit, (req, res) => {
  if (!process.env.META_APP_ID || !process.env.META_APP_SECRET || !process.env.META_REDIRECT_URI) {
    return res.status(503).json({ error: 'Meta/Facebook is not configured on the API yet. Set META_APP_ID, META_APP_SECRET and META_REDIRECT_URI in the API environment, then redeploy.' });
  }
  const state = signState({ userId: req.user.id, platform: 'facebook', nonce: crypto.randomUUID(), exp: Date.now() + 10 * 60 * 1000 });
  res.json({ url: facebookAuthorizationUrl(state) });
});
app.post('/api/oauth/instagram/start', requireUser, oauthLimit, (req, res) => {
  if (!process.env.META_APP_ID || !process.env.META_APP_SECRET || !process.env.META_REDIRECT_URI) {
    return res.status(503).json({ error: 'Meta/Instagram is not configured on the API yet. Set META_APP_ID, META_APP_SECRET and META_REDIRECT_URI in the API environment, then redeploy.' });
  }
  if (!process.env.META_CONFIG_ID) return res.status(503).json({ error: 'Instagram needs a Business Login configuration ID (META_CONFIG_ID). Create a Facebook Login for Business configuration in Meta and set META_CONFIG_ID on the API.' });
  res.json({ url: metaBusinessLoginUrl(signState({ userId: req.user.id, nonce: crypto.randomUUID(), exp: Date.now() + 10 * 60 * 1000 })) });
});

app.get('/api/oauth/meta/callback', callbackLimit, async (req, res) => {
  const back = new URL(FRONTEND_HOME);
  back.pathname = '/console/accounts';
  try {
    const metaError = String(req.query.error_description || req.query.error_message || req.query.error || '');
    const errorCode = String(req.query.error_code || '');
    if (metaError || errorCode) {
      if (/cancel|4201|access_denied/i.test(`${metaError} ${errorCode}`)) {
        back.searchParams.set('oauth_error', 'Facebook login was cancelled or did not finish. No account was added. Try again; if it keeps looping, ask the administrator to check the Facebook Login configuration and approved permissions.');
        return safeFrontendRedirect(res, back);
      }
      throw new Error(metaError || `Meta login failed (code ${errorCode}).`);
    }
    const state = verifyState(req.query.state);
    burnState(state);
    if (state.platform === 'meta-ads') {
      back.pathname = '/console/automations';
    }
    if (!req.query.code) throw new Error('Meta did not return an authorization code. No account was added. Please try connecting again.');
    const short = await exchangeMetaCode(String(req.query.code || ''));
    const long = await longLivedToken(short.access_token);
    const userToken = long.access_token;
    if (state.platform === 'meta-ads') {
      const me = await fetchMetaMe(userToken);
      const expiresAt = long.expires_in
        ? new Date(Date.now() + Number(long.expires_in) * 1000).toISOString()
        : null;
      const { error: adConnErr } = await supabase.from('meta_ad_connections').upsert({
        user_id: state.userId,
        meta_user_id: String(me.id),
        account_name: String(me.name || 'Meta Ads Account'),
        encrypted_tokens: encryptJson({ access_token: userToken }),
        token_expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,meta_user_id' });
      if (adConnErr) {
        throw new Error(`Connected to Meta Ads (${me.name || me.id}) but could not save credentials. Apply migration 019_meta_ads_automation.sql.`);
      }
      back.searchParams.set('connected', 'meta-ads');
      return safeFrontendRedirect(res, back);
    }
    const connectingFacebook = state.platform === 'facebook';
    const pages = await getMetaPages(userToken, { includeInstagram: !connectingFacebook });
    if (!pages.length) throw new Error('Meta login succeeded, but it returned no Facebook Pages. Connect a Facebook Page that this profile can access (a personal profile alone cannot publish). For Instagram publishing, switch Instagram to a Business or Creator account and link it to that Page.');
    if (!connectingFacebook && !pages.some((page) => page.instagram_business_account?.id)) {
      throw new Error('Meta returned Pages but no linked Instagram Business or Creator account. Link the Instagram account to a Page, grant that Page in the Instagram login, and reconnect Instagram.');
    }
    let pageCount = 0;
    let igCount = 0;
    for (const page of pages.slice(0, 200)) {
      if (!page.access_token) continue;
      // Each Meta login configuration can grant different Page permissions.
      // Never overwrite a Facebook publishing token with an Instagram login
      // token (or an Instagram automation token with a Facebook login token).
      if (connectingFacebook) {
        const { error: pageSaveError } = await supabase.from('platform_connections').upsert({
          user_id: state.userId, platform: 'facebook', platform_account_id: page.id,
          account_name: page.name, avatar_url: null,
          encrypted_tokens: encryptJson({ access_token: page.access_token }),
          token_expires_at: null, updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id,platform,platform_account_id' });
        if (pageSaveError) {
          console.error('[meta] Could not save Facebook Page connection:', page.name, pageSaveError.message);
          throw new Error(`Meta found ${page.name || 'a Facebook Page'} but Driftpost could not save it. Try connecting again.`);
        }
        pageCount++;
      }
      const ig = page.instagram_business_account;
      if (!connectingFacebook && ig?.id) {
        igCount++;
        const { error: igSaveError } = await supabase.from('platform_connections').upsert({
          user_id: state.userId, platform: 'instagram', platform_account_id: ig.id,
          account_name: ig.username ? `@${ig.username}` : page.name, avatar_url: null,
          encrypted_tokens: encryptJson({ access_token: page.access_token, page_id: page.id }),
          token_expires_at: null, updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id,platform,platform_account_id' });
        if (igSaveError) {
          console.error('[meta] Could not save Instagram connection:', ig.username || ig.id, igSaveError.message);
          throw new Error(`Meta found ${ig.username ? `@${ig.username}` : 'an Instagram account'} on ${page.name || 'a Page'}, but Driftpost could not save it. Try connecting again.`);
        }
      }
    }
    if (connectingFacebook && !pageCount) throw new Error('Meta returned Pages without a usable Page access token. Grant this profile Page access with the Create content task, approve the requested Page permissions, and reconnect Facebook.');
    if (!connectingFacebook && !igCount) throw new Error('Meta returned no linked Instagram account with a usable Page access token. Check the Page connection and Instagram login grants, then reconnect Instagram.');
    const igNames = pages.slice(0, 200).map((page) => page.instagram_business_account?.username)
      .filter(Boolean).map((username) => `@${username}`);
    const shownIgNames = igNames.slice(0, 6);
    const igLabel = shownIgNames.length
      ? ` (${shownIgNames.join(', ')}${igNames.length > shownIgNames.length ? `, +${igNames.length - shownIgNames.length} more` : ''})`
      : '';
    const pageNames = pages.slice(0, 6).map((page) => page.name).filter(Boolean);
    const pageLabel = pageNames.length
      ? `; Pages: ${pageNames.join(', ')}${pages.length > pageNames.length ? ', â€¦' : ''}`
      : '';
    back.searchParams.set('connected', 'meta');
    back.searchParams.set('connected_details', connectingFacebook
      ? `${pageCount} Facebook Page${pageCount === 1 ? '' : 's'} connected${pageLabel}`
      : `${igCount} Instagram account${igCount === 1 ? '' : 's'} found${igLabel}`);
  } catch (e) { back.searchParams.set('oauth_error', metaConnectionErrorMessage(e)); }
  safeFrontendRedirect(res, back);
});

// --- OAuth: X ---
app.post('/api/oauth/x/start', requireUser, oauthLimit, (req, res) => {
  if (!process.env.X_CLIENT_ID || !process.env.X_CLIENT_SECRET || !process.env.X_REDIRECT_URI) {
    return res.status(503).json({ error: 'X OAuth is not configured yet' });
  }
  const pkce = createPkcePair();
  const state = signState({
    userId: req.user.id,
    nonce: crypto.randomUUID(),
    pkce: encryptJson({ verifier: pkce.verifier }),
    exp: Date.now() + 10 * 60 * 1000,
  });
  res.json({ url: xAuthorizationUrl(state, pkce.challenge) });
});

app.get('/api/oauth/x/callback', callbackLimit, async (req, res) => {
  const back = new URL(FRONTEND_HOME);
  try {
    if (!process.env.X_CLIENT_ID || !process.env.X_CLIENT_SECRET || !process.env.X_REDIRECT_URI) {
      throw new Error('X OAuth is not configured yet');
    }
    if (req.query.error) throw new Error(String(req.query.error_description || req.query.error));
    const state = verifyState(req.query.state);
    burnState(state);
    const { verifier } = decryptJson(state.pkce);
    const tokens = await exchangeXCode(String(req.query.code || ''), verifier);
    const account = await getXUser(tokens.access_token);
    const { error } = await supabase.from('platform_connections').upsert({
      user_id: state.userId, platform: 'x', platform_account_id: account.id,
      account_name: account.name, avatar_url: account.avatar_url,
      encrypted_tokens: encryptJson({ access_token: tokens.access_token, refresh_token: tokens.refresh_token }),
      token_expires_at: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,platform,platform_account_id' });
    if (error) throw error;
    back.searchParams.set('connected', 'x');
  } catch (e) { back.searchParams.set('oauth_error', e.message); }
  safeFrontendRedirect(res, back);
});

// --- Unified publish: youtube | facebook | instagram | x ---
// Accepts up to 20 `media` files (Facebook carousel); platform caps are validated below.
const publishUpload = upload.fields([
  { name: 'media', maxCount: 20 },
  { name: 'instagram_media', maxCount: 20 },
  { name: 'facebook_media', maxCount: 20 },
  { name: 'thumbnail', maxCount: 1 },
  { name: 'cover_instagram', maxCount: 1 },
  { name: 'cover_facebook', maxCount: 1 },
]);
async function magicIsImage(filePath) {
  const head = Buffer.alloc(12);
  const fh = await fs.open(filePath, 'r').catch(() => null);
  if (!fh) return false;
  await fh.read(head, 0, 12, 0).catch(() => {});
  await fh.close().catch(() => {});
  return (
    (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) || // JPEG
    (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) || // PNG
    (head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46) || // GIF
    (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') || // WEBP
    (head.toString('ascii', 4, 8) === 'ftyp' && /^(?:avif|avis|heic|heix|hevc|hevx|mif1|msf1)$/.test(head.toString('ascii', 8, 12))) || // AVIF/HEIF
    (head[0] === 0x42 && head[1] === 0x4d) // BMP
  );
}

function imageBufferMatches(bytes) {
  const head = Buffer.from(bytes).subarray(0, 12);
  return (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)
    || (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47)
    || head.toString('ascii', 0, 3) === 'GIF'
    || (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP')
    || (head.toString('ascii', 4, 8) === 'ftyp' && /^(?:avif|avis|heic|heix|hevc|hevx|mif1|msf1)$/.test(head.toString('ascii', 8, 12)))
    || (head[0] === 0x42 && head[1] === 0x4d);
}

function videoBufferMatches(bytes, mimetype) {
  const head = Buffer.from(bytes).subarray(0, 16);
  const isIsoBmff = head.toString('ascii', 4, 8) === 'ftyp';
  const isWebm = head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
  const isOgg = head.toString('ascii', 0, 4) === 'OggS';
  const isAvi = head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'AVI ';
  const isMpeg = head[0] === 0 && head[1] === 0 && head[2] === 1 && (head[3] === 0xba || head[3] === 0xb3);
  if (['video/mp4', 'video/quicktime', 'video/x-m4v', 'video/3gpp', 'video/3gpp2'].includes(mimetype)) return isIsoBmff;
  if (['video/webm', 'video/x-matroska'].includes(mimetype)) return isWebm;
  if (mimetype === 'video/ogg') return isOgg;
  if (mimetype === 'video/x-msvideo') return isAvi;
  if (mimetype === 'video/mpeg') return isMpeg;
  return false;
}

async function magicIsVideo(filePath, mimetype) {
  const head = Buffer.alloc(16);
  const fh = await fs.open(filePath, 'r').catch(() => null);
  if (!fh) return false;
  await fh.read(head, 0, head.length, 0).catch(() => {});
  await fh.close().catch(() => {});
  return videoBufferMatches(head, mimetype);
}
app.post('/api/publish', requireUser, publishRequestBurstLimit, publishQueueLimit, publishUpload, async (req, res) => {
  const platform = String(req.body.platform || '').slice(0, 32);
  const connectionId = String(req.body.connection_id || '').slice(0, 128);
  const files = [...(req.files?.media || []), ...(req.file ? [req.file] : [])];
  const instagramFiles = req.files?.instagram_media || [];
  const facebookFiles = req.files?.facebook_media || [];
  const thumbFile = req.files?.thumbnail?.[0] || null;
  const coverFiles = { instagram: req.files?.cover_instagram?.[0] || null, facebook: req.files?.cover_facebook?.[0] || null };
  const cleanup = async () => {
    for (const f of [...files, ...instagramFiles, ...facebookFiles, ...(thumbFile ? [thumbFile] : []), ...Object.values(coverFiles).filter(Boolean)]) await fs.unlink(f.path).catch(() => {});
  };
  if (!['youtube', 'facebook', 'instagram', 'x'].includes(platform)) {
    await cleanup();
    return res.status(400).json({ error: 'Pick YouTube, Instagram, Facebook or X' });
  }
  const idempotencyKey = String(req.get('idempotency-key') || req.body?.idempotency_key || '').trim().slice(0, 128);
  const earlyDup = idempotencyKey ? findDuplicatePublishJob(req.user.id, idempotencyKey, '') : null;
  if (earlyDup) {
    await cleanup();
    return res.status(202).json({ job: earlyDup, deduplicated: true });
  }
  // Hosted media references must point to random object keys inside the
  // authenticated user's private storage folder. Meta gets short-lived URLs;
  // YouTube and X download the same object to a bounded local temp file.
  if (req.body.hasPreuploadedMedia === '1') {
    if (files.length) {
      await cleanup();
      return res.status(400).json({ error: 'Stored media must not be combined with another file upload.' });
    }
    let count = 0;
    for (let index = 0; index < 20; index++) {
      const objectPath = String(req.body[`mediaPath${index}`] || '');
      if (!objectPath) break;
      const mimetype = String(req.body[`mediaType${index}`] || '').toLowerCase();
      const name = String(req.body[`mediaName${index}`] || `media_${index}`).slice(0, 240);
      const size = Number(req.body[`mediaSize${index}`]);
      if (!isValidPreuploadedMedia(req.user.id, { path: objectPath, mimetype, size }, MAX_UPLOAD_BYTES)) {
        await cleanup();
        return res.status(400).json({ error: 'Stored media reference is invalid. Re-upload the media and try again.' });
      }
      // Mint a short-lived URL only when the publisher starts the job; never
      // accept a browser-supplied URL as a media source.
      delete req.body[`mediaUrl${index}`];
      req.body[`mediaName${index}`] = name;
      req.body[`mediaType${index}`] = mimetype;
      count++;
    }
    if (!count) {
      await cleanup();
      return res.status(400).json({ error: 'No uploaded media was found. Re-upload the media and try again.' });
    }
    if (platform === 'instagram' && count > 10) {
      await cleanup();
      return res.status(400).json({ error: 'Instagram publishing supports up to 10 carousel slides.' });
    }
    if (platform === 'facebook' && count > 20) {
      await cleanup();
      return res.status(400).json({ error: 'Facebook allows up to 20 photos per carousel.' });
    }
    if (['youtube', 'x'].includes(platform) && (count !== 1 || !String(req.body.mediaType0 || '').startsWith('video/'))) {
      await cleanup();
      return res.status(400).json({ error: `${platform === 'youtube' ? 'YouTube needs' : 'X needs'} one video.` });
    }
    if (count > 1 && req.body.mediaType0?.startsWith('video/')) {
      await cleanup();
      return res.status(400).json({ error: 'Carousel takes photos only (2-10). Post videos one at a time.' });
    }
  }
  const collaboratorError = instagramCollaboratorError(platform, req.body);
  if (collaboratorError) {
    await cleanup();
    return res.status(400).json({ error: collaboratorError });
  }
  const captionError = instagramCaptionRequiredError(platform, req.body);
  if (captionError) {
    await cleanup();
    return res.status(400).json({ error: captionError });
  }
  for (const cover of Object.values(coverFiles).filter(Boolean)) {
    if (cover.mimetype !== 'image/jpeg' || cover.size > 5 * 1024 * 1024 || !(await magicIsImage(cover.path))) {
      await cleanup();
      return res.status(400).json({ error: 'Covers must be valid JPEG images no larger than 5 MB.' });
    }
  }
  if (platform === 'instagram' && files.length > 10) {
    await cleanup();
    return res.status(400).json({ error: 'Instagram publishing supports up to 10 carousel slides.' });
  }
  if (platform === 'facebook' && files.length > 20) {
    await cleanup();
    return res.status(400).json({ error: 'Facebook allows up to 20 photos per carousel.' });
  }
  if (platform === 'x' && files.length > 4) {
    await cleanup();
    return res.status(400).json({ error: 'X allows up to 4 media attachments.' });
  }
  if (platform === 'youtube' && files.length > 1) {
    await cleanup();
    return res.status(400).json({ error: 'YouTube accepts one video per post.' });
  }
  for (const f of files) {
    // Reject executables/scripts/archives before they touch any publisher.
    // Images additionally pass a magic-byte sniff so a renamed .exe/.txt
    // can't ride through on a spoofed mimetype.
    const mt = String(f.mimetype || '');
    const isImg = mt.startsWith('image/');
    const isVid = mt.startsWith('video/');
    if (!isImg && !isVid) {
      await cleanup();
      return res.status(400).json({ error: 'Only image and video files are accepted' });
    }
    if (isImg && !(await magicIsImage(f.path))) {
      await cleanup();
      return res.status(400).json({ error: 'That file is not a real image' });
    }
    const cap = isVid ? MAX_UPLOAD_BYTES : platform === 'instagram' ? 8 * 1024 * 1024 : 10 * 1024 * 1024;
    if (f.size > cap) {
      await cleanup();
      return res.status(400).json({ error: isVid ? 'Video is larger than 400 MB' : platform === 'instagram' ? 'Instagram photos must be 8 MB or smaller' : 'Image is larger than 10 MB' });
    }
    if (platform === 'instagram' && isImg && mt !== 'image/jpeg') {
      await cleanup();
      return res.status(400).json({ error: 'Instagram photos must be JPEG. Reopen Stage 3 to prepare this photo.' });
    }
  }
  const igVariantError = validateMedia('instagram', instagramFiles);
  if (igVariantError || instagramFiles.some((f) => f.mimetype !== 'image/jpeg' || f.size > 8 * 1024 * 1024)) {
    await cleanup();
    return res.status(400).json({ error: igVariantError || 'Instagram photos must be JPEG and no larger than 8 MB. Reopen Stage 3 to prepare them.' });
  }
  for (const f of instagramFiles) {
    if (!(await magicIsImage(f.path))) {
      await cleanup();
      return res.status(400).json({ error: 'An Instagram photo could not be verified as an image. Reopen Stage 3 and try again.' });
    }
  }
  const fbVariantError = validateMedia('facebook', facebookFiles);
  if (fbVariantError || facebookFiles.some((f) => f.mimetype !== 'image/jpeg' || f.size > 10 * 1024 * 1024)) {
    await cleanup();
    return res.status(400).json({ error: fbVariantError || 'Facebook photos must be valid JPEGs no larger than 10 MB.' });
  }
  for (const f of facebookFiles) {
    if (!(await magicIsImage(f.path))) {
      await cleanup();
      return res.status(400).json({ error: 'A Facebook photo could not be verified as an image.' });
    }
  }
  // Carousel rules per platform (fail fast with a clear message).
  const imgCount = files.filter((f) => String(f.mimetype || '').startsWith('image/')).length;
  const vidCount = files.filter((f) => String(f.mimetype || '').startsWith('video/')).length;
  if (files.length > 1 && vidCount > 0 && (platform === 'instagram' || platform === 'facebook')) {
    await cleanup();
    return res.status(400).json({ error: 'Carousel takes photos only (2-10). Post videos one at a time.' });
  }
  if (platform === 'x' && files.length > 4) {
    await cleanup();
    return res.status(400).json({ error: 'X allows up to 4 photos per post' });
  }
  if (activeJobCount(req.user.id) >= MAX_USER_PENDING_PUBLISHES) {
    await cleanup();
    return res.status(429).json({ error: 'You have 50 posts queued or publishing. Wait for some to finish before starting another batch.' });
  }
  if (activePublishes + publishQueue.length >= MAX_PENDING_PUBLISHES) {
    await cleanup();
    return res.status(503).json({ error: 'The publish queue is full right now. Wait a few minutes and retry.' });
  }
  const { data: conn, error } = await supabase.from('platform_connections')
    .select('*').eq('id', connectionId).eq('user_id', req.user.id).eq('platform', platform).maybeSingle();
  if (error || !conn) {
    await cleanup();
    return res.status(409).json({ error: `Connect a ${platform} account first` });
  }
  const fingerprint = buildPublishFingerprint(req.user.id, platform, conn.id, req.body, files);
  const dupJob = findDuplicatePublishJob(req.user.id, idempotencyKey, fingerprint);
  if (dupJob) {
    await cleanup();
    return res.status(202).json({ job: dupJob, deduplicated: true });
  }
  const id = crypto.randomUUID();
  const job = { id, userId: req.user.id, platform, connectionId: conn.id, publishedPosts: [], state: 'queued', progress: 0, message: 'Queued', createdAt: Date.now() };
  jobs.set(id, job);
  recordPublishDedupe(req.user.id, idempotencyKey, fingerprint, id);
  res.status(202).json({ job });
  void queuePublish(() => runPublish(job, conn, { files, instagramFiles, facebookFiles, thumbFile, coverFiles }, req.body, req.user.id), job).catch((error) => {
    console.error('[publish] unexpected job failure', job.id, error);
    if (job.state !== 'completed') {
      job.state = 'failed'; job.message = error.message || 'Publishing failed'; job.completedAt = Date.now();
    }
  });
});

// Campaign publishing keeps one reviewed caption while allowing every
// destination account to carry its own media. Each target becomes its own
// ordinary publish job, run sequentially to avoid multiplying upload memory.
const campaignUpload = upload.any();
function readCampaignTargets(raw) {
  let targets;
  try { targets = JSON.parse(String(raw || '')); } catch { return null; }
  if (!Array.isArray(targets) || targets.length < 1 || targets.length > 25) return null;
  const ids = new Set();
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    if (!target || !['youtube', 'facebook', 'instagram', 'x'].includes(target.platform)
      || typeof target.connection_id !== 'string' || !target.connection_id
      || target.media_field !== `media_${i}` || ids.has(target.connection_id)) return null;
    ids.add(target.connection_id);
  }
  return targets;
}
function campaignBody(caption, title, name, campaignId) {
  return {
    text: caption,
    title,
    yt_title: title,
    yt_description: caption,
    fb_message: caption,
    ig_caption: caption,
    x_text: caption,
    skip_crosspost: '1',
    campaign_id: campaignId,
    campaign_name: name,
    campaign_size: '',
  };
}
function cleanupCampaignFiles(files) {
  return Promise.all((files || []).map((f) => fs.unlink(f.path).catch(() => {})));
}
async function validateCampaignInputs(req, res) {
  const files = Array.isArray(req.files) ? req.files : [];
  const reject = async (status, error) => { await cleanupCampaignFiles(files); res.status(status).json({ error }); return null; };
  const targets = readCampaignTargets(req.body.targets);
  const caption = String(req.body.caption || '').trim();
  const title = String(req.body.title || '').trim().slice(0, 100);
  const campaignName = String(req.body.campaign_name || '').trim().slice(0, 120);
  const publishNow = req.body.mode === 'now';
  const when = req.body.scheduled_at ? Date.parse(req.body.scheduled_at) : null;
  if (!targets) return reject(400, 'Choose between 1 and 25 unique connected accounts.');
  if (!caption) return reject(400, 'Write the shared caption before continuing.');
  if (targets.some((t) => t.platform === 'youtube') && !title) return reject(400, 'Add a YouTube title for this campaign.');
  if (targets.some((t) => t.platform === 'x') && Array.from(caption).length > 280) return reject(400, 'X captions must be 280 characters or fewer.');
  if (targets.some((t) => t.platform === 'instagram') && caption.length > 2200) return reject(400, 'Instagram captions must be 2,200 characters or fewer.');
  if (!publishNow && !req.body.scheduled_at) return reject(400, 'Choose Post now or set a scheduled date and time.');
  const requestStartedAt = Number(req.scheduleRequestStartedAt) || Date.now();
  if (!publishNow && (!Number.isFinite(when) || when < requestStartedAt + 60_000 || when > Date.now() + 365 * 24 * 3600_000)) {
    return reject(400, 'Choose a time between 1 minute and 1 year from now.');
  }
  const byField = new Map();
  for (const file of files) {
    if (!/^media_(?:[0-9]|1[0-9]|2[0-4])$/.test(file.fieldname)) return reject(400, 'Campaign media did not match its selected account.');
    const group = byField.get(file.fieldname) || [];
    group.push(file); byField.set(file.fieldname, group);
  }
  for (let i = 0; i < targets.length; i++) {
    const list = byField.get(`media_${i}`) || [];
    const error = validateMedia(targets[i].platform, list);
    if (error) return reject(400, `${targets[i].platform}: ${error}`);
    if (targets[i].platform === 'instagram' && (!list.length || list.some((f) => f.mimetype.startsWith('image/') && f.mimetype !== 'image/jpeg'))) {
      return reject(400, 'Instagram needs a video or JPEG media.');
    }
    if (targets[i].platform === 'youtube' && (list.length !== 1 || !list[0].mimetype.startsWith('video/'))) {
      return reject(400, 'YouTube campaigns need one video for each selected channel.');
    }
    for (const file of list) {
      if (file.mimetype.startsWith('image/') && !(await magicIsImage(file.path))) return reject(400, 'A campaign image could not be verified.');
    }
  }
  const ids = targets.map((t) => t.connection_id);
  const { data: connections, error } = await supabase.from('platform_connections').select('*')
    .eq('user_id', req.user.id).in('id', ids);
  if (error) return reject(500, 'Could not verify the selected accounts.');
  const byId = new Map((connections || []).map((c) => [c.id, c]));
  if (targets.some((t) => byId.get(t.connection_id)?.platform !== t.platform)) return reject(409, 'A selected account is no longer connected. Refresh the account list and try again.');
  return { targets, caption, title, campaignName, when, publishNow, byField, files, byId };
}

function markScheduleRequestStart(req, _res, next) {
  req.scheduleRequestStartedAt = Date.now();
  next();
}

app.post('/api/schedules/campaign', requireUser, strictBurstLimit, scheduleRequestLimit, markScheduleRequestStart, campaignUpload, async (req, res) => {
  const campaign = await validateCampaignInputs(req, res);
  if (!campaign) return;
  const { targets, caption, title, campaignName, when, publishNow, files, byField, byId } = campaign;
  const { count: liveCount, error: countError } = await supabase.from('scheduled_posts')
    .select('id', { count: 'exact', head: true }).eq('user_id', req.user.id).in('status', ['scheduled', 'publishing']);
  if (countError) { await cleanupCampaignFiles(files); return res.status(500).json({ error: 'Could not check your schedule capacity.' }); }
  if ((liveCount || 0) + targets.length > 50) { await cleanupCampaignFiles(files); return res.status(429).json({ error: `This campaign needs ${targets.length} slots; your account has ${Math.max(0, 50 - (liveCount || 0))} available.` }); }
  const campaignId = crypto.randomUUID();
  const uploadedPaths = [];
  const rows = [];
  try {
    for (let index = 0; index < targets.length; index++) {
      const target = targets[index];
      const media = [];
      for (const file of byField.get(target.media_field) || []) {
        const ext = (path.extname(file.originalname || '') || (file.mimetype.startsWith('video/') ? '.mp4' : '.jpg')).replace(/[^a-z0-9.]/gi, '').slice(0, 8);
        const key = `scheduled/${req.user.id}/${campaignId}/${index}-${crypto.randomUUID()}${ext}`;
        const { error: uploadError } = await uploadMediaFile(supabase.storage.from(BUCKET), key, file, { contentType: file.mimetype, upsert: false });
        if (uploadError) throw new Error(`Could not store ${file.originalname || 'campaign media'}: ${uploadError.message || uploadError}`);
        uploadedPaths.push(key);
        media.push({ path: key, mimetype: file.mimetype, name: file.originalname || path.basename(key) });
      }
      const body = campaignBody(caption, title, campaignName, campaignId);
      body.campaign_size = String(targets.length);
      rows.push({ user_id: req.user.id, platform: target.platform, connection_id: byId.get(target.connection_id).id,
        scheduled_at: new Date(publishNow ? Date.now() : when).toISOString(), status: 'scheduled', body, media, thumb_path: null });
    }
    const { data, error } = await supabase.from('scheduled_posts').insert(rows).select();
    if (error || !data || data.length !== rows.length) throw new Error('Could not save every campaign post.');
    await cleanupCampaignFiles(files);
    if (publishNow) setImmediate(() => { void runDueSchedules(); });
    return res.status(201).json({ campaign_id: campaignId, mode: publishNow ? 'now' : 'scheduled', schedules: data });
  } catch (error) {
    await removeStored(uploadedPaths);
    await cleanupCampaignFiles(files);
    return res.status(500).json({ error: error.message || 'Could not schedule campaign.' });
  }
});

app.get('/api/schedules/campaign/:id', requireUser, jobsLimit, async (req, res) => {
  const { data, error } = await supabase.from('scheduled_posts')
    .select('id,platform,connection_id,scheduled_at,status,error,result_url,body')
    .eq('user_id', req.user.id).contains('body', { campaign_id: req.params.id }).limit(25);
  if (error) return res.status(500).json({ error: 'Could not load campaign progress.' });
  res.json({ schedules: data || [] });
});

function splitTags(raw) {
  return String(raw || '').split(/[,\s#]+/).map((t) => t.trim()).filter(Boolean).slice(0, 30);
}

async function runPublish(job, conn, payload, body, userId) {
  console.log('[publish] started', job.id, job.platform, 'rssMiB', Math.round(process.memoryUsage().rss / 1024 / 1024));
  const thumbFile = payload?.thumbFile || null;
  const files = payload?.files || (payload?.path ? [payload] : []);
  const instagramFiles = payload?.instagramFiles || [];
  const facebookFiles = payload?.facebookFiles || [];
  const coverFiles = payload?.coverFiles || {};
  let file = files[0] || null;
  const allFiles = files;
  const temporaryStoragePaths = [];
  const downloadedMediaPaths = [];
  const cleanupFiles = async () => {
    for (const f of [...allFiles, ...instagramFiles, ...facebookFiles, ...(payload?.thumbFile ? [payload.thumbFile] : []), ...Object.values(coverFiles).filter(Boolean)]) {
      if (f?.path) await fs.unlink(f.path).catch(() => {});
    }
    for (const downloadedPath of downloadedMediaPaths) await fs.unlink(downloadedPath).catch(() => {});
  };
  try {
      // onStage lets the long Meta video-processing wait update the
      // job message live so the UI never looks frozen.
      const onStage = (msg) => { job.message = msg; };
      const fallbackText = String(body.text || '').trim();
    const captionError = instagramCaptionRequiredError(job.platform, body);
    if (captionError) throw new Error(captionError);
    // YouTube and X need file streams, while Meta can consume short-lived
    // signed URLs. Keep provider upload bytes on disk for large videos.
    if (body.hasPreuploadedMedia === '1' && ['youtube', 'x'].includes(job.platform)) {
      const objectPath = String(body.mediaPath0 || '');
      const mimetype = String(body.mediaType0 || '').toLowerCase();
      const declaredSize = Number(body.mediaSize0);
      const name = String(body.mediaName0 || 'video.mp4').slice(0, 240);
      if (!isOwnedMediaPath(userId, objectPath) || !mimetype.startsWith('video/')
        || !Number.isSafeInteger(declaredSize) || declaredSize < 1 || declaredSize > MAX_UPLOAD_BYTES) {
        throw new Error('Stored video reference is invalid. Re-upload the video and try again.');
      }
      const signedUrl = await createTemporaryMediaUrl(supabase.storage.from(BUCKET), objectPath);
      const extension = path.extname(name).replace(/[^a-z0-9.]/gi, '').slice(0, 8) || '.mp4';
      const localPath = path.join(os.tmpdir(), `driftpost-mcp-publish-${crypto.randomUUID()}${extension}`);
      downloadedMediaPaths.push(localPath);
      await downloadMediaFile(signedUrl, localPath, { maxBytes: MAX_UPLOAD_BYTES, expectedSize: declaredSize });
      const actualSize = (await fs.stat(localPath)).size;
      if (actualSize !== declaredSize || actualSize > MAX_UPLOAD_BYTES || !(await magicIsVideo(localPath, mimetype))) {
        throw new Error('Stored media failed video validation. Re-upload the original video and try again.');
      }
      files.push({ path: localPath, size: actualSize, mimetype, originalname: name });
      file = files[0];
    }
    // skip_crosspost=1 is sent by "Post to all" so one tap never double-posts
    // via IG->FB and FB->IG mirrors at the same time.
    const allowCrossPost = String(body.skip_crosspost || '') !== '1';
    if (job.platform === 'youtube') {
      const title = String(body.yt_title || body.title || '').trim().slice(0, 100);
      const description = String(body.yt_description ?? fallbackText).slice(0, 5000);
      const privacy = ['public', 'unlisted', 'private'].includes(body.yt_privacy || body.privacy)
        ? (body.yt_privacy || body.privacy) : 'private';
      if (file && String(file.mimetype || '').startsWith('image/')) {
        throw new Error('YouTube only accepts video through its API. Use â€œPost photo as a videoâ€ in the YouTube card and it will be converted for you.');
      }
      if (!file || !String(file.mimetype || '').startsWith('video/')) throw new Error('YouTube needs a video file â€” use â€œPost photo as a videoâ€ in the YouTube card to convert your photo.');
      if (allFiles.length > 1) throw new Error('YouTube takes 1 video per post');
      if (!title) throw new Error('YouTube needs a title');
      const categoryId = /^\d{1,3}$/.test(String(body.yt_category || '')) ? String(body.yt_category) : null;
      const madeForKids = body.yt_kids === 'yes' ? true : body.yt_kids === 'no' ? false : null;
      const license = ['youtube', 'creativeCommon'].includes(body.yt_license) ? body.yt_license : null;
      const embeddable = body.yt_embed === 'yes' ? true : body.yt_embed === 'no' ? false : null;
      const publicStatsViewable = body.yt_stats === 'yes' ? true : body.yt_stats === 'no' ? false : null;
      job.state = 'uploading'; job.message = 'Uploading to YouTube';
      const token = await validAccessToken(supabase, conn);
      const video = await uploadVideoResumable({
        accessToken: token, file,
        metadata: {
          title, description, tags: splitTags(body.yt_tags ?? body.tags), privacy,
          categoryId, madeForKids, license, embeddable, publicStatsViewable,
          notifySubscribers: body.yt_notify === 'off' ? false : true,
        },
        onProgress: (p) => { job.progress = p; },
      });
      job.url = `https://www.youtube.com/watch?v=${video.id}`;
      job.postId = String(video.id);
      job.publishedPosts.push({ platform: job.platform, connectionId: conn.id, postId: String(video.id) });
      if (thumbFile) {
        try {
          await setVideoThumbnail({ accessToken: token, videoId: video.id, file: thumbFile });
        } catch (e) {
          // The video is already published. A thumbnail failure must not mark
          // the video job failed, which could prompt a duplicate upload retry.
          job.warning = `Video published, but YouTube did not apply the cover: ${e.message}`;
        }
      }
    } else if (job.platform === 'x') {
      const xText = String(body.x_text ?? fallbackText).trim();
      if (!xText) throw new Error('Write some text for X');
      if (Array.from(xText).length > 280) throw new Error('X allows 280 characters or fewer');
      job.state = 'uploading'; job.progress = 20; job.message = 'Preparing X post';
      const token = await validXAccessToken(supabase, conn);
      let mediaIds = [];
      if (allFiles.length) {
        if (allFiles.length > 4) throw new Error('X allows up to 4 photos per post');
        const hasVideo = allFiles.some((f) => String(f.mimetype || '').startsWith('video/'));
        if (hasVideo && allFiles.length > 1) throw new Error('X video posts take 1 video only (no carousel with video)');
        let i = 0;
        for (const f of allFiles.slice(0, 4)) {
          const isImage = String(f.mimetype || '').startsWith('image/');
          const isVideo = String(f.mimetype || '').startsWith('video/');
          if (!isImage && !isVideo) throw new Error('X supports images, GIFs and video only');
          const id = await uploadXMedia(token, f, (p) => { job.progress = Math.min(90, Math.round(((i + p / 100) / allFiles.length) * 90)); });
          mediaIds.push(id);
          i++;
        }
      }
      job.state = 'publishing'; job.progress = 95; job.message = 'Posting to X';
      let poll = null;
      const rawOpts = String(body.x_poll_options || '').trim();
      if (rawOpts && rawOpts !== '[]') {
        let opts;
        try {
          opts = JSON.parse(rawOpts);
        } catch {
          throw new Error('X poll options were unreadable â€” turn the poll off or retype the answers');
        }
        if (Array.isArray(opts) && opts.length) {
          const clean = opts.map((o) => String(o || '').trim()).filter(Boolean);
          if (clean.length < 2 || clean.length > 4) throw new Error('X polls need 2 to 4 options');
          if (clean.some((o) => Array.from(o).length > 25)) throw new Error('Each poll option allows 25 characters');
          const mins = Math.min(10080, Math.max(5, Number(body.x_poll_minutes) || 1440));
          poll = { options: clean, duration_minutes: mins };
        }
      }
      const post = await createXPost(token, xText, mediaIds.length ? mediaIds : null, body.x_reply, poll);
      job.url = `https://x.com/i/status/${post.id}`;
      job.postId = String(post.id);
      job.publishedPosts.push({ platform: job.platform, connectionId: conn.id, postId: String(post.id) });
    } else {
      const { decryptJson: dec } = await import('./crypto.js');
      const meta = await import('./meta.js');
      const tokens = dec(conn.encrypted_tokens);
      const pageToken = tokens.access_token;
      const pageId = tokens.page_id || conn.platform_account_id;
      let igCollabs = enabledInstagramCollaborators(body, parseInstagramCollaborators).usernames;
      if (!igCollabs.length && body.google_drive_intake_job_id) {
        const { getAssignedInstagramTags } = await import('./brand-routing.js');
        igCollabs = getAssignedInstagramTags({
          brandId: body.brand_id || '',
          brandName: body.brand_name || '',
          accountName: conn.account_name,
          accounts: [conn],
        }).slice(0, 3);
      }
      const otherConn = async (platform, id, linkedPageId = null) => {
        const matchesPage = (candidate) => {
          if (!candidate || !linkedPageId) return !!candidate;
          if (platform === 'facebook') return String(candidate.platform_account_id) === String(linkedPageId);
          try { return String(dec(candidate.encrypted_tokens).page_id || '') === String(linkedPageId); }
          catch { return false; }
        };
        if (id) {
          const { data } = await supabase.from('platform_connections')
            .select('*').eq('id', id).eq('user_id', userId).eq('platform', platform).maybeSingle();
          if (matchesPage(data)) return data;
        }
        if (!linkedPageId) return null;
        const { data } = await supabase.from('platform_connections')
          .select('*').eq('user_id', userId).eq('platform', platform);
        return (data || []).find(matchesPage) || null;
      };
       // Pre-upload technique: the client uploaded media to
       // Supabase while reviewing captions. Skip the re-upload
       // here; download to disk only when Facebook needs a file,
       // and hand a temporary signed URL straight to Meta.
       // (Must be declared before isCarousel below â€” referencing it
       // earlier crashed every Facebook/Instagram publish.)
       const preUploaded = await (async () => {
         if (body.hasPreuploadedMedia !== '1') return null;
         const out = [];
         for (let i = 0; i < 20; i++) {
           const objectPath = String(body['mediaPath' + i] || '');
           if (!objectPath) break;
           if (!isOwnedMediaPath(userId, objectPath)) throw new Error('Stored media reference is invalid. Re-upload the media and try again.');
           const url = await createTemporaryMediaUrl(supabase.storage.from(BUCKET), objectPath);
            out.push({
              url,
              name: body['mediaName' + i] || ('media_' + i),
              mimetype: body['mediaType' + i] || '',
              size: Number(body['mediaSize' + i]) || 0,
            });
         }
         return out.length ? out : null;
       })();
       const isCarousel = (allFiles.length >= 2 && allFiles.every((f) => String(f.mimetype || '').startsWith('image/'))) || (preUploaded && preUploaded.length >= 2 && preUploaded.every((e) => String(e.mimetype || '').startsWith('image/')));
       let media = null;
       let mediaList = [];
       let publicUrl = null;
       let publicUrls = [];
       if (preUploaded) { for (const e of preUploaded) { publicUrls.push(e.url); mediaList.push({ originalname: e.name, mimetype: e.mimetype || '', url: e.url }); } publicUrl = publicUrls[0] || null; }
       const uploadOneForMeta = async (f) => {
        const rawExt = path.extname(f.originalname || '');
        const safeExt = rawExt.replace(/[^a-z0-9.]/gi, '').slice(0, 8)
          || (String(f.mimetype || '').startsWith('video/') ? '.mp4' : '.jpg');
        const key = `${crypto.randomUUID()}${safeExt}`;
        const { error: upErr } = await uploadMediaFile(supabase.storage.from(BUCKET), key, f, { upsert: true });
         if (upErr) throw new Error('Media upload failed. Check that the private media bucket exists and accepts this file type.');
        temporaryStoragePaths.push(key);
         const url = await createTemporaryMediaUrl(supabase.storage.from(BUCKET), key);
         return { url, file: f };
       };
       const prepareInstagramVideoUrl = async (url, sourceFile) => {
         let inputPath = sourceFile?.path || '';
         if (!inputPath) {
           inputPath = path.join(os.tmpdir(), `driftpost-instagram-source-${crypto.randomUUID()}.mp4`);
           downloadedMediaPaths.push(inputPath);
           await downloadMediaFile(url, inputPath, {
             maxBytes: MAX_UPLOAD_BYTES,
             expectedSize: Number(sourceFile?.size) || undefined,
           });
         }
         const prepared = await prepareInstagramVideo(inputPath, MAX_UPLOAD_BYTES);
         if (!prepared.converted) return url;
         downloadedMediaPaths.push(prepared.path);
         const stat = await fs.stat(prepared.path);
         const uploaded = await uploadOneForMeta({
           path: prepared.path,
           originalname: 'instagram-compatible.mp4',
           mimetype: 'video/mp4',
           size: stat.size,
         });
         return uploaded.url;
       };
       const prepareInstagramImageUrl = async (url, sourceFile) => {
         if (!url) return url;
         try {
           let inputPath = sourceFile?.path || '';
           if (!inputPath) {
             inputPath = path.join(os.tmpdir(), `driftpost-ig-img-src-${crypto.randomUUID()}.jpg`);
             downloadedMediaPaths.push(inputPath);
             await downloadMediaFile(url, inputPath, { maxBytes: MAX_UPLOAD_BYTES });
           }
           const { stdout } = await execFileAsync('ffprobe', [
             '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', inputPath,
           ], { timeout: 20_000, maxBuffer: 512 * 1024 });
           const stream = JSON.parse(stdout || '{}')?.streams?.[0];
           const w = Number(stream?.width);
           const h = Number(stream?.height);
           if (!w || !h) return url;
           const ratio = w / h;
           if (ratio >= 0.8 && ratio <= 1.91) return url;
           const dims = ratio < 0.8 ? '1080:1350' : '1080:566';
           const outPath = path.join(os.tmpdir(), `driftpost-ig-img-fit-${crypto.randomUUID()}.jpg`);
           downloadedMediaPaths.push(outPath);
           await execFileAsync('ffmpeg', [
             '-hide_banner', '-loglevel', 'error', '-y', '-i', inputPath,
             '-vf', `split=2[bg][fg];[bg]scale=${dims}:force_original_aspect_ratio=increase,crop=${dims},boxblur=20:10,eq=brightness=-0.15[bg];[fg]scale=${dims}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`,
             '-frames:v', '1', '-q:v', '2', outPath,
           ], { timeout: 45_000, maxBuffer: 2 * 1024 * 1024 });
           const stat = await fs.stat(outPath);
           if (!stat?.size) return url;
           const uploaded = await uploadOneForMeta({
             path: outPath,
             originalname: 'instagram-fit.jpg',
             mimetype: 'image/jpeg',
             size: stat.size,
           });
           return uploaded.url || url;
         } catch {
           return url;
         }
       };
      const instagramPublicUrls = [];
      if (preUploaded && job.platform === 'facebook' && instagramFiles.length) {
        // A Facebook-originated image mirror has a different aspect-ratio
        // rendition for Instagram; use that variant rather than the FB URL.
        for (const f of instagramFiles) {
          const up = await uploadOneForMeta(f);
          instagramPublicUrls.push(up.url);
        }
      } else if (preUploaded) {
        instagramPublicUrls.push(...preUploaded.map((item) => item.url));
      } else {
        for (const f of instagramFiles) {
          const up = await uploadOneForMeta(f);
          instagramPublicUrls.push(up.url);
        }
      }
      const instagramCoverUrl = coverFiles.instagram ? (await uploadOneForMeta(coverFiles.instagram)).url : null;
      const facebookMediaList = [];
      for (const f of facebookFiles) {
        facebookMediaList.push({ ...f, originalname: f.originalname, mimetype: f.mimetype });
      }
      if (allFiles.length && !preUploaded) {
        // Upload every file concurrently so carousel + mirrors share the same URLs faster.
        const uploaded = await Promise.all(allFiles.map((f) => uploadOneForMeta(f)));
        for (let i = 0; i < allFiles.length; i++) {
          publicUrls.push(uploaded[i].url);
          mediaList.push({ ...allFiles[i], originalname: allFiles[i].originalname, mimetype: allFiles[i].mimetype });
        }
         publicUrl = publicUrls[0] || null;
         media = mediaList[0] || null;
       }
       // Both Meta APIs can fetch media from a temporary signed URL. Keep media as a
       // URL reference for Facebook too; do not download it to Railway first.
       const needsFacebookFile = job.platform === 'facebook'
         || (allowCrossPost && String(body.ig_share_fb || '') === '1');
       if (preUploaded && !media && mediaList.length && needsFacebookFile) {
         media = mediaList[0];
       }
      job.state = 'publishing'; job.progress = 60; job.message = `Publishing to ${job.platform}${isCarousel ? ' (carousel)' : ''}`;
      if (job.platform === 'facebook') {
        const link = String(body.fb_link || '').trim() || null;
        const ageMin = ['13', '18', '21', '25'].includes(String(body.fb_age || '')) ? Number(body.fb_age) : null;
        const ctaType = ['LEARN_MORE', 'SHOP_NOW', 'SIGN_UP', 'MESSAGE_PAGE'].includes(body.fb_cta) ? body.fb_cta : null;
        let out;
        if (isCarousel) {
          out = await meta.publishFacebookCarousel({
            pageId: conn.platform_account_id, pageToken,
                  text: nonEmptyCaption(body.fb_message, fallbackText),
            mediaList,
          });
        } else {
          out = await publishFacebook({
            pageId: conn.platform_account_id, pageToken,
            text: nonEmptyCaption(body.fb_message, fallbackText),
            link,
            linkMeta: {
              name: String(body.fb_link_name || '').trim() || null,
              caption: String(body.fb_link_caption || '').trim() || null,
              description: String(body.fb_link_desc || '').trim() || null,
              picture: String(body.fb_link_pic || '').trim() || null,
            },
            targeting: ageMin ? { age_min: ageMin } : null,
            cta: ctaType && link ? { type: ctaType } : null,
            unpublished: String(body.fb_unpublished || '') === '1',
            media,
            cover: coverFiles.facebook,
          });
        }
        job.url = out.url;
        job.postId = out.id ? String(out.id) : null;
        if (job.postId) job.publishedPosts.push({ platform: job.platform, connectionId: conn.id, postId: job.postId });
        // Optional mirror to Instagram (needs media; text-only cannot mirror).
        // Skipped automatically on "Post to all" (skip_crosspost=1) to avoid doubles.
        if (allowCrossPost && String(body.fb_synd_ig || '') === '1') {
          const igConn = await otherConn('instagram', body.ig_connection_id, conn.platform_account_id);
          if (!igConn) {
            job.warning = 'Facebook published, but no Instagram account was chosen for the mirror.';
          } else if (!publicUrl) {
            job.warning = 'Facebook published. Instagram mirror skipped: attach a photo or video to mirror.';
          } else {
            try {
              const igTokens = dec(igConn.encrypted_tokens);
              const igUrls = instagramPublicUrls.length ? instagramPublicUrls : publicUrls;
              // The composer and Instagram publishing API both use usernames.
              const igCollaboratorUsernames = igCollabs.length
                ? (await meta.resolveInstagramCollaboratorUsernames({ igUserId: igConn.platform_account_id, pageToken: igTokens.access_token, handles: igCollabs })).usernames
                : [];
              if (isCarousel) {
                const mirror = await meta.publishInstagramCarousel({
                  igUserId: igConn.platform_account_id, pageToken: igTokens.access_token,
                  caption: nonEmptyCaption(body.fb_message, fallbackText),
                  collabs: igCollaboratorUsernames,
                  mediaUrls: igUrls,
                });
                if (mirror.id) job.publishedPosts.push({ platform: 'instagram', connectionId: igConn.id, postId: String(mirror.id) });
              } else {
                const isInstagramVideo = !!(file?.mimetype || mediaList[0]?.mimetype || preUploaded?.[0]?.mimetype || '').startsWith('video/');
                const mirrorMediaUrl = isInstagramVideo
                  ? await prepareInstagramVideoUrl(igUrls[0] || publicUrl, file || mediaList[0] || preUploaded?.[0])
                  : await prepareInstagramImageUrl(igUrls[0] || publicUrl, file || mediaList[0] || preUploaded?.[0]);
                const mirror = await meta.publishInstagram({
                  igUserId: igConn.platform_account_id, pageToken: igTokens.access_token,
                  caption: nonEmptyCaption(body.fb_message, fallbackText),
                  collabs: igCollaboratorUsernames,
                  mediaUrl: mirrorMediaUrl, isVideo: isInstagramVideo,
                  coverUrl: instagramCoverUrl,
                  onStage,
                });
                if (mirror.id) job.publishedPosts.push({ platform: 'instagram', connectionId: igConn.id, postId: String(mirror.id) });
              }
              job.warning = igCollabs.length
                ? `Also mirrored to Instagram with ${igCollabs.length === 1 ? 'a collaborator invite' : 'collaborator invites'}. Each person must accept in Instagram.`
                : 'Also mirrored to Instagram.';
            } catch (e) {
              job.warning = `Facebook published, but the Instagram mirror failed: ${e.message}`;
            }
          }
        }
      } else {
        const igId = conn.platform_account_id;
        // Topics ride along as hashtags; partner mention rides as an @mention.
        let caption = nonEmptyCaption(body.ig_caption, fallbackText);
        const topics = splitTags(body.ig_topics).slice(0, 3).map((t) => `#${t}`);
        if (topics.length) caption = `${caption}\n\n${topics.join(' ')}`.trim();
        const partner = String(body.ig_partner || '').trim().replace(/^@+/, '');
        if (partner) caption = `${caption}\n\nPaid partnership with @${partner}`.trim();
        const collabs = igCollabs.length
          ? (await meta.resolveInstagramCollaboratorUsernames({ igUserId: igId, pageToken, handles: igCollabs })).usernames
          : [];
        const rawSelf = String(tokens.ig_username || tokens.username || conn.account_name || '').trim().replace(/^@+/, '');
        const selfUsername = /^[A-Za-z0-9._]{1,30}$/.test(rawSelf) ? rawSelf : '';
        const locationId = String(body.ig_location || '').trim() || null;
         const storyIsVideo = !isCarousel && !!(file?.mimetype || mediaList[0]?.mimetype || '').startsWith('video/');
         const sourceInstagramUrl = isCarousel ? (publicUrls[0] || publicUrl) : publicUrl;
         const instagramMediaUrl = storyIsVideo
           ? await prepareInstagramVideoUrl(sourceInstagramUrl, file || mediaList[0] || preUploaded?.[0])
           : sourceInstagramUrl;
         const storyMediaUrl = instagramMediaUrl;
        const shouldPostStory = String(body.ig_post_story || '') === '1' && Boolean(storyMediaUrl);
        const storyPromise = shouldPostStory
          ? meta.publishInstagramStory({
              igUserId: igId, pageToken,
              mediaUrl: storyMediaUrl, isVideo: storyIsVideo,
              onStage,
            }).then(() => ({ ok: true })).catch((e) => ({ ok: false, error: e }))
          : Promise.resolve(null);

        let out;
        if (isCarousel) {
          out = await meta.publishInstagramCarousel({
            igUserId: igId, pageToken, caption, collabs, locationId,
            mediaUrls: await Promise.all(publicUrls.map((u, idx) => prepareInstagramImageUrl(u, mediaList[idx] || preUploaded?.[idx]))),
            selfUsername,
          });
        } else {
           out = await meta.publishInstagram({
             igUserId: igId, pageToken, caption,
             alt: String(body.ig_alt || ''), collabs, locationId,
                mediaUrl: instagramMediaUrl, isVideo: storyIsVideo,
             coverUrl: instagramCoverUrl,
             selfUsername,
             onStage,
           });
        }
        job.url = out.url;
        job.postId = out.id ? String(out.id) : null;
        if (job.postId) job.publishedPosts.push({ platform: job.platform, connectionId: conn.id, postId: job.postId });
        if (collabs.length) {
          const appliedCount = new Set([...(out.appliedCollaborators || []), ...(out.appliedUserTags || [])]).size;
          const fallbackCount = (out.mentionedFallback || []).length;
          if (out.tagWarnings?.length) {
            console.warn('[instagram-tags]', conn.account_name || igId, out.tagWarnings.join(' | '));
          }
          if (appliedCount && fallbackCount) {
            job.warning = `Instagram post published: ${appliedCount} handle(s) tagged/invited natively and ${fallbackCount} tagged via @mention in caption.`;
          } else if (appliedCount) {
            job.warning = `Instagram post published with ${appliedCount === 1 ? 'a collaborator/tag' : `${appliedCount} collaborator/tag invites`}.`;
          } else if (fallbackCount) {
            job.warning = `Instagram post published with @mention tag(s) in caption (${out.mentionedFallback.map((h) => `@${h}`).join(', ')}).`;
          }
        }
        if (shouldPostStory) {
          const storyResult = await storyPromise;
          if (storyResult?.ok) {
            job.warning = [job.warning, 'Also posted as a story.'].filter(Boolean).join(' ');
          } else if (storyResult?.error) {
            job.warning = [job.warning, `Feed published, but story failed: ${storyResult.error.message}`].filter(Boolean).join(' ');
          }
        }
        // Optional mirror to the linked Facebook Page.
        // Skipped automatically on "Post to all" to avoid double-posting.
        if (allowCrossPost && String(body.ig_share_fb || '') === '1') {
          const fbConn = await otherConn('facebook', body.fb_connection_id, tokens.page_id || conn.platform_account_id);
          if (!fbConn) {
            job.warning = 'Instagram published, but no Facebook Page was chosen for sharing.';
          } else {
            try {
              const fbTokens = dec(fbConn.encrypted_tokens);
              const fbMedia = facebookMediaList[0] || media;
              const fbMediaSet = facebookMediaList.length ? facebookMediaList : mediaList;
              if (isCarousel) {
                const mirror = await meta.publishFacebookCarousel({
                  pageId: fbConn.platform_account_id, pageToken: fbTokens.access_token,
                  text: caption, mediaList: fbMediaSet,
                });
                if (mirror.id) job.publishedPosts.push({ platform: 'facebook', connectionId: fbConn.id, postId: String(mirror.id) });
              } else {
                const mirror = await publishFacebook({
                  pageId: fbConn.platform_account_id, pageToken: fbTokens.access_token,
                  text: caption, media: fbMedia, cover: coverFiles.facebook,
                });
                if (mirror.id) job.publishedPosts.push({ platform: 'facebook', connectionId: fbConn.id, postId: String(mirror.id) });
              }
              job.warning = 'Also shared to the Facebook Page.';
            } catch (e) {
              job.warning = `Instagram published, but Facebook sharing failed: ${e.message}`;
            }
          }
        }
      }
    }
    job.state = 'completed'; job.progress = 100; job.message = job.warning || 'Published'; job.completedAt = Date.now();
    await supabase.from('post_history').insert({ user_id: userId, platform: job.platform, status: 'published', url: job.url || null, caption: String(body.text || '').slice(0, 500) }).then(() => {});
  } catch (e) {
    job.state = 'failed';
    job.message = ['facebook', 'instagram'].includes(job.platform)
      ? metaConnectionErrorMessage(e)
      : (e.message || 'Publishing failed');
    job.completedAt = Date.now();
  } finally {
    await cleanupFiles();
    await removeStored(temporaryStoragePaths);
    console.log('[publish] finished', job.id, job.state, 'rssMiB', Math.round(process.memoryUsage().rss / 1024 / 1024));
  }
}

setInterval(() => {
  const cut = Date.now() - 60 * 60 * 1000;
  for (const [id, j] of jobs) if (j.completedAt && j.completedAt < cut) jobs.delete(id);
}, 10 * 60 * 1000).unref();

// --- Scheduled posts -----------------------------------------------------
// The browser uploads media once, we park it in Storage with the request
// body, and a lightweight worker re-assembles the upload when it is due.
// Everything (tokens, connection) is validated at fire time again, so a
// disconnected or revoked account fails loudly instead of silently.
// Drain larger ready batches so a queue of 10+ posts does not wait through
// several scheduler intervals before work even starts.
const SCHED_BATCH = 20;

async function runWithConcurrency(items, concurrency, worker) {
  let next = 0;
  const errors = [];
  const count = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: count }, async () => {
    while (next < items.length) {
      const item = items[next++];
      try { await worker(item); } catch (error) { errors.push(error); }
    }
  }));
  if (errors.length) throw errors[0];
}

function validateMedia(platform, files) {
  if (platform === 'instagram' && files.length > 10) return 'Instagram publishing supports up to 10 carousel slides.';
  if (platform === 'facebook' && files.length > 20) return 'Facebook allows up to 20 photos per carousel.';
  if (platform === 'x' && files.length > 4) return 'X allows up to 4 media attachments.';
  if (platform === 'youtube' && files.length > 1) return 'YouTube accepts one video per post.';
  for (const f of files) {
    const mt = String(f.mimetype || '');
    if (!mt.startsWith('image/') && !mt.startsWith('video/')) return 'Only image and video files are accepted';
    if (mt.startsWith('image/') && platform === 'instagram' && f.size > 8 * 1024 * 1024) return 'Instagram photos must be 8 MB or smaller';
    if (mt.startsWith('image/') && platform === 'instagram' && mt !== 'image/jpeg') return 'Instagram photos must be JPEG. Reopen Stage 3 to prepare this photo.';
    if (mt.startsWith('image/') && platform !== 'instagram' && f.size > 10 * 1024 * 1024) return 'Image is larger than 10 MB';
    if (mt.startsWith('video/') && f.size > MAX_UPLOAD_BYTES) return 'Video is larger than 400 MB';
  }
  const imgCount = files.filter((f) => String(f.mimetype || '').startsWith('image/')).length;
  const vidCount = files.filter((f) => String(f.mimetype || '').startsWith('video/')).length;
  if (files.length > 1 && vidCount > 0 && (platform === 'instagram' || platform === 'facebook')) {
    return `Carousel takes photos only (2-${platform === 'instagram' ? 10 : 20}). Post videos one at a time.`;
  }
  if (platform === 'x' && files.length > 4) return 'X allows up to 4 photos per post';
  return null;
}

async function removeStored(paths) {
  for (const p of [].concat(paths || []).filter(Boolean)) {
    await supabase.storage.from(BUCKET).remove([p]).catch(() => {});
  }
}

function scheduleMediaPaths(row) {
  return [
    ...(row.media || []).map((m) => m.path),
    ...(row.body?.driftpost_instagram_media || []).map((m) => m.path),
    ...(row.body?.driftpost_facebook_media || []).map((m) => m.path),
    ...Object.values(row.body?.driftpost_covers || {}).map((m) => m.path),
    row.thumb_path,
  ].filter(Boolean);
}

async function removeUnreferencedScheduleMedia(userId, rowId, paths) {
  const { data, error } = await supabase.from('scheduled_posts')
    .select('id, media, body, thumb_path').eq('user_id', userId)
    .in('status', ['scheduled', 'publishing', 'failed']).neq('id', rowId);
  if (error) {
    console.warn('[scheduler] media reference lookup failed; retaining files for safety');
    return;
  }
  const referenced = new Set((data || []).flatMap(scheduleMediaPaths));
  await removeStored([].concat(paths || []).filter((p) => !referenced.has(p)));
}

app.get('/api/schedules', requireUser, jobsLimit, async (req, res) => {
  const historyMode = req.query.history === '1';
  let query = supabase.from('scheduled_posts')
    .select('*').eq('user_id', req.user.id)
    .order(historyMode ? 'updated_at' : 'scheduled_at', { ascending: !historyMode }).limit(100);
  const from = typeof req.query.from === 'string' ? Date.parse(req.query.from) : NaN;
  const to = typeof req.query.to === 'string' ? Date.parse(req.query.to) : NaN;
  if (req.query.from && !Number.isFinite(from)) return res.status(400).json({ error: 'Invalid schedule start date' });
  if (req.query.to && !Number.isFinite(to)) return res.status(400).json({ error: 'Invalid schedule end date' });
  if (Number.isFinite(from)) query = query.gte('scheduled_at', new Date(from).toISOString());
  if (Number.isFinite(to)) query = query.lt('scheduled_at', new Date(to).toISOString());
  const { data, error } = await query;
  if (error) return res.status(500).json({ error: 'Could not load scheduled posts' });
  res.json({ schedules: data || [] });
});

// Shareable review links use the schedule UUID as a bearer token. Return only
// the content needed to make an approval decision; never expose the owner or
// their platform credentials to the reviewer.
function requireApprovalToken(req, res, next) {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.id)) {
    return res.status(404).json({ error: 'Review link not found' });
  }
  return next();
}

app.get('/api/approvals/:id', strictBurstLimit, requireApprovalToken, async (req, res) => {
  const { data: row, error } = await supabase.from('scheduled_posts').select('id, platform, scheduled_at, status, body, media')
    .eq('id', req.params.id).maybeSingle();
  if (error || !row || row.body?.approval_status !== 'pending' || row.status !== 'scheduled') return res.status(404).json({ error: 'This review link is unavailable or already handled.' });
  const text = row.body?.ig_caption || row.body?.fb_message || row.body?.yt_description || row.body?.x_text || row.body?.text || '';
  const sourceMedia = row.platform === 'instagram' ? (row.body?.driftpost_instagram_media || row.media) : row.platform === 'facebook' ? (row.body?.driftpost_facebook_media || row.media) : row.media;
  const media = [];
  for (const item of sourceMedia || []) {
    const { data: signed, error: signError } = await supabase.storage.from(BUCKET).createSignedUrl(item.path, 1800);
    if (!signError && signed?.signedUrl) media.push({ url: signed.signedUrl, name: item.name || 'Post media', mimetype: item.mimetype || '' });
  }
  res.json({ review: { id: row.id, platform: row.platform, scheduled_at: row.scheduled_at, text, media } });
});

app.post('/api/approvals/:id', strictBurstLimit, requireApprovalToken, async (req, res) => {
  const decision = req.body?.decision;
  const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 500) : '';
  if (!['approved', 'rejected'].includes(decision)) return res.status(400).json({ error: 'Choose approve or request changes.' });
  const { data: row } = await supabase.from('scheduled_posts').select('*').eq('id', req.params.id).maybeSingle();
  if (!row || row.status !== 'scheduled' || row.body?.approval_status !== 'pending') return res.status(409).json({ error: 'This post has already been reviewed or is no longer available.' });
  if (decision === 'approved' && Date.parse(row.scheduled_at) < Date.now() + 60_000) return res.status(409).json({ error: 'The scheduled time has passed. Ask the owner to create a new review link.' });
  const body = { ...(row.body || {}), approval_status: decision, reviewed_at: new Date().toISOString(), approval_comment: comment };
  const update = supabase.from('scheduled_posts').update({ body, ...(decision === 'rejected' ? { status: 'cancelled' } : {}), updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('status', 'scheduled').eq('body->>approval_status', 'pending').select('id');
  const { data: changed, error } = await update;
  if (error) return res.status(500).json({ error: 'Could not save this review.' });
  if (!changed?.length) return res.status(409).json({ error: 'The post changed while you were reviewing it. Refresh and try again.' });
  if (decision === 'rejected') await removeUnreferencedScheduleMedia(row.user_id, row.id, scheduleMediaPaths(row));
  res.json({ ok: true, decision });
});

// Record request start before Multer receives large media; otherwise a valid
// near-future schedule could become a false 400 after upload completes.
app.post('/api/schedule', requireUser, strictBurstLimit, scheduleRequestLimit, markScheduleRequestStart, publishUpload, async (req, res) => {
  const files = [...(req.files?.media || []), ...(req.file ? [req.file] : [])];
  const instagramFiles = req.files?.instagram_media || [];
  const facebookFiles = req.files?.facebook_media || [];
  const thumbFile = req.files?.thumbnail?.[0] || null;
  const coverFiles = { instagram: req.files?.cover_instagram?.[0] || null, facebook: req.files?.cover_facebook?.[0] || null };
  const cleanupTmp = async () => {
    for (const f of [...files, ...instagramFiles, ...facebookFiles, ...(thumbFile ? [thumbFile] : []), ...Object.values(coverFiles).filter(Boolean)]) await fs.unlink(f.path).catch(() => {});
  };
  try {
    const identity = scheduleIdentity(req.body);
    req.body.platform = identity.platform;
    req.body.connection_id = identity.connection_id;
  } catch (error) {
    await cleanupTmp();
    return res.status(400).json({ error: error.message });
  }
  const platform = req.body.platform;
  const connectionId = req.body.connection_id;
  if (!['youtube', 'facebook', 'instagram', 'x'].includes(platform)) {
    await cleanupTmp();
    return res.status(400).json({ error: 'Pick YouTube, Instagram, Facebook or X' });
  }
  const directStored = [];
  if (req.body.hasPreuploadedMedia === '1') {
    if (files.length) {
      await cleanupTmp();
      return res.status(400).json({ error: 'Stored media must not be combined with another file upload.' });
    }
    for (let index = 0; index < 10; index++) {
      const objectPath = String(req.body[`mediaPath${index}`] || '');
      if (!objectPath) break;
      const [owner, filename, ...extra] = objectPath.split('/');
      const mimetype = String(req.body[`mediaType${index}`] || '').toLowerCase();
      const size = Number(req.body[`mediaSize${index}`]);
      const name = String(req.body[`mediaName${index}`] || filename || `media_${index}`).slice(0, 240);
      if (owner !== req.user.id || extra.length || !/^[0-9a-f-]{36}\.[a-z0-9]{1,8}$/i.test(filename || '')
        || !mimetype.startsWith('video/') || !Number.isFinite(size) || size < 1 || size > MAX_UPLOAD_BYTES) {
        await cleanupTmp();
        return res.status(400).json({ error: 'Direct-scheduled video reference is invalid. Re-upload the video and try again.' });
      }
      directStored.push({ path: objectPath, mimetype, name, size });
    }
    if (!directStored.length || directStored.length > 1) {
      await cleanupTmp();
      return res.status(400).json({ error: 'Schedule one video at a time.' });
    }
  }
  const collaboratorError = instagramCollaboratorError(platform, req.body);
  if (collaboratorError) {
    await cleanupTmp();
    return res.status(400).json({ error: collaboratorError });
  }
  const captionError = instagramCaptionRequiredError(platform, req.body);
  if (captionError) {
    await cleanupTmp();
    return res.status(400).json({ error: captionError });
  }
  const when = Date.parse(req.body.scheduled_at || '');
  if (!Number.isFinite(when)) {
    await cleanupTmp();
    return res.status(400).json({ error: 'Pick a valid date and time' });
  }
  const requestStartedAt = Number(req.scheduleRequestStartedAt) || Date.now();
  if (when < requestStartedAt + 60 * 1000) {
    await cleanupTmp();
    return res.status(400).json({ error: 'Schedule at least 1 minute from now' });
  }
  if (when > Date.now() + 365 * 24 * 3600 * 1000) {
    await cleanupTmp();
    return res.status(400).json({ error: 'Schedule within the next year' });
  }
  const repeatEveryDays = Number(req.body.repeat_every_days || 0);
  const repeatRemaining = Number(req.body.repeat_remaining || 0);
  const validRepeat = (repeatEveryDays === 0 && repeatRemaining === 0)
    || ([7, 14, 30].includes(repeatEveryDays) && Number.isInteger(repeatRemaining) && repeatRemaining >= 1 && repeatRemaining <= 12);
  if (!validRepeat || !Number.isInteger(repeatEveryDays) || !Number.isInteger(repeatRemaining)) {
    await cleanupTmp();
    return res.status(400).json({ error: 'Choose a supported repeat interval and between 1 and 12 additional posts.' });
  }
  if (repeatEveryDays && when + repeatEveryDays * repeatRemaining * 24 * 3600 * 1000 > Date.now() + 365 * 24 * 3600 * 1000) {
    await cleanupTmp();
    return res.status(400).json({ error: 'The final repeat must be within the next year.' });
  }
  const mediaErr = validateMedia(platform, files.length ? files : directStored);
  const igVariantError = validateMedia('instagram', instagramFiles);
  const fbVariantError = validateMedia('facebook', facebookFiles);
  if (mediaErr || igVariantError || fbVariantError) {
    await cleanupTmp();
    return res.status(400).json({ error: mediaErr || igVariantError || fbVariantError });
  }
  for (const f of instagramFiles) {
    if (f.mimetype !== 'image/jpeg' || f.size > 8 * 1024 * 1024 || !(await magicIsImage(f.path))) {
      await cleanupTmp();
      return res.status(400).json({ error: 'Instagram media must be a valid JPEG no larger than 8 MB.' });
    }
  }
  for (const f of facebookFiles) {
    if (f.mimetype !== 'image/jpeg' || f.size > 10 * 1024 * 1024 || !(await magicIsImage(f.path))) {
      await cleanupTmp();
      return res.status(400).json({ error: 'Facebook mirror media must be a valid JPEG no larger than 10 MB.' });
    }
  }
  for (const cover of Object.values(coverFiles).filter(Boolean)) {
    if (cover.mimetype !== 'image/jpeg' || cover.size > 5 * 1024 * 1024 || !(await magicIsImage(cover.path))) {
      await cleanupTmp();
      return res.status(400).json({ error: 'Covers must be valid JPEG images no larger than 5 MB.' });
    }
  }
  const { data: conn, error: connErr } = await supabase.from('platform_connections')
    .select('*').eq('id', connectionId).eq('user_id', req.user.id).eq('platform', platform).maybeSingle();
  if (connErr || !conn) {
    await cleanupTmp();
    return res.status(409).json({ error: `Connect a ${platform} account first` });
  }
  // Quota: parked media lives in your Storage bucket â€” cap live schedules.
  const { count: liveCount } = await supabase.from('scheduled_posts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', req.user.id).in('status', ['scheduled', 'publishing']);
  if ((liveCount || 0) >= 50) {
    await cleanupTmp();
    return res.status(429).json({ error: 'Schedule limit reached (50) â€” cancel one or let some publish first.' });
  }
  // Park the media so the worker can rebuild the upload later.
  const prefix = `scheduled/${req.user.id}/${crypto.randomUUID()}`;
  const stored = [];
  const storedInstagram = [];
  const storedFacebook = [];
  const storedCovers = {};
  let thumbPath = null;
  try {
    if (directStored.length) stored.push(...directStored);
    else for (const f of files) {
      const ext = (path.extname(f.originalname || '') || (String(f.mimetype).startsWith('video/') ? '.mp4' : '.jpg'))
        .replace(/[^a-z0-9.]/gi, '').slice(0, 8);
      const key = `${prefix}/${crypto.randomUUID()}${ext}`;
      const { error: upErr } = await uploadMediaFile(supabase.storage.from(BUCKET), key, f, { upsert: false });
       if (upErr) throw new Error('Media upload failed. Check that the private media bucket exists and accepts this file type.');
      stored.push({ path: key, mimetype: f.mimetype, name: f.originalname || key.split('/').pop(), size: f.size });
    }
    for (const f of instagramFiles) {
      const key = `${prefix}/instagram-${crypto.randomUUID()}.jpg`;
      const { error: upErr } = await uploadMediaFile(supabase.storage.from(BUCKET), key, f, { contentType: 'image/jpeg', upsert: false });
      if (upErr) throw new Error('Instagram media upload failed (' + BUCKET + '): ' + (upErr.message || upErr));
      storedInstagram.push({ path: key, mimetype: 'image/jpeg', name: f.originalname || key.split('/').pop(), size: f.size });
    }
    for (const f of facebookFiles) {
      const key = `${prefix}/facebook-${crypto.randomUUID()}.jpg`;
      const { error: upErr } = await uploadMediaFile(supabase.storage.from(BUCKET), key, f, { contentType: 'image/jpeg', upsert: false });
      if (upErr) throw new Error('Facebook media upload failed (' + BUCKET + '): ' + (upErr.message || upErr));
      storedFacebook.push({ path: key, mimetype: 'image/jpeg', name: f.originalname || key.split('/').pop(), size: f.size });
    }
    for (const [platformName, f] of Object.entries(coverFiles)) {
      if (!f) continue;
      const key = `${prefix}/${platformName}-cover-${crypto.randomUUID()}.jpg`;
      const { error: upErr } = await uploadMediaFile(supabase.storage.from(BUCKET), key, f, { contentType: 'image/jpeg', upsert: false });
      if (upErr) throw new Error(`${platformName} cover upload failed (${BUCKET}): ${upErr.message || upErr}`);
      storedCovers[platformName] = { path: key, mimetype: 'image/jpeg', name: f.originalname || 'cover.jpg' };
    }
    if (thumbFile) {
      const key = `${prefix}/cover.jpg`;
      const { error: upErr } = await uploadMediaFile(supabase.storage.from(BUCKET), key, thumbFile, { upsert: false });
      if (upErr) throw new Error('Cover upload failed. Check that the private media bucket exists.');
      thumbPath = key;
    }
    const { data, error } = await supabase.from('scheduled_posts').insert({
      user_id: req.user.id,
      platform,
      connection_id: connectionId,
      scheduled_at: new Date(when).toISOString(),
      status: 'scheduled',
      body: { ...(req.body || {}), repeat_every_days: repeatEveryDays, repeat_remaining: repeatRemaining, yt_thumbnail_mimetype: thumbFile?.mimetype || '', driftpost_instagram_media: storedInstagram, driftpost_facebook_media: storedFacebook, driftpost_covers: storedCovers },
      media: stored,
      thumb_path: thumbPath,
    }).select().single();
    if (error) throw new Error('Could not save the schedule');
    console.info('[schedule] queued', platform, data.id, data.scheduled_at);
    await cleanupTmp();
    res.status(201).json({ schedule: data });
  } catch (e) {
    await removeStored([...stored.map((s) => s.path), ...storedInstagram.map((s) => s.path), ...storedFacebook.map((s) => s.path), ...Object.values(storedCovers).map((s) => s.path), thumbPath]);
    await cleanupTmp();
    res.status(500).json({ error: e.message || 'Could not schedule the post' });
  }
});

app.delete('/api/schedules/:id', requireUser, jobsLimit, async (req, res) => {
  const { data: row } = await supabase.from('scheduled_posts')
    .select('*').eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle();
  if (!row) return res.status(404).json({ error: 'Schedule not found' });
  if (['publishing', 'published'].includes(row.status)) {
    return res.status(409).json({ error: 'This post is already publishing or published' });
  }
  // Conditional cancel: if the worker claimed the row a millisecond ago,
  // zero rows update and we report it instead of deleting media under it.
  const { data: cancelled } = await supabase.from('scheduled_posts')
    .update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('status', row.status).select('id');
  if (!cancelled || !cancelled.length) {
    return res.status(409).json({ error: 'This post just started publishing â€” too late to cancel' });
  }
  await removeUnreferencedScheduleMedia(row.user_id, row.id, scheduleMediaPaths(row));
  res.json({ ok: true });
});

app.patch('/api/schedules/:id', requireUser, jobsLimit, async (req, res) => {
  const when = Date.parse(req.body?.scheduled_at || '');
  if (!Number.isFinite(when) || when < Date.now() + 60_000 || when > Date.now() + 365 * 24 * 3600_000) {
    return res.status(400).json({ error: 'Choose a new time at least 1 minute from now and within the next year.' });
  }
  const { data: row, error } = await supabase.from('scheduled_posts').select('id,status,body')
    .eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle();
  if (error || !row) return res.status(404).json({ error: 'Scheduled post not found.' });
  if (row.status !== 'scheduled') return res.status(409).json({ error: 'Only scheduled posts can be moved.' });
  const { data: moved, error: updateError } = await supabase.from('scheduled_posts')
    .update({ scheduled_at: new Date(when).toISOString(), updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('user_id', req.user.id).eq('status', 'scheduled').select().maybeSingle();
  if (updateError) return res.status(500).json({ error: 'Could not move this scheduled post.' });
  if (!moved) return res.status(409).json({ error: 'This post started publishing before it could be moved.' });
  res.json({ schedule: moved });
});

// Worker: pull due rows, rebuild the upload from Storage, run the real
// publisher. One bad row never blocks the rest.
let scheduleTickRunning = false;
async function runDueSchedules() {
  if (scheduleTickRunning) return;
  scheduleTickRunning = true;
  scheduleWorkerHealth.running = true;
  scheduleWorkerHealth.lastTickAt = new Date().toISOString();
  scheduleWorkerHealth.lastClaimedCount = 0;
  try {
    // A process can be restarted after claiming a row. Recover old claims so
    // schedules do not remain stuck forever; the 30 minute window is longer
    // than the slowest supported media-processing path.
    const staleBefore = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const { data: staleRows, error: recoverError } = await supabase.from('scheduled_posts')
      .update({ status: 'failed', error: 'The publishing worker stopped during this post. Please schedule it again.', updated_at: new Date().toISOString() })
      .eq('status', 'publishing').lt('updated_at', staleBefore).select('id, user_id, media, body, thumb_path');
    if (recoverError) throw recoverError;
    for (const row of staleRows || []) {
      await removeUnreferencedScheduleMedia(row.user_id, row.id, scheduleMediaPaths(row));
    }

    // Page through overdue approvals as needed. They intentionally remain in
    // `scheduled`, so a fixed first page could otherwise hide ready posts.
    const ready = [];
    const scanPageSize = 1000;
    for (let offset = 0; ready.length < SCHED_BATCH; offset += scanPageSize) {
      const { data: duePage, error: dueError } = await supabase.from('scheduled_posts')
        .select('*').eq('status', 'scheduled').lte('scheduled_at', new Date().toISOString())
        .order('scheduled_at', { ascending: true }).range(offset, offset + scanPageSize - 1);
      if (dueError) throw dueError;
      const rows = duePage || [];
      ready.push(...rows.filter((row) => row.body?.approval_status !== 'pending').slice(0, SCHED_BATCH - ready.length));
      if (rows.length < scanPageSize) break;
    }
    // Download and publish a small bounded number of due posts concurrently.
    // This drains large queues faster without opening an unbounded media burst.
    await runWithConcurrency(ready, MAX_ACTIVE_PUBLISHES, async (row) => {
      // Approval links pause the existing scheduled row until the reviewer
      // approves it. It remains visible/cancellable from the owner's calendar.
      if (row.body?.approval_status === 'pending') return;
      // Claim the row so a second instance/loop cannot double-post.
      const { data: claimed, error: claimError } = await supabase.from('scheduled_posts')
        .update({ status: 'publishing', updated_at: new Date().toISOString() })
        .eq('id', row.id).eq('status', 'scheduled').select();
      if (claimError) throw claimError;
      if (!claimed || !claimed.length) return;
      scheduleWorkerHealth.lastClaimedCount += 1;
      console.info('[scheduler] claimed', row.platform, row.id);
      const { data: conn } = await supabase.from('platform_connections')
        .select('*').eq('id', row.connection_id).eq('user_id', row.user_id).maybeSingle();
      const job = {
        id: crypto.randomUUID(),
        userId: row.user_id,
        platform: row.platform,
        connectionId: row.connection_id,
        publishedPosts: [],
        state: 'queued',
        progress: 0,
        message: 'Scheduled publish',
        createdAt: Date.now(),
      };
      jobs.set(job.id, job);
      const downloadedPaths = [];
      // Keep long platform uploads alive; stale recovery only applies when
      // this process has stopped refreshing the publishing row.
      let heartbeatRunning = false;
      const leaseHeartbeat = setInterval(async () => {
        if (heartbeatRunning) return;
        heartbeatRunning = true;
        try {
          const { error } = await supabase.from('scheduled_posts')
            .update({ updated_at: new Date().toISOString() })
            .eq('id', row.id).eq('status', 'publishing');
          if (error) console.error('[scheduler] Could not refresh publish lease:', error.message);
        } catch (error) {
          console.error('[scheduler] Could not refresh publish lease:', error?.message || error);
        } finally {
          heartbeatRunning = false;
        }
      }, 60 * 1000);
      leaseHeartbeat.unref();
      try {
        if (!conn) throw new Error('The connected account is gone â€” reconnect it.');
        const downloadScheduledFile = async (media, prefix, required = true) => {
          const { data: signed, error: signError } = await supabase.storage.from(BUCKET).createSignedUrl(media.path, 900);
          if (signError || !signed?.signedUrl) {
            if (!required) return null;
            throw new Error('Scheduled media is missing from storage');
          }
          const tmp = path.join(os.tmpdir(), `${prefix}-${crypto.randomUUID()}${path.extname(media.path) || '.jpg'}`);
          downloadedPaths.push(tmp);
          try {
            const maxBytes = String(media.mimetype || '').startsWith('video/') ? MAX_UPLOAD_BYTES
              : /cover/i.test(prefix) ? 50 * 1024 * 1024 : 10 * 1024 * 1024;
            await downloadMediaFile(signed.signedUrl, tmp, {
              maxBytes,
              ...(Number.isSafeInteger(media.size) && media.size > 0 ? { expectedSize: media.size } : {}),
            });
            const stat = await fs.stat(tmp);
            return { path: tmp, mimetype: media.mimetype || 'image/jpeg', originalname: media.name || 'media', size: stat.size };
          } catch (error) {
            await fs.unlink(tmp).catch(() => {});
            if (!required) return null;
            throw error;
          }
        };
        const hostedMetaVideo = ['instagram', 'facebook'].includes(row.platform)
          && (row.media || []).length === 1
          && String(row.media[0].mimetype || '').startsWith('video/');
        const localFiles = [];
        if (!hostedMetaVideo) {
          for (const media of row.media || []) localFiles.push(await downloadScheduledFile(media, 'driftpost-sched'));
        }
        const localInstagramFiles = [];
        if (!hostedMetaVideo) {
          for (const media of row.body?.driftpost_instagram_media || []) localInstagramFiles.push(await downloadScheduledFile(media, 'driftpost-sched-ig'));
        }
        const localFacebookFiles = [];
        for (const media of row.body?.driftpost_facebook_media || []) localFacebookFiles.push(await downloadScheduledFile(media, 'driftpost-sched-fb'));
        let thumbFile = null;
        if (row.thumb_path) {
          thumbFile = await downloadScheduledFile({ path: row.thumb_path, mimetype: row.body?.yt_thumbnail_mimetype || 'image/jpeg', name: 'cover.jpg' }, 'driftpost-sched-cover', false);
        }
        const localCovers = {};
        for (const [platformName, cover] of Object.entries(row.body?.driftpost_covers || {})) {
          if (!cover?.path) continue;
          localCovers[platformName] = await downloadScheduledFile({ ...cover, mimetype: 'image/jpeg', name: cover.name || 'cover.jpg' }, `driftpost-sched-${platformName}-cover`);
        }
        const publishBody = { ...(row.body || {}) };
        if (hostedMetaVideo) {
          const item = row.media[0];
          publishBody.hasPreuploadedMedia = '1';
          delete publishBody.mediaUrl0;
          publishBody.mediaPath0 = item.path;
          publishBody.mediaName0 = item.name || 'scheduled-video';
          publishBody.mediaType0 = item.mimetype || 'video/mp4';
        }
        await queuePublish(() => runPublish(job, conn, { files: localFiles, instagramFiles: localInstagramFiles, facebookFiles: localFacebookFiles, thumbFile, coverFiles: localCovers }, publishBody, row.user_id), job);
        const done = jobs.get(job.id) || job;
        const published = done.state === 'completed';
        await supabase.from('scheduled_posts').update({
          status: published ? 'published' : 'failed',
          result_url: done.url || null,
          error: published ? null : (done.message || 'Publish failed'),
          updated_at: new Date().toISOString(),
        }).eq('id', row.id);
        console.info('[scheduler] finished', row.platform, row.id, published ? 'published' : 'failed');
        let mediaRetained = false;
        const everyDays = Number(row.body?.repeat_every_days || 0);
        let remaining = Number(row.body?.repeat_remaining || 0);
        if (published && [7, 14, 30].includes(everyDays) && remaining > 0) {
          const interval = everyDays * 24 * 3600 * 1000;
          let nextAt = Date.parse(row.scheduled_at) + interval;
          remaining -= 1;
          // If the worker was offline across one or more repeat slots, skip
          // those missed occurrences instead of publishing a burst on restart.
          while (remaining > 0 && nextAt < Date.now() + 60_000) {
            nextAt += interval;
            remaining -= 1;
          }
          if (remaining > 0 && nextAt <= Date.now() + 365 * 24 * 3600 * 1000) {
            const { error: repeatError } = await supabase.from('scheduled_posts').insert({
              user_id: row.user_id,
              platform: row.platform,
              connection_id: row.connection_id,
              scheduled_at: new Date(nextAt).toISOString(),
              status: 'scheduled',
              body: { ...(row.body || {}), repeat_every_days: everyDays, repeat_remaining: remaining },
              media: row.media || [],
              thumb_path: row.thumb_path || null,
            });
            if (repeatError) console.error('[scheduler] Could not queue repeat:', repeatError.message);
            else mediaRetained = true;
          }
        }
        if (published && !mediaRetained) await removeUnreferencedScheduleMedia(row.user_id, row.id, scheduleMediaPaths(row));
      } catch (e) {
        await Promise.all(downloadedPaths.map((file) => fs.unlink(file).catch(() => {})));
        await supabase.from('scheduled_posts').update({
          status: 'failed',
          error: e.message || 'Publish failed',
          updated_at: new Date().toISOString(),
        }).eq('id', row.id);
        console.error('[scheduler] post failed', row.platform, row.id, String(e?.message || e).slice(0, 300));
        // Preserve media for an explicit retry. Cancellation/deletion cleans it.
      } finally {
        clearInterval(leaseHeartbeat);
      }
    });
    scheduleWorkerHealth.lastSuccessAt = new Date().toISOString();
    scheduleWorkerHealth.lastError = null;
  } catch (e) {
    scheduleWorkerHealth.lastError = String(e?.message || e).slice(0, 500);
    // Keep the interval alive while making the failure visible in API logs.
    console.error('[scheduler] Tick failed:', e?.message || e);
  } finally {
    scheduleTickRunning = false;
    scheduleWorkerHealth.running = false;
  }
}
setInterval(runDueSchedules, 15 * 1000).unref();
setTimeout(runDueSchedules, 3 * 1000).unref();

app.use('/oauth', express.urlencoded({ extended: false }));
registerMcpRoutes(app, { supabase, port });

app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

app.use((err, _req, res, _next) => {
  console.error(err);
  if (err && err.message === 'Not allowed by CORS') {
    return res.status(403).json({ error: 'CORS policy blocked this request' });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Upload is too large. Reload the app and try again.' });
  }
  if (err && (err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE')) {
    return res.status(400).json({ error: 'File is too large. Images max 10 MB, videos max 400 MB.' });
  }
  if (err && err.message === 'Only image and video files are accepted') {
    return res.status(400).json({ error: err.message });
  }
  res.status(500).json({ error: 'Server error' });
});
app.listen(port, '0.0.0.0', () => {
  console.log(`Driftpost API on :${port}`);
  // Recover any scheduled_posts stranded in 'publishing' from a previous server restart.
  void supabase.from('scheduled_posts')
    .update({ status: 'failed', error: 'Publishing was interrupted by a server restart. Please retry or stop.', updated_at: new Date().toISOString() })
    .eq('status', 'publishing')
    .then(() => {})
    .catch(() => {});
  void hydrateFedBrandsFromCloud();
  startGoogleDriveIntake(supabase);
});

process.on('unhandledRejection', (reason) => {
  console.error('[process] Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[process] Uncaught exception:', err);
});
