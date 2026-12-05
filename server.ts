import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
  projectId: string;
};

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const UPLOADS_DIR = path.resolve(__dirname, 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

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
