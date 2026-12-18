'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Clock, CreditCard, Lock } from 'lucide-react';
import { BotonGoogle, useSesion, type Cuenta } from './Sesion';
import { OFRENDA } from '../lib/contenido';

type Regreso = 'gracias' | 'cancelado' | null;

/** Sección de la ofrenda: pago con tarjeta en Recurrente. El acceso se abre solo al aprobarse el pago. */
export default function Ofrenda() {
  const { usuario, cuenta, api, setCuenta } = useSesion();
  const [regreso, setRegreso] = useState<Regreso>(null);
  const [verificando, setVerificando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const verificado = useRef(false);

  // ¿Viene de vuelta de la página de pago?
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('pago');
    if (p === 'gracias' || p === 'cancelado') setRegreso(p);
  }, []);

  // Al volver de pagar: preguntar al servidor hasta que el pago quede confirmado (unos segundos).
  useEffect(() => {
    if (regreso !== 'gracias' || !usuario || verificado.current) return;
    verificado.current = true;
    let vivo = true;
    setVerificando(true);
    (async () => {
      for (let intento = 0; intento < 10 && vivo; intento++) {
        const r = await api<Cuenta>('/api/pago/verificar', { method: 'POST' });
        if (r.ok && 'estados' in r.data) {
          setCuenta(r.data);
          if (r.data.acceso) break;
        }
        await new Promise((res) => setTimeout(res, 3000));
      }
      if (vivo) setVerificando(false);
    })();
    return () => {
      vivo = false;
    };
  }, [regreso, usuario, api, setCuenta]);

  // Quitar «?pago=…» de la dirección una vez confirmado, para que recargar no repita nada.
  useEffect(() => {
    if (cuenta?.acceso && regreso) {
      window.history.replaceState(null, '', window.location.pathname + '#ofrenda');
    }
  }, [cuenta?.acceso, regreso]);

  const pagar = async () => {
    setError('');
    setEnviando(true);
    const r = await api<{ url?: string; ya?: boolean; error?: string }>('/api/pago/crear', { method: 'POST' });
    if (r.ok && r.data.url) {
      window.location.href = r.data.url;
      return;
    }
    setEnviando(false);
    if (r.ok && r.data.ya) {
      const e = await api<Cuenta>('/api/estado');
      if (e.ok) setCuenta(e.data);
      return;
    }
    setError(
      r.data.error === 'pagos-no-configurados'
        ? 'Los pagos con tarjeta todavía no están activados. Inténtalo más tarde.'
        : 'No pudimos abrir la página de pago. Revisa tu conexión e inténtalo de nuevo.',
    );
  };

  const of = cuenta?.ofrenda;
  const pendienteManual = usuario && cuenta && !cuenta.acceso && of?.estado === 'pendiente' && of.metodo !== 'recurrente';

  return (
    <section id="ofrenda" className="ofrenda" aria-labelledby="ofrenda-titulo">
      <p className="sobretitulo">Ofrenda</p>
      <h2 id="ofrenda-titulo">{OFRENDA.monto}</h2>
      <p>
        Con tu ofrenda se abre el camino completo de 40 días, con la narración de cada reflexión, y sostienes la labor de
        evangelización del Apostolado Católico Hechos.
      </p>

      {cuenta?.acceso ? (
        <p className="estado-ofrenda ok" role="status">
          <Check aria-hidden size={18} /> Tu ofrenda está confirmada. Gracias. Tu camino completo está abierto.
        </p>
      ) : !usuario ? (
        <>
          <p className="ayuda-ofrenda">Primero entra con tu cuenta de Google, para que el acceso quede en tu cuenta.</p>
          <BotonGoogle texto="Entrar para dar mi ofrenda" />
        </>
      ) : !cuenta ? (
        <p className="cargando">Cargando…</p>
      ) : verificando || regreso === 'gracias' ? (
        <div className="estado-ofrenda" role="status">
          <Clock aria-hidden size={18} />
          <div>
            {verificando ? (
              <p>
                <strong>Gracias.</strong> Estamos confirmando tu pago con Recurrente…
              </p>
            ) : (
              <>
                <p>
                  Tu pago aún no aparece confirmado. Si lo completaste, se abrirá en unos minutos: recarga esta página más
                  tarde. Si no llegaste a pagar, puedes intentarlo de nuevo.
                </p>
                <button type="button" className="btn btn-ofrenda" onClick={() => void pagar()} disabled={enviando}>
                  <CreditCard aria-hidden size={18} /> {enviando ? 'Abriendo…' : `Intentar de nuevo`}
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <>
          {regreso === 'cancelado' && (
            <p className="estado-ofrenda alerta" role="status">
              No se completó el pago. Cuando quieras, puedes intentarlo de nuevo.
            </p>
          )}
          {pendienteManual && (
            <p className="estado-ofrenda" role="status">
              <Clock aria-hidden size={18} /> Tenemos registrada tu ofrenda anterior ({of.autorizacion}) y la estamos
              revisando. No necesitas pagar otra vez.
            </p>
          )}
          <button type="button" className="btn btn-ofrenda" onClick={() => void pagar()} disabled={enviando}>
            <CreditCard aria-hidden size={18} /> {enviando ? 'Abriendo la página de pago…' : `Dar mi ofrenda de ${OFRENDA.monto}`}
          </button>
          <p className="ayuda-ofrenda">
            <Lock aria-hidden size={14} /> Pago seguro con tarjeta a través de Recurrente. Al aprobarse, tu camino se abre
            al instante. Mientras tanto puedes leer el día 1.
          </p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}
