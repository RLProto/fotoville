import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PROTECTED = ["/carrinho", "/checkout", "/pedido", "/conta", "/admin"];

export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return NextResponse.next({ request });

  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // Renova o token da sessão; não coloque lógica entre createServerClient e getClaims.
  // getClaims confere a assinatura do token aqui mesmo (chave ES256 publicada pelo projeto), sem ir ao
  // servidor do Auth a cada requisição; só vai lá para renovar o token vencido. Páginas e rotas que
  // precisam do usuário continuam conferindo com getUser.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims ?? null;

  const { pathname, search } = request.nextUrl;
  // A escolha do tamanho (/enviar) é pública; o envio em si (/enviar/<tamanho>) pede login.
  const isProtected = pathname.startsWith("/enviar/") || PROTECTED.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (!user && isProtected) {
    const login = request.nextUrl.clone();
    // Quem chega ao envio sem conta quase sempre é cliente novo: cadastro primeiro, com o link "Entrar" ao lado
    login.pathname = pathname.startsWith("/enviar/") ? "/cadastro" : "/entrar";
    login.search = `?proximo=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(login);
  }

  return response;
}

export const config = {
  // Só onde o servidor lê o usuário numa página (Server Component não grava cookie: o token vencido tem de ser
  // renovado aqui) e as páginas restritas. Cada passagem por aqui é uma chamada de função paga no Vercel.
  // Rotas de API ficam de fora: elas renovam o token sozinhas (lá o cookie pode ser gravado). A exceção é
  // /api/erros, que lê o usuário só depois de responder, quando já não dá para gravar cookie.
  // Página nova que leia o usuário no servidor (getUser, getProfile, getProducts) entra nesta lista.
  matcher: [
    "/",
    "/admin/:path*",
    "/auth/:path*",
    "/cadastro",
    "/carrinho",
    "/checkout",
    "/conta",
    "/entrar",
    "/enviar/:path*",
    "/nova-senha",
    "/pedido/:path*",
    "/precos",
    "/promocoes",
    "/recuperar-senha",
    "/api/erros",
  ],
};
