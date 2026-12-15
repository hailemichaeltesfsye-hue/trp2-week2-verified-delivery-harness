import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export interface RawBodyRequest extends Request {
  rawBody?: string;
}

const MAX_SKEW_SECONDS = 300;

function decodeWebhookSecret(secret: string): Buffer {
  const trimmed = secret.trim();
  if (trimmed.startsWith('whsec_')) {
    return Buffer.from(trimmed.slice('whsec_'.length), 'base64');
  }
  return Buffer.from(trimmed, 'utf8');
}

export function verifyStandardWebhook(
  secret: string,
  headers: Record<string, string | string[] | undefined>,
  rawBody: string
): { ok: boolean; reason?: string } {
  const id = String(headers['webhook-id'] ?? '');
  const tsRaw = String(headers['webhook-timestamp'] ?? '');
  const sigHeader = String(headers['webhook-signature'] ?? '');

  if (!id || !tsRaw || !sigHeader) {
    return { ok: false, reason: 'Missing Standard Webhooks headers (webhook-id/timestamp/signature)' };
  }

  const ts = Number(tsRaw);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > MAX_SKEW_SECONDS) {
    return { ok: false, reason: 'Stale webhook-timestamp (> 5 minutes)' };
  }

  const key = decodeWebhookSecret(secret);
  const signedPayload = `${id}.${tsRaw}.${rawBody}`;
  const expected = crypto.createHmac('sha256', key).update(signedPayload, 'utf8').digest();

  const signatures = sigHeader.split(/\s+/).filter(Boolean);
  for (const entry of signatures) {
    const commaIdx = entry.indexOf(',');
    if (commaIdx === -1) continue;
    const version = entry.slice(0, commaIdx);
    const sigB64 = entry.slice(commaIdx + 1);
    if (version !== 'v1' || !sigB64) continue;
    try {
      const provided = Buffer.from(sigB64, 'base64');
      if (provided.length === expected.length && crypto.timingSafeEqual(provided, expected)) {
        return { ok: true };
      }
    } catch {
      // keep trying remaining signatures
    }
  }

  return { ok: false, reason: 'Standard Webhooks signature mismatch' };
}

function parseLegacySignatureHeader(header: string | undefined): { t: string; v1: string } | null {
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
  if (normalizedA.length !== normalizedB.length || normalizedA.length % 2 !== 0) return false;
  const bufA = Buffer.from(normalizedA, 'hex');
  const bufB = Buffer.from(normalizedB, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifySimHoursAuth(secret: string | undefined) {
  return (req: RawBodyRequest, res: Response, next: NextFunction): void => {
    const effectiveSecret = (secret || '').trim();
    if (!effectiveSecret) {
      console.warn('[auth] SIMHOURS_SIGNING_SECRET is empty; allowing request in bootstrap mode.');
      next();
      return;
    }

    const rawBody = req.rawBody ?? '';

    // Official Sim Hours Standard Webhooks headers
    if (req.headers['webhook-signature'] || req.headers['webhook-id']) {
      const check = verifyStandardWebhook(effectiveSecret, req.headers, rawBody);
      if (!check.ok) {
        res.status(401).json({ error: `Unauthorized: ${check.reason}` });
        return;
      }
      next();
      return;
    }

    // Fallback for local smoke scripts using Bearer + X-SimHours-Signature
    const authHeader = req.headers.authorization;
    const expectedBearer = `Bearer ${effectiveSecret}`;
    if (
      !authHeader ||
      authHeader.length !== expectedBearer.length ||
      !crypto.timingSafeEqual(Buffer.from(authHeader), Buffer.from(expectedBearer))
    ) {
      res.status(401).json({ error: 'Unauthorized: invalid bearer token or missing Standard Webhooks signature' });
      return;
    }

    const parsed = parseLegacySignatureHeader(req.headers['x-simhours-signature'] as string | undefined);
    if (!parsed) {
      res.status(401).json({ error: 'Unauthorized: missing signature header' });
      return;
    }
    const timestampSec = Number(parsed.t);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(timestampSec) || Math.abs(nowSec - timestampSec) > MAX_SKEW_SECONDS) {
      res.status(401).json({ error: 'Unauthorized: stale signature timestamp' });
      return;
    }
    const expectedHmac = crypto
      .createHmac('sha256', effectiveSecret)
      .update(`${parsed.t}.${rawBody}`, 'utf8')
      .digest('hex');
    if (!timingSafeHexEqual(parsed.v1, expectedHmac)) {
      res.status(401).json({ error: 'Unauthorized: legacy signature mismatch' });
      return;
    }

    next();
  };
}
