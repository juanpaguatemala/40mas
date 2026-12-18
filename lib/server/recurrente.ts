import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Integración con Recurrente (https://docs.recurrente.com). Montos en centavos de GTQ.
 * Variables en Vercel:
 *   RECURRENTE_SECRET_KEY      llave secreta de la cuenta de Recurrente
 *   RECURRENTE_WEBHOOK_SECRET  secreto con el que Recurrente firma sus avisos
 */
const BASE = (process.env.RECURRENTE_API_BASE ?? 'https://app.recurrente.com/api').replace(/\/$/, '');

/** Basta la llave secreta. La pública es opcional: las cuentas nuevas de Recurrente ya no la muestran. */
export const recurrenteConfigurado = () => Boolean(process.env.RECURRENTE_SECRET_KEY?.trim());

function headers(): Record<string, string> {
  const h: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-SECRET-KEY': (process.env.RECURRENTE_SECRET_KEY ?? '').trim(),
  };
  if (process.env.RECURRENTE_PUBLIC_KEY) h['X-PUBLIC-KEY'] = process.env.RECURRENTE_PUBLIC_KEY.trim();
  return h;
}

export interface CheckoutItem {
  name: string;
  amount_in_cents: number;
  quantity: number;
}

export async function crearCheckout(input: {
  items: CheckoutItem[];
  successUrl: string;
  cancelUrl: string;
  metadata?: Record<string, string>;
}): Promise<{ id: string; url: string }> {
  const res = await fetch(`${BASE}/checkouts`, {
    method: 'POST',
    headers: headers(),
    cache: 'no-store',
    body: JSON.stringify({
      items: input.items.map((i) => ({ ...i, currency: 'GTQ' })),
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      metadata: input.metadata,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; checkout_url?: string; error?: string };
  if (!res.ok || !body.checkout_url) {
    throw new Error(`Recurrente respondió ${res.status}: ${body.error ?? 'sin checkout_url'}`);
  }
  const id = body.id ?? body.checkout_url.match(/(ch_[a-z0-9]+)/i)?.[1] ?? '';
  return { id, url: body.checkout_url };
}

/** Estado de un checkout. Pagado = status «paid». */
export async function estadoCheckout(id: string): Promise<{ status: string; pagoId: string | null } | null> {
  const res = await fetch(`${BASE}/checkouts/${encodeURIComponent(id)}`, { headers: headers(), cache: 'no-store' });
  if (!res.ok) return null;
  const body = (await res.json()) as { status?: string; payment?: { id?: string } | null };
  return { status: body.status ?? 'unknown', pagoId: body.payment?.id ?? null };
}

/**
 * Verificación de firma Svix (Standard Webhooks), según la guía de Recurrente:
 * contenido firmado = `${svix-id}.${svix-timestamp}.${cuerpo}`, HMAC-SHA256 con la llave
 * en base64 que sigue a «whsec_». La cabecera puede traer varias firmas «v1,<base64>».
 */
export function verificarWebhook(cuerpo: string, h: Headers, secreto: string, toleranciaSeg = 300): boolean {
  const id = h.get('svix-id') ?? h.get('webhook-id');
  const ts = h.get('svix-timestamp') ?? h.get('webhook-timestamp');
  const firmas = h.get('svix-signature') ?? h.get('webhook-signature');
  const limpio = secreto.trim();
  if (!id || !ts || !firmas || !limpio) return false;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > toleranciaSeg) return false;

  const llave = Buffer.from(limpio.replace(/^whsec_/, ''), 'base64');
  const esperada = createHmac('sha256', llave).update(`${id}.${ts}.${cuerpo}`).digest();
  return firmas.split(' ').some((parte) => {
    const [version, firma] = parte.split(',');
    if (version !== 'v1' || !firma) return false;
    const dada = Buffer.from(firma, 'base64');
    return dada.length === esperada.length && timingSafeEqual(dada, esperada);
  });
}
