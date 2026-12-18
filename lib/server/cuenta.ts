import 'server-only';
import { ahora, almacen } from './almacen';
import type { Usuario } from './firebaseAdmin';
import { crearCheckout, estadoCheckout } from './recurrente';
import { LECTURAS, OFRENDA } from '../contenido';
import { calcularEstados, type Estado } from '../desbloqueo';

export type EstadoOfrenda = 'pendiente' | 'aprobada' | 'rechazada';

export interface Ofrenda {
  uid: string;
  email: string;
  nombre: string;
  autorizacion: string;
  nota: string;
  estado: EstadoOfrenda;
  creada: number;
  revisada?: number;
  revisadaPor?: string;
  /** «recurrente» = pagada con tarjeta y aprobada sola; sin valor = registrada a mano (QPayPro u otra vía). */
  metodo?: 'recurrente' | 'manual';
}

export interface Cuenta {
  acceso: boolean;
  completados: Record<string, number>;
  ofrenda: Pick<Ofrenda, 'estado' | 'autorizacion' | 'creada' | 'metodo'> | null;
  estados: Record<string, Estado>;
  admin: boolean;
}

/** Lee (y crea la primera vez) la cuenta del participante. */
export async function obtenerCuenta(u: Usuario): Promise<Cuenta> {
  const a = almacen();
  const [usr, of] = await Promise.all([a.leer(`usuarios/${u.uid}`), a.leer(`ofrendas/${u.uid}`)]);
  if (!usr) {
    await a.fusionar(`usuarios/${u.uid}`, { email: u.email, nombre: u.nombre, creado: ahora(), acceso: false, completados: {} });
  }
  const acceso = usr?.acceso === true;
  const completados = ((usr?.completados ?? {}) as Record<string, number>) ?? {};
  const o = of as Ofrenda | null;
  return {
    acceso,
    completados,
    ofrenda: o ? { estado: o.estado, autorizacion: o.autorizacion, creada: o.creada, metodo: o.metodo ?? 'manual' } : null,
    estados: calcularEstados(LECTURAS, completados, acceso, ahora()),
    admin: u.admin,
  };
}

export async function marcarCompletado(uid: string, id: string) {
  await almacen().fusionar(`usuarios/${uid}`, { completados: { [id]: ahora() } });
}

export async function registrarOfrenda(u: Usuario, autorizacion: string, nota: string) {
  const actual = (await almacen().leer(`ofrendas/${u.uid}`)) as Ofrenda | null;
  if (actual?.estado === 'aprobada') return 'ya-aprobada' as const;
  const of: Ofrenda = { uid: u.uid, email: u.email, nombre: u.nombre, autorizacion, nota, estado: 'pendiente', creada: ahora() };
  await almacen().fusionar(`ofrendas/${u.uid}`, { ...of, revisada: null, revisadaPor: null });
  return 'ok' as const;
}

export async function listarOfrendas(): Promise<Ofrenda[]> {
  const lista = (await almacen().listar('ofrendas')) as unknown as Ofrenda[];
  return lista.sort((x, y) => y.creada - x.creada);
}

export async function revisarOfrenda(uid: string, aprobar: boolean, admin: string) {
  const a = almacen();
  if (!(await a.leer(`ofrendas/${uid}`))) return false;
  await a.fusionar(`ofrendas/${uid}`, { estado: aprobar ? 'aprobada' : 'rechazada', revisada: ahora(), revisadaPor: admin });
  await a.fusionar(`usuarios/${uid}`, { acceso: aprobar, accesoActualizado: ahora() });
  return true;
}

// --- Ofrenda con Recurrente ---
//
// pagos/{checkoutId}: { uid, email, estado: 'pendiente' | 'pagado', creado, pagoId }
// Solo se da acceso por pagos que esta app creó (existe pagos/{checkoutId}).

