import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { sendNotification, setVapidDetails } from 'web-push';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: 'insta-399f7' });
const adminAuth = getAuth(adminApp);

const UPLOADS_DIR = path.resolve(__dirname, 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
const PUSH_SUBS_FILE = path.join(UPLOADS_DIR, '.push-subscriptions.json');

const VAPID_PUBLIC_KEY = (process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY || '').trim();
const VAPID_PRIVATE_KEY = (process.env.VAPID_PRIVATE_KEY || '').trim();
const VAPID_SUBJECT = (process.env.VAPID_SUBJECT || 'mailto:ossoss123w@gmail.com').trim();
const PUSH_CONFIGURED = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);

if (PUSH_CONFIGURED) {
  try {
    setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  } catch (err) {
    console.warn('Invalid VAPID configuration:', err);
  }
}

interface StoredPushSub {
  uid: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  updatedAt: number;
}

function loadPushSubscriptions(): Record<string, StoredPushSub> {
  try {
    if (!fs.existsSync(PUSH_SUBS_FILE)) return {};
    const raw = fs.readFileSync(PUSH_SUBS_FILE, 'utf8');
    return JSON.parse(raw) as Record<string, StoredPushSub>;
  } catch {
    return {};
  }
}

function savePushSubscriptions(map: Record<string, StoredPushSub>): void {
  try {
    fs.writeFileSync(PUSH_SUBS_FILE, JSON.stringify(map, null, 2), 'utf8');
  } catch {
    // Non-fatal persistence error
  }
}

const INLINE_MEDIA_MIMES: Record<string, { type: 'image' | 'video' | 'audio'; ext: string }> = {
  'image/jpeg': { type: 'image', ext: '.jpg' },
  'image/jpg': { type: 'image', ext: '.jpg' },
  'image/png': { type: 'image', ext: '.png' },
  'image/webp': { type: 'image', ext: '.webp' },
  'image/gif': { type: 'image', ext: '.gif' },
  'image/avif': { type: 'image', ext: '.avif' },
  'video/mp4': { type: 'video', ext: '.mp4' },
  'video/webm': { type: 'video', ext: '.webm' },
  'video/quicktime': { type: 'video', ext: '.mov' },
  'video/ogg': { type: 'video', ext: '.ogv' },
  'audio/mpeg': { type: 'audio', ext: '.mp3' },
  'audio/mp3': { type: 'audio', ext: '.mp3' },
  'audio/wav': { type: 'audio', ext: '.wav' },
  'audio/ogg': { type: 'audio', ext: '.ogg' },
  'audio/mp4': { type: 'audio', ext: '.m4a' },
  'audio/webm': { type: 'audio', ext: '.weba' },
  'audio/aac': { type: 'audio', ext: '.aac' },
};

