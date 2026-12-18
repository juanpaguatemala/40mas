import { NextResponse } from 'next/server';
import { usuarioDeRequest } from '../../../../lib/server/firebaseAdmin';
import { obtenerCuenta, verificarPago } from '../../../../lib/server/cuenta';

export const dynamic = 'force-dynamic';

/** Al volver de Recurrente: confirma el pago consultándolo directamente y devuelve la cuenta actualizada. */
export async function POST(req: Request) {
  const u = await usuarioDeRequest(req);
  if (!u) return NextResponse.json({ error: 'sin-sesion' }, { status: 401 });
  await verificarPago(u).catch((e) => console.error('[24mas] Verificación de pago:', (e as Error).message));
  return NextResponse.json(await obtenerCuenta(u), { headers: { 'Cache-Control': 'private, no-store' } });
}