/** Crea el cobro de la ofrenda en Recurrente y devuelve la dirección de pago. */
export async function iniciarPago(u: Usuario, origen: string): Promise<{ url: string } | { ya: true }> {
  const usr = await almacen().leer(`usuarios/${u.uid}`);
  if (usr?.acceso === true) return { ya: true };
  const checkout = await crearCheckout({
    items: [{ name: 'Ofrenda · 24 más, guía para llevar el duelo', amount_in_cents: OFRENDA.centavos, quantity: 1 }],
    successUrl: `${origen}/?pago=gracias#ofrenda`,
    cancelUrl: `${origen}/?pago=cancelado#ofrenda`,
    metadata: { app: '24mas', uid: u.uid, email: u.email },
  });
  if (!checkout.id) throw new Error('Recurrente no devolvió el id del cobro');
  await almacen().fusionar(`pagos/${checkout.id}`, { uid: u.uid, email: u.email, estado: 'pendiente', creado: ahora() });
  await almacen().fusionar(`usuarios/${u.uid}`, { ultimoCheckout: { id: checkout.id, creado: ahora() } });
  return { url: checkout.url };
}

/** Marca el pago como recibido y abre el acceso. Se puede llamar varias veces sin duplicar nada. */
export async function confirmarPago(checkoutId: string, pagoId: string | null): Promise<string | null> {
  const a = almacen();
  const pago = await a.leer(`pagos/${checkoutId}`);
  const uid = typeof pago?.uid === 'string' ? pago.uid : null;
  if (!uid) return null;
  const [usr, of] = await Promise.all([a.leer(`usuarios/${uid}`), a.leer(`ofrendas/${uid}`)]);
  await a.fusionar(`pagos/${checkoutId}`, { estado: 'pagado', pagoId, pagado: ahora() });
  await a.fusionar(`ofrendas/${uid}`, {
    uid,
    email: (usr?.email as string) ?? (pago?.email as string) ?? '',
    nombre: (usr?.nombre as string) ?? '',
    autorizacion: pagoId ?? checkoutId,
    nota: `Pago con tarjeta en Recurrente (${OFRENDA.monto})`,
    estado: 'aprobada',
    metodo: 'recurrente',
    creada: (of?.creada as number) ?? ahora(),
    revisada: ahora(),
    revisadaPor: 'Recurrente',
  });
  await a.fusionar(`usuarios/${uid}`, { acceso: true, accesoActualizado: ahora() });
  return uid;
}

/** Al regresar de la página de pago: consulta a Recurrente por si el aviso (webhook) aún no llega. */
export async function verificarPago(u: Usuario): Promise<boolean> {
  const usr = await almacen().leer(`usuarios/${u.uid}`);
  if (usr?.acceso === true) return true;
  const ultimo = usr?.ultimoCheckout as { id?: string } | undefined;
  if (!ultimo?.id) return false;
  const estado = await estadoCheckout(ultimo.id).catch(() => null);
  if (estado?.status !== 'paid') return false;
  return (await confirmarPago(ultimo.id, estado.pagoId)) === u.uid;
}

/** Evita procesar dos veces el mismo aviso de Recurrente. Devuelve false si ya se había visto. */
export async function registrarAviso(mensajeId: string, tipo: string): Promise<boolean> {
  if (!mensajeId) return true;
  const ruta = `avisos_recurrente/${mensajeId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  if (await almacen().leer(ruta)) return false;
  await almacen().fusionar(ruta, { tipo, recibido: ahora() });
  return true;
}

// --- Respuestas del participante ---

export type Respuestas = Record<string, string>;
const CAMPO = /^(q\d{1,2}|notas)$/;

export async function leerRespuestas(uid: string, id: string): Promise<Respuestas> {
  return limpiar(await almacen().leer(`usuarios/${uid}/respuestas/${id}`));
}

export async function guardarRespuestas(uid: string, id: string, cambios: Record<string, unknown>) {
  const datos: Respuestas = {};
  for (const [k, v] of Object.entries(cambios)) {
    if (CAMPO.test(k) && typeof v === 'string') datos[k] = v.slice(0, 20000);
  }
  if (!Object.keys(datos).length) return;
  await almacen().fusionar(`usuarios/${uid}/respuestas/${id}`, { ...datos, actualizado: ahora() });
}

export async function todasLasRespuestas(uid: string): Promise<Record<string, Respuestas>> {
  const filas = await almacen().listarConId(`usuarios/${uid}/respuestas`);
  return Object.fromEntries(filas.map((f) => [f.id, limpiar(f.datos)]));
}

function limpiar(d: Record<string, unknown> | null): Respuestas {
  const r: Respuestas = {};
  for (const [k, v] of Object.entries(d ?? {})) if (CAMPO.test(k) && typeof v === 'string') r[k] = v;
  return r;
}