const EXT_TO_INLINE_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.weba': 'audio/webm',
  '.aac': 'audio/aac',
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const rawExt = path.extname(file.originalname || '').toLowerCase();
    const safeExt = /^[a-z0-9.]{1,12}$/.test(rawExt) ? rawExt : '';
    const inlineInfo = INLINE_MEDIA_MIMES[file.mimetype];
    const finalExt = inlineInfo ? inlineInfo.ext : safeExt || '.bin';
    cb(null, `${crypto.randomUUID()}${finalExt}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 100 * 1024 * 1024, // 100 MB max per uploaded file
    files: 10,
  },
});

interface AuthenticatedRequest extends Request {
  uid?: string;
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesión requerida para subir archivos.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Token inválido.' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.uid = decoded.uid;
    next();
  } catch {
    res.status(401).json({ error: 'No autorizado.' });
  }
}

async function bootstrap() {
  const app = express();

  app.use(express.json({ limit: '1mb' }));

  // Web Push public key & authenticated subscription registration/sending
  app.get('/api/push/vapid-key', (_req: Request, res: Response) => {
    res.json({ publicKey: VAPID_PUBLIC_KEY, configured: PUSH_CONFIGURED });
  });

  app.post('/api/push/register', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.uid;
    if (!uid) {
      res.status(401).json({ error: 'No autorizado.' });
      return;
    }
    const { endpoint, keys } = (req.body || {}) as {
      endpoint?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown };
    };
    if (
      typeof endpoint !== 'string' ||
      endpoint.length < 10 ||
      endpoint.length > 1000 ||
      !keys ||
      typeof keys.p256dh !== 'string' ||
      typeof keys.auth !== 'string'
    ) {
      res.status(400).json({ error: 'Suscripción push inválida.' });
      return;
    }

    const subs = loadPushSubscriptions();
    subs[uid] = {
      uid,
      endpoint,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
      updatedAt: Date.now(),
    };
    savePushSubscriptions(subs);
    res.json({ ok: true });
  });

  app.post('/api/push/send', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    const senderUid = req.uid;
    if (!senderUid) {
      res.status(401).json({ error: 'No autorizado.' });
      return;
    }
    if (!PUSH_CONFIGURED) {
      res.json({ sent: 0, configured: false });
      return;
    }

    const { recipientIds, title, body, url, tag } = (req.body || {}) as {
      recipientIds?: unknown;
      title?: unknown;
      body?: unknown;
      url?: unknown;
      tag?: unknown;
    };

    const targetIds = Array.isArray(recipientIds)
      ? recipientIds.filter((id): id is string => typeof id === 'string' && id !== senderUid)
      : [];

    const subs = loadPushSubscriptions();
    const targets = targetIds.length > 0
      ? targetIds.map((id) => subs[id]).filter((s): s is StoredPushSub => Boolean(s))
      : Object.values(subs).filter((s) => s.uid !== senderUid);

    const payload = JSON.stringify({
      title: typeof title === 'string' ? title.slice(0, 80) : 'By Oussama',
      body: typeof body === 'string' ? body.slice(0, 180) : 'Nueva actividad en el círculo',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      url: typeof url === 'string' ? url.slice(0, 200) : '/',
      tag: typeof tag === 'string' ? tag.slice(0, 60) : 'by-oussama-push',
    });

    let sent = 0;
    let changed = false;
    await Promise.all(
      targets.map(async (sub) => {
        try {
          await sendNotification(
            { endpoint: sub.endpoint, keys: sub.keys },
            payload,
          );
          sent += 1;
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            delete subs[sub.uid];
            changed = true;
          }
        }
      }),
    );

    if (changed) savePushSubscriptions(subs);
    res.json({ sent, configured: true });
  });

  // Authenticated upload route supporting photos, videos, reels, audio, and any file
  app.post(
    '/api/upload',
    requireFirebaseAuth,
    upload.array('files', 10),
    (req: AuthenticatedRequest, res: Response) => {
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ error: 'No se recibió ningún archivo.' });
        return;
      }

      const uploaded = files.map((file) => {
        const inlineInfo = INLINE_MEDIA_MIMES[file.mimetype];
        const mediaType = inlineInfo ? inlineInfo.type : 'file';
        const safeName = (file.originalname || 'archivo')
          .replace(/[^\w.\-\s()áéíóúñÁÉÍÓÚÑ]/g, '_')
          .slice(0, 110);
        return {
          url: `/uploads/${file.filename}`,
          mediaType,
          mimeType: (file.mimetype || 'application/octet-stream').slice(0, 100),
          fileName: safeName || 'archivo',
          size: file.size,
        };
      });

      res.json({ files: uploaded });
    },
  );

  // Serve uploaded media safely with range support and strict script-execution prevention
  app.get('/uploads/:filename', (req: Request, res: Response) => {
    const { filename } = req.params;
    if (!filename || !/^[a-zA-Z0-9._-]+$/.test(filename)) {
      res.status(400).send('Nombre de archivo inválido');
      return;
    }

    const resolvedPath = path.resolve(UPLOADS_DIR, filename);
    if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(403).send('Acceso denegado');
      return;
    }

    if (!fs.existsSync(resolvedPath)) {
      res.status(404).send('Archivo no encontrado');
      return;
    }

    const ext = path.extname(filename).toLowerCase();
    const safeInlineMime = EXT_TO_INLINE_MIME[ext];

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

    if (safeInlineMime) {
      res.type(safeInlineMime);
      res.sendFile(resolvedPath);
    } else {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.sendFile(resolvedPath);
    }
  });

  // Handle multer errors cleanly
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'El archivo supera el límite de 100 MB.' });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`By Oussama server running on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
