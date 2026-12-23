"use client";

import { XIcon } from "@phosphor-icons/react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * Recesso de fim de ano: loja fechada de 24/12/2026 a 10/01/2027; pedidos feitos depois das 17h30 de 23/12
 * saem a partir de 11/01/2027. Depois de FIM o aviso some sozinho; depois pode sair do código.
 */
const CORTE = new Date("2026-12-23T17:30:00-03:00");
const INICIO = new Date("2026-12-24T00:00:00-03:00");
const FIM = new Date("2027-01-11T00:00:00-03:00");
const KEY = "fotoville:aviso-recesso";
const FORA = ["/admin", "/checkout"];

const semAssinatura = () => () => {};
/** 0: antes do corte; 1: depois do corte, loja ainda aberta; 2: em recesso. */
const fase = () => {
  const agora = Date.now();
  return agora >= INICIO.getTime() ? 2 : agora >= CORTE.getTime() ? 1 : 0;
};
const noServidor = () => 0;

/**
 * Aviso de recesso. No site: uma vez por visita (aba), em qualquer página fora do painel e do pagamento.
 * Com `sempre` (tela Entrega e pagamento): toda vez que a tela abre.
 */
export function RecessoDialog({ sempre = false }: { sempre?: boolean }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  // O texto muda no corte e no início do recesso; a página em cache pode ter sido gerada antes disso
  const etapa = useSyncExternalStore(semAssinatura, fase, noServidor);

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
    // Foco na própria janela: o leitor de tela lê o aviso, e nenhum botão aparece contornado no celular
    dialogRef.current?.focus();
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
      tabIndex={-1}
      aria-labelledby="recesso-titulo"
      aria-describedby="recesso-texto"
      onClose={remember}
      onClick={(e) => e.target === dialogRef.current && dialogRef.current.close()}
      className="m-auto w-[min(100vw-1.5rem,27rem)] max-w-none overflow-hidden rounded-panel bg-surface p-0 shadow-lift outline-none backdrop:bg-ink/70"
    >
      <div className="flex items-start justify-between gap-3 bg-blade-plum py-5 pr-3 pl-6 text-surface">
        <h2 id="recesso-titulo" className="display-md pt-1.5 text-2xl text-balance">
          Recesso de fim de ano
        </h2>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Fechar aviso"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-control text-surface hover:bg-surface/15 focus-visible:outline-surface"
        >
          <XIcon size={22} aria-hidden />
        </button>
      </div>

      <div className="p-6">
        <div id="recesso-texto">
          <p className="text-lg text-ink-2">Caros clientes,</p>
          <p className="mt-2 text-lg">
            {etapa === 2 ? (
              <>
                A Fotoville está de recesso até <strong className="font-bold whitespace-nowrap">10/01</strong>.
              </>
            ) : (
              <>
                A Fotoville estará de recesso entre <strong className="font-bold whitespace-nowrap">24/12 e 10/01</strong>.
              </>
            )}
          </p>
          <p className="mt-4 rounded-control bg-warning-soft px-4 py-3">
            {etapa === 0 ? "Pedidos feitos após as 17h30 de 23/12" : "Pedidos feitos agora"} só serão entregues{" "}
            <strong className="font-bold whitespace-nowrap">a partir de 11/01/2027</strong>.
          </p>
          <p className="mt-4 font-semibold text-ink-2">Boas festas!</p>
        </div>
        <button type="button" onClick={() => dialogRef.current?.close()} className="btn btn-primary mt-6 w-full">
          Entendi
        </button>
      </div>
      <div className="blade-strip h-1.5" aria-hidden />
    </dialog>
  );
}
