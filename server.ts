import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  canPerformAction,
  isAuthorizedAdminEmail,
  type ProtectedAction,
  type RoleRecord,
} from './server/authLogic.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load Firebase projectId from firebase-applet-config.json (verifyIdToken requires no IAM)
let firebaseProjectId = '';
try {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (cfg.projectId && cfg.projectId !== 'remixed-project-id') {
      firebaseProjectId = cfg.projectId;
    }
  }
} catch (err) {
  console.error('Failed to load firebase-applet-config.json:', err);
}

const adminApp = firebaseProjectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseProjectId })
  : null;

const adminAuth = adminApp ? getAuth(adminApp) : null;

// In-memory RBAC mirror populated by Admin sync and verified Firebase tokens
const roleRegistry = new Map<string, RoleRecord>();
let adminEmailAllowlist: string[] = [BOOTSTRAPPED_ADMIN_EMAIL];

interface AuthedRequest extends Request {
  userRecord?: RoleRecord;
}

async function authenticateRequest(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Authorization Bearer token.' });
      return;
    }
    if (!adminAuth) {
      res.status(503).json({ error: 'Firebase authentication is not configured on the server.' });
      return;
    }
    const token = header.slice('Bearer '.length).trim();
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email || '').toLowerCase();

    let record = roleRegistry.get(decoded.uid);
    if (isAuthorizedAdminEmail(email, decoded.email_verified, adminEmailAllowlist)) {
      record = {
        uid: decoded.uid,
        email,
        role: 'admin',
        active: true,
        canProcessReturns: true,
        canRecordPayments: true,
      };
      roleRegistry.set(decoded.uid, record);
    } else if (!record) {
      // Check if an email-keyed cashier entry was registered prior to first login
      const byEmail = Array.from(roleRegistry.values()).find(
        (entry) => entry.email.toLowerCase() === email
      );
      if (byEmail) {
        record = { ...byEmail, uid: decoded.uid };
        roleRegistry.set(decoded.uid, record);
      }
    }

    if (!record || !record.active) {
      res.status(403).json({ error: 'Account is not authorized or has been deactivated.' });
      return;
    }

    req.userRecord = record;
    next();
  } catch (error) {
    res.status(401).json({
      error: error instanceof Error ? error.message : 'Invalid or expired authentication token.',
    });
  }
}

function requireAction(action: ProtectedAction) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!canPerformAction(req.userRecord ?? null, action)) {
      res.status(403).json({ error: `Forbidden: insufficient permissions for ${action}.` });
      return;
    }
    next();
  };
}

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '5mb' }));

let uploadsRoot = path.resolve(__dirname, 'public', 'uploads');
let uploadsDir = path.join(uploadsRoot, 'products');
try {
  fs.mkdirSync(uploadsDir, { recursive: true });
} catch {
  uploadsRoot = path.join(os.tmpdir(), 'bbm-uploads');
  uploadsDir = path.join(uploadsRoot, 'products');
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.use('/uploads', express.static(uploadsRoot));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', project: firebaseProjectId || 'unconfigured' });
});

app.post('/api/auth/verify-session', authenticateRequest, (req: AuthedRequest, res) => {
  res.json({
    authorized: true,
    user: req.userRecord,
  });
});

