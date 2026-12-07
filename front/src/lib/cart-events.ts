/** Avisa o cabeçalho que o carrinho mudou, para ele contar de novo as fotos. Só no navegador. */
export const CART_CHANGED = "fotoville:carrinho";

export function notifyCartChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CART_CHANGED));
}
