"use client";

import { CalendarStarIcon, XIcon } from "@phosphor-icons/react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";

/** Recesso de fim de ano 2026/2027. Depois de FIM o aviso some sozinho; depois pode sair do código. */
const INICIO = new Date("2026-12-24T17:30:00-03:00");
const FIM = new Date("2027-01-11T00:00:00-03:00");
const KEY = "fotoville:aviso-recesso";
const FORA = ["/admin", "/checkout"];

const semAssinatura = () => () => {};
const jaComecou = () => Date.now() >= INICIO.getTime();
const noServidor = () => false;

/**
 * Aviso de recesso. No site: uma vez por visita (aba), em qualquer página fora do painel e do pagamento.
 * Com `sempre` (tela Entrega e pagamento): toda vez que a tela abre.
 */
export function RecessoDialog({ sempre = false }: { sempre?: boolean }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  // O texto muda quando o recesso começa; a página em cache pode ter sido gerada antes disso
  const emRecesso = useSyncExternalStore(semAssinatura, jaComecou, noServidor);

  useEffect(() => {
    if (Date.now() >= FIM.getTime()) return;
    if (!sempre) {
      if (FORA.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return;
      try {
        if (sessionStorage.getItem(KEY)) return;
      } catch {
        // Sem acesso ao armazenamento: mostra mesmo assim.
      }
    }
    if (dialogRef.current?.open) return;
    dialogRef.current?.showModal();
    // Foco no "Entendi", não no X do canto
    okRef.current?.focus();
    // Só na chegada: navegar pelo site não reabre o aviso
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sempre]);

  function remember() {
    try {
      sessionStorage.setItem(KEY, "1");
    } catch {
      // Sem acesso ao armazenamento: o aviso volta na próxima página aberta do zero.
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="recesso-titulo"
      aria-describedby="recesso-texto"
      onClose={remember}
      onClick={(e) => e.target === dialogRef.current && dialogRef.current.close()}
      className="m-auto w-[min(100vw-1.5rem,27rem)] max-w-none overflow-hidden rounded-panel bg-surface p-0 shadow-lift outline-none backdrop:bg-ink/70"
    >
      <div className="relative bg-blade-plum px-6 pt-6 pb-5 text-surface">
        <CalendarStarIcon size={34} aria-hidden />
        <h2 id="recesso-titulo" className="display-md mt-3 text-2xl text-balance">
          Recesso de fim de ano
        </h2>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Fechar aviso"
          className="absolute top-3 right-3 inline-flex size-11 items-center justify-center rounded-control text-surface hover:bg-surface/15 focus-visible:outline-surface"
        >
          <XIcon size={22} aria-hidden />
        </button>
      </div>

      <div className="p-6">
        <div id="recesso-texto">
          <p className="text-lg text-ink-2">
            {emRecesso ? (
              <>A Fotoville está em recesso.</>
            ) : (
              <>
                A Fotoville entra em recesso a partir de <strong className="font-bold text-ink">24/12/2026</strong>.
              </>
            )}
          </p>
          <p className="mt-4 rounded-control bg-warning-soft px-4 py-3 text-ink">
            {emRecesso ? "Pedidos feitos agora" : "Pedidos feitos após as 17h30 de 24/12"} só serão entregues{" "}
            <strong className="font-bold whitespace-nowrap">após 11/01/2027</strong>.
          </p>
          <p className="display-md mt-5 text-xl">Boas festas!</p>
        </div>
        <button type="button" onClick={() => dialogRef.current?.close()} ref={okRef} className="btn btn-primary mt-6 w-full">
          Entendi
        </button>
      </div>
      <div className="blade-strip h-1.5" aria-hidden />
    </dialog>
  );
}
