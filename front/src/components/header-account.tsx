"use client";

import { HandbagIcon, StorefrontIcon, UserIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { CART_CHANGED } from "@/lib/cart-events";
import { hasSupabase } from "@/lib/site";
import { createClient } from "@/lib/supabase/client";
import { MobileMenu } from "./mobile-menu";

type Account = { loggedIn: boolean; isAdmin: boolean; count: number };

/**
 * Login, carrinho e painel no cabeçalho. Lidos no navegador, direto no Supabase (com a sessão e o RLS do
 * cliente): assim o layout não depende de cookies e as páginas sem dados do cliente saem prontas do cache.
 */
export function HeaderAccount({ nav }: { nav: { href: string; label: string }[] }) {
  const pathname = usePathname();
  // Sem Supabase configurado não há conta para ler
  const [account, setAccount] = useState<Account | null>(hasSupabase ? null : { loggedIn: false, isAdmin: false, count: 0 });
  const [version, setVersion] = useState(0);

  // O carrinho muda por envio, cópias ou remoção (evento) e ao trocar de página (pedido fechado, carrinho apagado)
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    // Página restaurada pelo botão voltar do navegador (bfcache): o carrinho pode ter mudado em outra página
    const restored = (e: PageTransitionEvent) => e.persisted && bump();
    window.addEventListener(CART_CHANGED, bump);
    window.addEventListener("pageshow", restored);
    return () => {
      window.removeEventListener(CART_CHANGED, bump);
      window.removeEventListener("pageshow", restored);
    };
  }, []);

  useEffect(() => {
    if (!hasSupabase) return;
    const supabase = createClient();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") setVersion((v) => v + 1);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!hasSupabase) return;
    let alive = true;
    (async () => {
      const supabase = createClient();
      const { data } = await supabase.auth.getSession();
      const user = data.session?.user;
      if (!user) {
        if (alive) setAccount({ loggedIn: false, isAdmin: false, count: 0 });
        return;
      }
      const [photos, profile] = await Promise.all([
        // Soma as cópias: é o que o cliente paga e o que o carrinho mostra
        supabase.from("photos").select("quantity").eq("user_id", user.id).is("order_id", null),
        supabase.from("profiles").select("is_admin").eq("id", user.id).maybeSingle(),
      ]);
      if (!alive) return;
      const count = (photos.data ?? []).reduce((sum, p) => sum + (p.quantity ?? 1), 0);
      setAccount((prev) => ({
        loggedIn: true,
        // Falha de rede: mantém o que já estava na tela
        isAdmin: profile.error ? Boolean(prev?.isAdmin) : Boolean(profile.data?.is_admin),
        count: photos.error ? (prev?.count ?? 0) : count,
      }));
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [pathname, version]);

  const loggedIn = Boolean(account?.loggedIn);
  const count = account?.count ?? 0;

  return (
    <>
      {account?.isAdmin && (
        // De 768 a 1279 px (com o botão Enviar fotos e, a partir de 1024, o menu) fica só o ícone
        <Link
          href="/admin"
          title="Painel da loja"
          className="hidden min-h-11 items-center gap-2 rounded-control px-3 font-medium text-ink-2 transition-colors duration-150 hover:bg-ink/[0.05] hover:text-ink sm:inline-flex"
        >
          <StorefrontIcon size={20} aria-hidden />
          <span className="md:max-xl:sr-only">Painel da loja</span>
        </Link>
      )}
      <Link
        href={loggedIn ? "/conta" : "/entrar"}
        // Enquanto a sessão não foi lida, o espaço fica reservado (sem "Entrar" piscando para quem está logado)
        className={`hidden min-h-11 items-center gap-2 rounded-control px-3 font-medium text-ink-2 transition-colors duration-150 hover:bg-ink/[0.05] hover:text-ink sm:inline-flex ${account ? "" : "invisible"}`}
      >
        <UserIcon size={20} aria-hidden />
        <span>{loggedIn ? "Minha conta" : "Entrar"}</span>
      </Link>
      <Link
        href="/carrinho"
        className="relative inline-flex size-11 items-center justify-center rounded-control text-ink-2 transition-colors duration-150 hover:bg-ink/[0.05] hover:text-ink"
        aria-label={count ? `Carrinho, ${count} ${count === 1 ? "foto" : "fotos"}` : "Carrinho"}
      >
        <HandbagIcon size={23} aria-hidden />
        {count > 0 && (
          <span className="absolute top-1 right-0.5 min-w-5 rounded-[3px] bg-ink px-1 text-center text-xs leading-5 font-semibold text-surface tabular-nums">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </Link>
      <Link href="/enviar" className="btn btn-accent btn-sm ml-1 hidden md:inline-flex">
        Enviar fotos
      </Link>
      <MobileMenu items={nav} loggedIn={loggedIn} isAdmin={Boolean(account?.isAdmin)} />
    </>
  );
}
