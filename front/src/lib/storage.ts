import "server-only";
import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/**
 * Bucket de fotos via API S3. O padrão é Cloudflare R2 (sem cobrança de saída de dados),
 * mas qualquer serviço compatível funciona: Backblaze B2, Supabase Storage (S3), AWS S3.
 * O bucket é privado; todo acesso é por URL assinada de curta duração.
 */

export const hasStorage = Boolean(
  process.env.S3_ENDPOINT &&
    process.env.S3_BUCKET &&
    process.env.S3_ACCESS_KEY_ID &&
    process.env.S3_SECRET_ACCESS_KEY,
);

let client: S3Client | null = null;

function s3() {
  if (!hasStorage) throw new Error("Storage não configurado (variáveis S3_*).");
  client ??= new S3Client({
    region: process.env.S3_REGION ?? "auto",
    endpoint: process.env.S3_ENDPOINT,
    forcePathStyle: true,
    // R2 e B2 não aceitam os checksums extras que o SDK novo coloca nas URLs assinadas.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID!,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
    },
  });
  return client;
}

const bucket = () => process.env.S3_BUCKET!;

export function presignUpload(key: string, contentType: string) {
  return getSignedUrl(s3(), new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType }), {
    expiresIn: 60 * 15,
  });
}

/** Nome só em ASCII para navegador antigo e, em filename*, o nome com acentos (RFC 6266). */
function contentDisposition(name: string) {
  const ascii = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.\- ()]+/g, "_");
  const utf8 = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

export function presignDownload(key: string, opts: { downloadName?: string; expiresIn?: number } = {}) {
  return getSignedUrl(
    s3(),
    new GetObjectCommand({
      Bucket: bucket(),
      Key: key,
      ResponseContentDisposition: opts.downloadName ? contentDisposition(opts.downloadName) : undefined,
    }),
    { expiresIn: opts.expiresIn ?? 60 * 60 },
  );
}

/** O S3 aceita até 1.000 chaves por chamada de DeleteObjects. */
const DELETE_BATCH = 1000;

/** Apaga os arquivos do bucket, em lotes. Arquivo que não existe conta como apagado. */
export async function deleteObjects(keys: (string | null | undefined)[]) {
  const list = keys.filter((k): k is string => Boolean(k));
  for (let i = 0; i < list.length; i += DELETE_BATCH) {
    const batch = list.slice(i, i + DELETE_BATCH);
    const result = await s3().send(
      new DeleteObjectsCommand({ Bucket: bucket(), Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
    );
    if (result.Errors?.length) {
      const first = result.Errors[0];
      throw new Error(`${result.Errors.length} arquivo(s) não apagado(s): ${first.Key} (${first.Code} ${first.Message})`);
    }
  }
}

/**
 * URL da miniatura. Vale 24 h, e não 1 h: a tela solta a imagem longe da área visível e baixa de novo ao voltar,
 * e quem passa mais de uma hora montando o pedido via a miniatura quebrar (o link vencido dá HTTP 400).
 */
export function presignThumb(photo: { thumb_key: string | null; storage_key: string }) {
  return presignDownload(photo.thumb_key ?? photo.storage_key, { expiresIn: 60 * 60 * 24 });
}

/** Anexa a URL temporária da miniatura a cada foto. */
export async function withThumbUrls<T extends { thumb_key: string | null; storage_key: string }>(
  photos: T[],
): Promise<(T & { thumb_url: string | null })[]> {
  if (!hasStorage) return photos.map((p) => ({ ...p, thumb_url: null }));
  return Promise.all(
    photos.map(async (p) => ({ ...p, thumb_url: await presignThumb(p) })),
  );
}
