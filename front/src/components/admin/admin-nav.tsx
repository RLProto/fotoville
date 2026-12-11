"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/admin", label: "Pedidos", match: (p: string) => p === "/admin" || p.startsWith("/admin/pedidos") },
  { href: "/admin/etiquetas", label: "Etiquetas", match: (p: string) => p.startsWith("/admin/etiquetas") },
  { href: "/admin/precos", label: "Preços", match: (p: string) => p.startsWith("/admin/precos") },
  { href: "/admin/perfis", label: "Perfis", match: (p: string) => p.startsWith("/admin/perfis") },
  { href: "/admin/clientes", label: "Clientes", match: (p: string) => p.startsWith("/admin/clientes") },
  { href: "/admin/cupons", label: "Cupons", match: (p: string) => p.startsWith("/admin/cupons") },
  { href: "/admin/motoboy", label: "Motoboy", match: (p: string) => p.startsWith("/admin/motoboy") },
  { href: "/admin/estatisticas", label: "Estatísticas", match: (p: string) => p.startsWith("/admin/estatisticas") },
  { href: "/admin/armazenamento", label: "Armazenamento", match: (p: string) => p.startsWith("/admin/armazenamento") },
  { href: "/admin/equipe", label: "Equipe", match: (p: string) => p.startsWith("/admin/equipe") },
  { href: "/admin/erros", label: "Erros", match: (p: string) => p.startsWith("/admin/erros") },
];

/** Abas do painel da loja. `openErrors`: erros em aberto no site, ou null para quem não vê a aba Erros. */
export function AdminNav({ openErrors }: { openErrors: number | null }) {
  const pathname = usePathname();
  const items = openErrors === null ? ITEMS.filter((item) => item.href !== "/admin/erros") : ITEMS;
  return (
    <nav aria-label="Painel da loja" className="-mx-4 overflow-x-auto border-b border-rule px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1">
        {items.map((item) => {
          const current = item.match(pathname);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                prefetch={false}
                aria-current={current ? "page" : undefined}
                className={`inline-flex min-h-11 items-center gap-2 border-b-2 px-3 font-semibold transition-colors duration-150 ${
                  current ? "border-action text-ink" : "border-transparent text-ink-2 hover:text-ink"
                }`}
              >
                {item.label}
                {item.href === "/admin/erros" && !!openErrors && (
                  <span className="badge bg-danger-soft text-danger tabular-nums">{openErrors}</span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
