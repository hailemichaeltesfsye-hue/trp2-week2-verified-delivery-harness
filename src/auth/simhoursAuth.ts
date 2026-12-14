import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export interface RawBodyRequest extends Request {
  rawBody?: string;
}

const MAX_SKEW_SECONDS = 300;

function parseSignatureHeader(header: string | undefined): { t: string; v1: string } | null {
  if (!header) return null;
  const parts = header.split(',').map((p) => p.trim());
  let t = '';
  let v1 = '';
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key === 't') t = val;
    if (key === 'v1') v1 = val;
  }
  if (!t || !v1) return null;
  return { t, v1 };
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const normalizedA = aHex.toLowerCase();
  const normalizedB = bHex.toLowerCase();
  if (normalizedA.length !== normalizedB.length || normalizedA.length % 2 !== 0) {
    return false;
  }
  const bufA = Buffer.from(normalizedA, 'hex');
  const bufB = Buffer.from(normalizedB, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifySimHoursAuth(secret: string | undefined) {
  return (req: RawBodyRequest, res: Response, next: NextFunction): void => {
    if (!secret || secret.trim() === '') {
      console.warn('[auth] SIMHOURS_REGISTRATION_SECRET is empty; allowing request in bootstrap mode.');
      next();
      return;
    }

    const authHeader = req.headers.authorization;
    const expectedBearer = `Bearer ${secret}`;
    if (
      !authHeader ||
      authHeader.length !== expectedBearer.length ||
      !crypto.timingSafeEqual(Buffer.from(authHeader), Buffer.from(expectedBearer))
    ) {
      res.status(401).json({ error: 'Unauthorized: invalid bearer token' });
      return;
    }

    const sigHeader = req.headers['x-simhours-signature'] as string | undefined;
    const parsed = parseSignatureHeader(sigHeader);
    if (!parsed) {
      res.status(401).json({ error: 'Unauthorized: missing or malformed X-SimHours-Signature' });
      return;
    }

    const timestampSec = Number(parsed.t);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(timestampSec) || Math.abs(nowSec - timestampSec) > MAX_SKEW_SECONDS) {
      res.status(401).json({ error: 'Unauthorized: stale signature timestamp' });
      return;
    }

    const rawBody = req.rawBody ?? '';
    const signedPayload = `${parsed.t}.${rawBody}`;
    const expectedHmac = crypto.createHmac('sha256', secret).update(signedPayload, 'utf8').digest('hex');

    if (!timingSafeHexEqual(parsed.v1, expectedHmac)) {
      res.status(401).json({ error: 'Unauthorized: signature mismatch' });
      return;
    }

    next();
  };
}