// Admin syncs cashier roster and admin email allowlist into server RBAC guard
app.post(
  '/api/admin/sync-rbac',
  authenticateRequest,
  requireAction('manage_employees'),
  (req: AuthedRequest, res) => {
    const { allowlist, users } = req.body as {
      allowlist?: unknown;
      users?: unknown;
    };
    if (Array.isArray(allowlist)) {
      const validEmails = allowlist
        .filter((e): e is string => typeof e === 'string' && e.includes('@'))
        .map((e) => e.trim().toLowerCase());
      if (!validEmails.includes(BOOTSTRAPPED_ADMIN_EMAIL)) {
        validEmails.unshift(BOOTSTRAPPED_ADMIN_EMAIL);
      }
      adminEmailAllowlist = validEmails;
    }
    if (Array.isArray(users)) {
      for (const u of users) {
        if (
          u &&
          typeof u === 'object' &&
          typeof (u as RoleRecord).uid === 'string' &&
          typeof (u as RoleRecord).email === 'string' &&
          ((u as RoleRecord).role === 'admin' || (u as RoleRecord).role === 'cashier')
        ) {
          const item = u as RoleRecord;
          roleRegistry.set(item.uid, {
            uid: item.uid,
            email: item.email.toLowerCase(),
            role: item.role,
            active: Boolean(item.active),
            canProcessReturns: Boolean(item.canProcessReturns),
            canRecordPayments: Boolean(item.canRecordPayments),
          });
        }
      }
    }
    res.json({ synced: true, count: roleRegistry.size });
  }
);

// Backend validation for POS checkout transactions
app.post(
  '/api/pos/validate-checkout',
  authenticateRequest,
  requireAction('pos_checkout'),
  (req: AuthedRequest, res) => {
    const { items, discount, grandTotal } = req.body as {
      items?: Array<{ productId?: string; quantity?: number; sellingPrice?: number }>;
      discount?: number;
      grandTotal?: number;
    };
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Sale must contain at least one item.' });
      return;
    }
    for (const item of items) {
      if (
        !item.productId ||
        typeof item.quantity !== 'number' ||
        item.quantity <= 0 ||
        typeof item.sellingPrice !== 'number' ||
        item.sellingPrice < 0
      ) {
        res.status(400).json({ error: 'Invalid line item payload.' });
        return;
      }
    }
    if (typeof discount !== 'number' || discount < 0 || typeof grandTotal !== 'number' || grandTotal < 0) {
      res.status(400).json({ error: 'Invalid financial totals.' });
      return;
    }
    res.json({ valid: true, authorizedBy: req.userRecord?.uid });
  }
);

// Admin-only endpoint test gate (returns 403 for cashiers)
app.post(
  '/api/admin/authorize-action',
  authenticateRequest,
  (req: AuthedRequest, res) => {
    const { action } = req.body as { action?: ProtectedAction };
    if (!action || !canPerformAction(req.userRecord ?? null, action)) {
      res.status(403).json({ error: 'Admin permission required.' });
      return;
    }
    res.json({ authorized: true, action });
  }
);

// Admin-only real product image upload -> writes file to /public/uploads/products and returns short URL
app.post(
  '/api/products/upload-image',
  authenticateRequest,
  requireAction('manage_products'),
  (req: AuthedRequest, res) => {
    const { dataUrl, sku } = req.body as { dataUrl?: unknown; sku?: unknown };
    if (typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'Missing image data.' });
      return;
    }
    const match = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Only JPG, PNG, or WebP images are supported.' });
      return;
    }
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length > 3 * 1024 * 1024) {
      res.status(400).json({ error: 'Image must be smaller than 3 MB.' });
      return;
    }
    const safeSku =
      typeof sku === 'string'
        ? sku.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 32) || 'product'
        : 'product';
    const filename = `${safeSku}-${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(uploadsDir, filename), buf);
    res.json({ imageUrl: `/uploads/products/${filename}` });
  }
);

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const distDir = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const hasDistBuild = fs.existsSync(distIndex);
  const runningUnderTsx = process.execArgv.some((arg) => arg.includes('tsx'));
  const isDevLifecycle = process.env.npm_lifecycle_event === 'dev' || runningUnderTsx;
  const shouldServeProdDist =
    hasDistBuild && (process.env.NODE_ENV === 'production' || !isDevLifecycle);

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  if (!shouldServeProdDist) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir, { maxAge: '1h' }));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `BAGHA BACHAT MALL POS server running on http://0.0.0.0:${PORT} (${shouldServeProdDist ? 'production-dist' : 'vite-dev'})`
    );
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
