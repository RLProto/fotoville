"use client";

import { PrintPreview } from "@/components/print-preview";
import { sizeName } from "@/lib/catalog-data";
import type { Photo, Product } from "@/lib/types";

export type OrderPhoto = Pick<
  Photo,
  "id" | "file_name" | "quantity" | "product_id" | "width_px" | "height_px" | "crop" | "fit" | "adjust"
> & { thumb_url: string | null };

/** Fotos enviadas no pedido, para o cliente conferir. Depois que a loja apaga as imagens, fica só a lista de nomes. */
export function OrderPhotos({ photos, products, deleted }: { photos: OrderPhoto[]; products: Product[]; deleted: boolean }) {
  const productOf = (p: OrderPhoto) => products.find((x) => x.id === p.product_id);
  const label = (p: OrderPhoto) => {
    const product = productOf(p);
    return `${p.quantity}× ${product ? sizeName(product) : p.product_id}`;
  };

  return (
    <section className="card mt-6 p-6" aria-labelledby="fotos">
      <h2 id="fotos" className="text-xl font-bold">
        Fotos <span className="font-normal text-ink-2 tabular-nums">({photos.length})</span>
      </h2>

      {deleted ? (
        <>
          <p className="mt-2 text-ink-2">As imagens deste pedido já foram apagadas do nosso servidor.</p>
          <ul className="mt-4 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {photos.map((p) => (
              <li key={p.id} className="flex min-w-0 gap-2">
                <span className="shrink-0 font-semibold tabular-nums">{label(p)}</span>
                <span className="truncate text-ink-2" title={p.file_name}>
                  {p.file_name}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <ul className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3 sm:gap-4">
          {photos.map((p) => {
            const product = productOf(p);
            return (
              <li key={p.id} className="min-w-0">
                {product && <PrintPreview src={p.thumb_url} alt={p.file_name} photo={p} product={product} resolution={360} />}
                <p className="mt-2 text-sm font-semibold tabular-nums">{label(p)}</p>
                <p className="truncate text-xs text-ink-2" title={p.file_name}>
                  {p.file_name}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
