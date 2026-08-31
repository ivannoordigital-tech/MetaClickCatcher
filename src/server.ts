import Fastify from 'fastify';
import cors from '@fastify/cors';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

const fastify = Fastify({
  logger: true,
});

const PORT = parseInt(process.env.PORT || '3002', 10);
const HOST = '0.0.0.0';

let cachedHtmlContent = '';
let trackingApiBaseUrl = '';
let trackingApiKey = '';

// Prepare configuration and HTML template at startup
const prepareHtmlTemplate = () => {
  const htmlPath = path.join(__dirname, '../public/go.html');
  if (!fs.existsSync(htmlPath)) {
    throw new Error(`HTML file not found at ${htmlPath}`);
  }

  let htmlContent = fs.readFileSync(htmlPath, 'utf-8');

  // Load and sanitize environment variables
  trackingApiBaseUrl = process.env.TRACKING_API_BASE_URL || '';
  if (trackingApiBaseUrl.endsWith('/')) {
    trackingApiBaseUrl = trackingApiBaseUrl.slice(0, -1);
  }

  trackingApiKey = process.env.TRACKING_API_KEY || '';
  const fbPixelId = process.env.FB_PIXEL_ID || '';
  const defaultPhone = process.env.DEFAULT_WHATSAPP_PHONE || '';

  if (!trackingApiBaseUrl || !trackingApiKey) {
    console.warn('⚠️ WARNING: TRACKING_API_BASE_URL or TRACKING_API_KEY is missing in .env! Tracking proxy will fail-open.');
  }

  if (!defaultPhone) {
    console.warn('⚠️ WARNING: DEFAULT_WHATSAPP_PHONE is missing. Fallback redirection might fail if phone query param is absent.');
  }

  // Inject only non-sensitive variables into HTML
  cachedHtmlContent = htmlContent
    .replace(/__FB_PIXEL_ID__/g, fbPixelId)
    .replace(/__DEFAULT_WHATSAPP_PHONE__/g, defaultPhone);
};

// Register CORS plugin
fastify.register(cors, {
  origin: true,
  methods: ['GET', 'POST', 'OPTIONS'],
});

// Expose health check endpoint
fastify.get('/health', async (request, reply) => {
  return reply.status(200).send({ status: 'OK' });
});

// Expose click catchment & redirection entry page
fastify.get('/go', (request, reply) => {
  try {
    if (!cachedHtmlContent) {
      return reply.status(500).send({ error: 'Redirection page template missing.' });
    }

    return reply
      .type('text/html')
      .header('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
      .header('Pragma', 'no-cache')
      .header('Expires', '0')
      .status(200)
      .send(cachedHtmlContent);
  } catch (error) {
    request.log.error(error, 'Failed to serve go.html redirection page');
    return reply.status(500).send({ error: 'Internal Server Error' });
  }
});

// Expose static assets (Meta clientParamBuilder, etc.)
fastify.get<{ Params: { filename: string } }>('/assets/:filename', async (request, reply) => {
  const { filename } = request.params;
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
    return reply.status(400).send({ error: 'Invalid filename' });
  }

  try {
    const filePath = path.join(__dirname, '../public/assets', filename);
    if (!fs.existsSync(filePath)) {
      return reply.status(404).send({ error: 'Asset not found' });
    }

    const content = await fs.promises.readFile(filePath);
    if (filename.endsWith('.js')) {
      reply.type('application/javascript');
    } else if (filename.endsWith('.css')) {
      reply.type('text/css');
    }
    return reply.status(200).send(content);
  } catch (err) {
    request.log.error(err, 'Failed to serve static asset');
    return reply.status(500).send({ error: 'Failed to read asset' });
  }
});

// Backend Proxy Route for secure tracking click attribution
interface TrackRequestBody {
  fbclid?: string | null;
  fbp?: string | null;
  fbc?: string | null;
  landingUrl?: string | null;
  referrer?: string | null;
  eventID?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  utmId?: string | null;
  phone?: string | null;
  tenantId?: string | null;
}

fastify.post<{ Body: TrackRequestBody }>('/api/track', async (request, reply) => {
  const payload = request.body || {};
  request.log.info({ phone: payload.phone, fbclid: payload.fbclid, eventID: payload.eventID }, 'Received tracking attribution request');

  // If tracking API credentials are missing on server, immediately respond with fail-open
  if (!trackingApiBaseUrl || !trackingApiKey) {
    request.log.warn('Tracking API not configured on server. Failing open.');
    return reply.status(200).send({ failOpen: true });
  }

  try {
    // 2-second timeout for server-side proxy call
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2000);

    // Extract client IP and User-Agent from incoming request to preserve EMQ
    const clientIp = (request.headers['x-forwarded-for'] as string) || request.ip || '';
    const userAgent = request.headers['user-agent'] || '';
    const incomingCookies = request.headers['cookie'] || '';

    const upstreamHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Tracking-Api-Key': trackingApiKey,
    };

    if (clientIp) {
      upstreamHeaders['X-Forwarded-For'] = clientIp;
    }
    if (userAgent) {
      upstreamHeaders['User-Agent'] = userAgent;
    }
    if (incomingCookies) {
      upstreamHeaders['Cookie'] = incomingCookies;
    }

    const upstreamUrl = `${trackingApiBaseUrl}/api/tracking/click`;
    const response = await fetch(upstreamUrl, {
      method: 'POST',
      headers: upstreamHeaders,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      request.log.warn({ status: response.status }, 'Upstream tracking API returned non-OK status. Failing open.');
      return reply.status(200).send({ failOpen: true });
    }

    const data = (await response.json()) as { trackingCode?: string };
    request.log.info({ trackingCode: data.trackingCode }, 'Successfully retrieved tracking attribution code');
    return reply.status(200).send(data);
  } catch (err: any) {
    request.log.warn({ err: err?.message || err }, 'Failed to reach upstream tracking API. Failing open.');
    return reply.status(200).send({ failOpen: true });
  }
});

// Graceful shutdown handling
const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM'];
signals.forEach((signal) => {
  process.on(signal, async () => {
    fastify.log.info(`Received ${signal}, closing server gracefully...`);
    try {
      await fastify.close();
      fastify.log.info('Server closed successfully.');
      process.exit(0);
    } catch (err) {
      fastify.log.error(err, 'Error closing server');
      process.exit(1);
    }
  });
});

// Start listening
const start = async () => {
  try {
    prepareHtmlTemplate();
    await fastify.listen({ port: PORT, host: HOST });
    console.log(`[Click Catcher] Running at http://localhost:${PORT}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();
