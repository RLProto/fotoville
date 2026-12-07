import Image from "next/image";
import Link from "next/link";
import { HeaderAccount } from "./header-account";
import { NavLinks } from "./nav-links";

export const NAV = [
  { href: "/precos", label: "Preços" },
  { href: "/prazos-e-frete", label: "Prazos e frete" },
  { href: "/contato", label: "Contato" },
];

export function Header() {
  return (
    <header className="sticky top-0 z-40 bg-surface/95 backdrop-blur-sm">
      <div className="container-page flex h-16 items-center justify-between gap-3 sm:gap-4">
        <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label="Fotoville, página inicial">
          <Image src="/logo-icon.png" alt="" width={36} height={36} priority className="shrink-0" />
          {/*
            O nome é logotipo: tamanho em px, não acompanha a fonte do sistema. Em telas estreitas encolhe para não
            empurrar carrinho e menu para fora da tela.
          */}
          <span
            translate="no"
            className="text-[16px] font-extrabold tracking-[0.12em] text-ink min-[400px]:text-[18px] min-[400px]:tracking-[0.18em]"
            style={{ fontStretch: "118%" }}
          >
            FOTOVILLE
          </span>
        </Link>

        <nav aria-label="Principal" className="hidden items-center lg:flex">
          <NavLinks items={NAV} />
        </nav>

        <div className="flex shrink-0 items-center gap-1">
          <HeaderAccount nav={NAV} />
        </div>
      </div>
      <div className="blade-strip h-[3px]" aria-hidden />
    </header>
  );
}
