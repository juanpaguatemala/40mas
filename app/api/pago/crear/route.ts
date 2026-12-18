import { NextResponse } from 'next/server';
import { usuarioDeRequest } from '../../../../lib/server/firebaseAdmin';
import { iniciarPago } from '../../../../lib/server/cuenta';
import { recurrenteConfigurado } from '../../../../lib/server/recurrente';

export const dynamic = 'force-dynamic';

/** Crea el cobro de la ofrenda en Recurrente y devuelve { url } para llevar a la persona a pagar. */
export async function POST(req: Request) {
  const u = await usuarioDeRequest(req);
  if (!u) return NextResponse.json({ error: 'sin-sesion' }, { status: 401 });
  if (!recurrenteConfigurado()) return NextResponse.json({ error: 'pagos-no-configurados' }, { status: 503 });

  // Regresar al mismo dominio desde el que se pagó (duelo.apostoladohechos.org o el de Vercel).
  const propio = new URL(req.url);
  const origenNavegador = req.headers.get('origin');
  let origen = propio.origin;
  if (origenNavegador) {
    try {
      const o = new URL(origenNavegador);
      if (o.host === propio.host || o.host === req.headers.get('x-forwarded-host')) origen = o.origin;
    } catch {
      /* se usa el propio */
    }
  }

  try {
    const r = await iniciarPago(u, origen);
    if ('ya' in r) return NextResponse.json({ ya: true });
    return NextResponse.json({ url: r.url });
  } catch (e) {
    console.error('[24mas] No se pudo crear el cobro en Recurrente:', (e as Error).message);
    return NextResponse.json({ error: 'recurrente' }, { status: 502 });
  }
}
