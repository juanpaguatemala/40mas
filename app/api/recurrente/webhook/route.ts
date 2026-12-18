import { NextResponse } from 'next/server';
import { confirmarPago, registrarAviso } from '../../../../lib/server/cuenta';
import { verificarWebhook } from '../../../../lib/server/recurrente';

export const dynamic = 'force-dynamic';

/**
 * Aviso de Recurrente cuando se aprueba un pago. Regístralo en Recurrente apuntando a
 *   https://40mas-six.vercel.app/api/recurrente/webhook
 * con el evento intent.succeeded, y guarda su secreto (whsec_…) en RECURRENTE_WEBHOOK_SECRET.
 */
export async function POST(req: Request) {
  const cuerpo = await req.text();
  if (!verificarWebhook(cuerpo, req.headers, process.env.RECURRENTE_WEBHOOK_SECRET ?? '')) {
    return NextResponse.json({ error: 'firma inválida' }, { status: 401 });
  }

  let evento: {
    event_type?: string;
    id?: string;
    checkout?: { id?: string };
    payment?: { id?: string };
  };
  try {
    evento = JSON.parse(cuerpo);
  } catch {
    return NextResponse.json({ error: 'cuerpo inválido' }, { status: 400 });
  }

  const tipo = evento.event_type ?? '';
  const aprobado = tipo === 'intent.succeeded' || tipo === 'payment_intent.succeeded';
  if (!aprobado) return NextResponse.json({ ok: true, ignorado: tipo });

  const mensajeId = req.headers.get('svix-id') ?? req.headers.get('webhook-id') ?? '';
  if (!(await registrarAviso(mensajeId, tipo))) return NextResponse.json({ ok: true, duplicado: true });

  const checkoutId = evento.checkout?.id;
  if (!checkoutId) return NextResponse.json({ ok: true, ignorado: 'sin checkout' });
  const uid = await confirmarPago(checkoutId, evento.payment?.id ?? evento.id ?? null);
  return NextResponse.json({ ok: true, acceso: Boolean(uid) });
}
