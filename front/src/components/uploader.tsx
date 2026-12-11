"use client";

import {
  ArrowsOutCardinalIcon,
  CircleNotchIcon,
  CopyIcon,
  CornersOutIcon,
  FrameCornersIcon,
  ImagesIcon,
  MagicWandIcon,
  MinusIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  TrashIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DEFAULT_ADJUST, isNeutralAdjust } from "@/lib/adjust";
import { LOW_DPI, printDpi } from "@/lib/crop";
import { formatBRL, plural } from "@/lib/format";
import { decodeImage, loadImage } from "@/lib/decode-image";
import { heicToJpeg, isHeic, looksLikeHeic } from "@/lib/heic";
import { jpegName } from "@/lib/heic-format";
import { notifyCartChanged } from "@/lib/cart-events";
import { analyzeImage } from "@/lib/photo-render";
import { minCopies, nearTier, regularPrice, unitPrice } from "@/lib/pricing";
import { fileDetail, reportError } from "@/lib/report-error";
import { whatsappLink } from "@/lib/site";
import type { Adjust, Crop, Finish, PhotoView, Product } from "@/lib/types";
import { ACCEPTED_TYPES, MAX_FILE_BYTES, putWithProgress, readImage, runPool, withContentType } from "@/lib/upload-client";
import { BorderAll } from "./border-all";
import { CopiesInput, MAX_COPIES } from "./copies-input";
import { PhotoEditor } from "./photo-editor";
import { PrintShape } from "./print-shape";
import { QuickFrame } from "./quick-frame";


type Presigned = { name: string; key: string; thumbKey: string; uploadUrl: string; thumbUploadUrl: string };
/** Foto que não foi enviada. `file` presente: a falha foi de rede ou do servidor, e dá para tentar de novo. */
type Failure = { name: string; message: string; file?: File };

/** A sessão caiu com a página aberta: o servidor respondeu 401. */
class SessionExpired extends Error {}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    });
  } catch {
    throw new Error("Sem conexão com o site. Confira a internet e tente de novo.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new SessionExpired("Sua sessão expirou. Entre de novo para continuar.");
  if (!res.ok) throw new Error(data.error ?? "Algo deu errado. Tente de novo.");
  return data as T;
}

export function Uploader({
  product,
  initialPhotos,
  storageReady,
}: {
  product: Product;
  initialPhotos: PhotoView[];
  storageReady: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  /** URLs locais (miniatura e original) das fotos enviadas nesta sessão. */
  const [localUrls, setLocalUrls] = useState<Record<string, { thumb: string; original: string }>>({});
  const urlsToRevoke = useRef<string[]>([]);

  const [photos, setPhotos] = useState(initialPhotos);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; ratio: number } | null>(null);
  const [failures, setFailures] = useState<Failure[]>([]);
  /** Sessão caída no meio do envio: as fotos que faltam não são enviadas, e uma só mensagem pede o login. */
  const [sessionLost, setSessionLost] = useState(false);
  const sessionLostRef = useRef(false);
  /** Fotos que já estavam na lista (mesmo nome e medidas) e ficaram de fora do envio, até o cliente confirmar. */
  const [skipped, setSkipped] = useState<File[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<PhotoView | null>(null);
  /** Remoção com prazo para desfazer: a foto só é apagada de verdade depois de alguns segundos. */
  const pendingRemoval = useRef<{ photo: PhotoView; index: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const [undoable, setUndoable] = useState<PhotoView | null>(null);

  useEffect(() => {
    const pending = pendingRemoval;
    // Saiu da página com uma remoção pendente: conclui a remoção mesmo assim.
    const flush = () => {
      const current = pending.current;
      if (!current) return;
      clearTimeout(current.timer);
      pending.current = null;
      fetch(`/api/photos/${current.photo.id}`, { method: "DELETE", keepalive: true }).catch(() => {});
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  /**
   * Cópias: a tela muda na hora; a gravação espera o cliente parar de tocar e sai uma por vez por foto,
   * sempre com o valor mais recente. Toques rápidos no + e − não chegam fora de ordem ao servidor.
   */
  const quantities = useRef(
    new Map<string, { want: number; saved: number; timer: ReturnType<typeof setTimeout> | null; chain: Promise<void> }>(),
  );
  /** Fotos como estão na tela, para uma gravação em andamento saber se a foto continua na lista. */
  const photosRef = useRef(photos);
  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  useEffect(() => {
    const pending = quantities.current;
    // Saiu da página antes de a gravação sair: grava mesmo assim.
    const flush = () => {
      for (const [id, entry] of pending) {
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = null;
        if (entry.want === entry.saved) continue;
        fetch(`/api/photos/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ quantity: entry.want }),
          keepalive: true,
        }).catch(() => {});
        entry.saved = entry.want;
      }
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  /** O contador do carrinho no topo soma as cópias: atualiza uma vez só, depois de uma sequência de toques. */
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const timer = refreshTimer;
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  function scheduleRefresh() {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      router.refresh();
      notifyCartChanged();
    }, 1200);
  }

  useEffect(() => {
    const urls = urlsToRevoke.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const copies = photos.reduce((sum, p) => sum + p.quantity, 0);
  const unit = unitPrice(product, copies);
  const regular = regularPrice(product);
  const subtotal = copies * unit;
  const next = nearTier(product, copies);
  /** Mínimo de fotos do tamanho (Mini Polaroid: 2). Só cobra depois da primeira foto. */
  const minimum = minCopies(product);
  const missing = photos.length ? Math.max(0, minimum - copies) : 0;

  /** Modo "Enquadrar": no celular, libera arrastar as fotos para enquadrar sem abrir o editor. */
  const [framing, setFraming] = useState(false);
  /** Cópias para aplicar a todas as fotos de uma vez. */
  const [bulkCopies, setBulkCopies] = useState(1);
  /** Aviso visível por alguns segundos (envio concluído, ação aplicada a todas). */
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  const uploading = Boolean(progress);
  // Envio em andamento: o navegador pergunta antes de fechar ou recarregar a página
  useEffect(() => {
    if (!uploading) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);
  // Envio em andamento: a tela do celular não apaga (com a tela apagada, o envio para)
  useEffect(() => {
    if (!uploading || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let active = true;
    const acquire = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock
        .request("screen")
        .then((sentinel) => {
          if (active) lock = sentinel;
          else void sentinel.release();
        })
        .catch(() => {});
    };
    acquire();
    // O sistema solta a trava quando a aba sai da frente: volta a travar quando ela volta
    document.addEventListener("visibilitychange", acquire);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", acquire);
      lock?.release().catch(() => {});
    };
  }, [uploading]);

  function pickFiles() {
    openPicker();
  }

  /**
   * Abre a escolha de arquivos. No Android, o Chrome usa o seletor de fotos do sistema quando todos os tipos
   * aceitos são imagens, e esse seletor entrega arquivos que o Chrome não consegue ler (NotReadableError,
   * crbug.com/40123366). Um tipo a mais, que não é imagem, faz o Chrome abrir o seletor normal: Arquivos
   * filtrado em imagens, com Galeria, Fotos e Drive no menu. Não pode ser application/octet-stream, que tira o filtro.
   * No iPhone/iPad, sem HEIC na lista, o aparelho já entrega JPG.
   */
  function openPicker() {
    const input = inputRef.current;
    if (!input) return;
    const ua = navigator.userAgent;
    const android = /Android/i.test(ua);
    const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    input.accept = [
      ...ACCEPTED_TYPES,
      ...(ios ? [] : ["image/heic", "image/heif", ".heic", ".heif"]),
      ...(android ? ["application/x-fotoville"] : []),
    ].join(",");
    input.click();
  }

  async function upload(fileList: FileList | File[]) {
    const files = [...fileList];
    if (!files.length || progress) return;

    const rejected: Failure[] = [];
    const valid = files.filter((file) => {
      if (!ACCEPTED_TYPES.includes(file.type) && !looksLikeHeic(file)) {
        rejected.push({ name: file.name, message: "Formato não aceito. Envie JPG, PNG, WebP ou HEIC." });
        return false;
      }
      if (file.size > MAX_FILE_BYTES) {
        rejected.push({ name: file.name, message: "Arquivo maior que 50 MB. Envie uma versão menor." });
        return false;
      }
      return true;
    });

    // Lê o começo de cada foto já na seleção, enquanto o celular garante o acesso a ela.
    const probes = await Promise.all(
      valid.map((file) =>
        file
          .slice(0, 64 * 1024)
          .arrayBuffer()
          .then(
            () => null,
            (err: unknown) => err ?? "falha de leitura",
          ),
      ),
    );
    const ready = valid.filter((file, i) => {
      if (probes[i] === null) return true;
      reportError("envio", probes[i], { ...fileDetail(file), etapa: "leitura na seleção", product: product.id });
      rejected.push({ name: file.name, message: "Não foi possível ler esta foto. Selecione de novo." });
      return false;
    });
    setFailures(rejected);
    setNotice(null);
    if (!ready.length) return;

    // Repetida = mesmo nome e mesmas medidas de uma foto que já está neste tamanho. Fica de fora, com aviso.
    const fresh: File[] = [];
    const repeated: File[] = [];
    for (const file of ready) {
      const name = looksLikeHeic(file) ? jpegName(file.name) : file.name;
      const sameName = photos.filter((p) => p.file_name === name);
      if (!sameName.length) {
        fresh.push(file);
        continue;
      }
      let source = file;
      let size: { width: number; height: number } | null = null;
      try {
        // HEIC só dá para medir convertido
        if (await isHeic(file)) source = await heicToJpeg(file);
        const decoded = await decodeImage(source);
        size = { width: decoded.width, height: decoded.height };
        decoded.close();
      } catch {
        // Não deu para medir: trata como nova e deixa o envio apontar o erro, se houver
      }
      const dup = size && sameName.some((p) => p.width_px === size.width && p.height_px === size.height);
      (dup ? repeated : fresh).push(source);
    }
    setSkipped(repeated);

    // Acabamento único do tamanho: não é escolha do cliente nem aparece no site
    if (fresh.length) await send(fresh, product.finishes[0]);
  }

  /** Remove todas as fotos deste tamanho do carrinho, depois da confirmação. */
  async function clearAll() {
    setClearing(true);
    try {
      await api(`/api/photos?product=${encodeURIComponent(product.id)}`, { method: "DELETE" });
      // Cópias que ainda iam ser gravadas não têm mais foto
      for (const entry of quantities.current.values()) if (entry.timer) clearTimeout(entry.timer);
      quantities.current.clear();
      setPhotos([]);
      setSkipped([]);
      setConfirmClear(false);
      setNotice("Todas as fotos foram removidas.");
      setToast("Todas as fotos foram removidas.");
      router.refresh();
      notifyCartChanged();
    } catch (err) {
      reportError("fotos", err, { etapa: "remover todas", product: product.id, count: photos.length });
      setNotice("Não foi possível remover as fotos. Tente de novo.");
      setToast("Não foi possível remover as fotos. Tente de novo.");
    }
    setClearing(false);
  }

  async function send(valid: File[], finish: Finish) {
    const ratios = new Array(valid.length).fill(0);
    let done = 0;
    let sent = 0;
    const report = () =>
      setProgress({ done, total: valid.length, ratio: ratios.reduce((a, b) => a + b, 0) / valid.length });
    report();
    sessionLostRef.current = false;
    setSessionLost(false);

    await runPool(
      valid.map((file, index) => ({ file, index })),
      3,
      async ({ file: selected, index }) => {
        let file = selected;
        let step = "leitura da imagem";
        /** O servidor recusou o arquivo (formato, tamanho): tentar de novo não adianta. */
        let rejectedByServer = false;
        if (sessionLostRef.current) {
          ratios[index] = 1;
          done += 1;
          report();
          return;
        }
        try {
          if (await isHeic(file)) {
            step = "conversão HEIC";
            file = await heicToJpeg(file);
            step = "leitura da imagem";
          } else {
            file = await withContentType(file);
          }
          const { width, height, thumb } = await readImage(file);
          step = "preparar envio";
          const { uploads } = await api<{ uploads: (Presigned & { error?: string })[] }>("/api/upload/presign", {
            method: "POST",
            body: JSON.stringify({ files: [{ name: file.name, type: file.type, size: file.size }] }),
          });
          const target = uploads[0];
          if (target.error) {
            rejectedByServer = true;
            throw new Error(target.error);
          }

          step = "envio ao armazenamento";
          await Promise.all([
            putWithProgress(target.uploadUrl, file, file.type, (r) => {
              ratios[index] = r * 0.95;
              report();
            }),
            putWithProgress(target.thumbUploadUrl, thumb, "image/jpeg"),
          ]);

          step = "registrar foto";
          const { photo } = await api<{ photo: PhotoView }>("/api/photos", {
            method: "POST",
            body: JSON.stringify({
              product_id: product.id,
              storage_key: target.key,
              thumb_key: target.thumbKey,
              file_name: file.name,
              width_px: width,
              height_px: height,
              finish,
            }),
          });

          const local = { thumb: URL.createObjectURL(thumb), original: URL.createObjectURL(file) };
          urlsToRevoke.current.push(local.thumb, local.original);
          setLocalUrls((map) => ({ ...map, [photo.id]: local }));
          setPhotos((list) => [...list, photo]);
          sent += 1;
        } catch (err) {
          if (err instanceof SessionExpired) {
            if (!sessionLostRef.current) {
              sessionLostRef.current = true;
              setSessionLost(true);
              reportError("envio", err, { ...fileDetail(file), etapa: step, product: product.id, fotos: valid.length });
            }
            return;
          }
          reportError("envio", err, { ...fileDetail(file), etapa: step, product: product.id });
          const unreadable = err instanceof DOMException && err.name === "NotReadableError";
          const message = unreadable
            ? "A foto ficou indisponível durante o envio. Selecione de novo."
            : err instanceof Error
              ? err.message
              : "Não foi enviada. Tente de novo.";
          // Foto que não abre ou formato recusado não melhora tentando de novo; queda de conexão, sim
          const retry = !unreadable && step !== "leitura da imagem" && step !== "conversão HEIC" && !rejectedByServer;
          setFailures((list) => [...list, { name: file.name, message, file: retry ? file : undefined }]);
        } finally {
          ratios[index] = 1;
          done += 1;
          report();
        }
      },
    );

    setProgress(null);
    if (sent) {
      const message = `${plural(sent, "foto enviada", "fotos enviadas")}.`;
      setNotice(message);
      setToast(message);
    }
    router.refresh(); // a lista volta certa pelo botão voltar do navegador
    notifyCartChanged(); // contador do carrinho no topo
  }

  /** Atualização otimista: aplica na tela, grava no servidor e, se falhar, volta só o que mudou. */
  async function patch(id: string, changes: Partial<Pick<PhotoView, "finish" | "crop" | "fit" | "adjust">>) {
    const previous = photos.find((p) => p.id === id);
    setPhotos((list) => list.map((p) => (p.id === id ? { ...p, ...changes } : p)));
    try {
      await api(`/api/photos/${id}`, { method: "PATCH", body: JSON.stringify(changes) });
    } catch (err) {
      if (previous) {
        const restore = Object.fromEntries(Object.keys(changes).map((k) => [k, previous[k as keyof typeof changes]]));
        setPhotos((list) => list.map((p) => (p.id === id ? { ...p, ...restore } : p)));
      }
      reportError("fotos", err, { etapa: "salvar alteração", photo: id, campos: Object.keys(changes) });
      throw err;
    }
  }

  /** Grava as cópias de uma foto depois das gravações anteriores dela, com o valor mais recente. */
  function saveQuantity(id: string) {
    const entry = quantities.current.get(id);
    if (!entry) return Promise.resolve();
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    entry.chain = entry.chain.then(async () => {
      const sent = entry.want;
      if (sent === entry.saved) return;
      try {
        await api(`/api/photos/${id}`, { method: "PATCH", body: JSON.stringify({ quantity: sent }) });
        entry.saved = sent;
        scheduleRefresh();
      } catch (err) {
        // Foto removida no meio: não há o que avisar
        if (!photosRef.current.some((p) => p.id === id)) return;
        reportError("fotos", err, { etapa: "salvar cópias", photo: id, quantity: sent });
        // O cliente já mudou de novo: a próxima gravação leva o valor novo
        if (entry.want !== sent) return;
        entry.want = entry.saved;
        setPhotos((list) => list.map((p) => (p.id === id ? { ...p, quantity: entry.saved } : p)));
        const message = err instanceof Error ? err.message : "Não foi possível salvar as cópias. Tente de novo.";
        setNotice(message);
        setToast(message);
      }
    });
    return entry.chain;
  }

  function setQuantity(photo: PhotoView, value: number) {
    const quantity = Math.min(MAX_COPIES, Math.max(1, value));
    const entry = quantities.current.get(photo.id) ?? {
      want: photo.quantity,
      saved: photo.quantity,
      timer: null,
      chain: Promise.resolve(),
    };
    entry.want = quantity;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => void saveQuantity(photo.id), 450);
    quantities.current.set(photo.id, entry);
    setPhotos((list) => list.map((p) => (p.id === photo.id ? { ...p, quantity } : p)));
  }

  /** Grava agora as cópias que esperavam o cliente parar de tocar. */
  const flushQuantities = () => Promise.all([...quantities.current.keys()].map(saveQuantity));
  const quantitiesPending = () => [...quantities.current.values()].some((q) => q.timer || q.want !== q.saved);

  const restore = (photo: PhotoView, index: number) =>
    setPhotos((list) => {
      const next = list.filter((p) => p.id !== photo.id);
      next.splice(Math.min(index, next.length), 0, photo);
      return next;
    });

  async function commitRemoval(photo: PhotoView, index: number) {
    try {
      await api(`/api/photos/${photo.id}`, { method: "DELETE" });
      router.refresh();
      notifyCartChanged();
    } catch (err) {
      reportError("fotos", err, { etapa: "remover foto", photo: photo.id });
      restore(photo, index);
      setNotice(`Não foi possível remover ${photo.file_name}. Ela voltou para a lista.`);
    }
  }

  /** Conclui agora a remoção pendente, se houver. */
  async function flushRemoval() {
    const pending = pendingRemoval.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingRemoval.current = null;
    setUndoable(null);
    await commitRemoval(pending.photo, pending.index);
  }

  function remove(photo: PhotoView) {
    void flushRemoval();
    const index = photos.findIndex((p) => p.id === photo.id);
    setPhotos((list) => list.filter((p) => p.id !== photo.id));
    const timer = setTimeout(() => {
      pendingRemoval.current = null;
      setUndoable(null);
      void commitRemoval(photo, index);
    }, 6000);
    pendingRemoval.current = { photo, index, timer };
    setUndoable(photo);
    setNotice(`${photo.file_name} removida.`);
  }

  function undoRemoval() {
    const pending = pendingRemoval.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingRemoval.current = null;
    setUndoable(null);
    restore(pending.photo, pending.index);
    setNotice(`${pending.photo.file_name} voltou para a lista.`);
  }

  /** Grava a mesma ação em várias fotos numa requisição só: todas ou nenhuma. */
  const saveMany = (changes: ({ id: string; quantity: number } | { id: string; adjust: Adjust | null })[]) =>
    api("/api/photos", { method: "PATCH", body: JSON.stringify({ product_id: product.id, changes }) });

  async function applyToAll(changes: { quantity: number }) {
    // Cópias ainda por gravar saem antes, para não chegarem depois e desfazerem esta
    await flushQuantities();
    const before = photosRef.current;
    if (!before.length) return;
    setPhotos((list) => list.map((p) => ({ ...p, ...changes })));
    try {
      await saveMany(before.map((p) => ({ id: p.id, quantity: changes.quantity })));
      for (const p of before) {
        const entry = quantities.current.get(p.id);
        if (entry) entry.want = entry.saved = changes.quantity;
      }
      setNotice("Aplicado a todas as fotos.");
      setToast("Aplicado a todas as fotos.");
      router.refresh();
      notifyCartChanged();
    } catch (err) {
      reportError("fotos", err, { etapa: "aplicar a todas", ...changes, count: before.length });
      setPhotos(before);
      const message = err instanceof Error ? err.message : "Não foi possível aplicar a todas. Tente de novo.";
      setNotice(message);
      setToast(message);
    }
  }

  const thumbOf = (p: PhotoView) => localUrls[p.id]?.thumb ?? p.thumb_url;
  const compact = photos.length > 0;

  const [autoBusy, setAutoBusy] = useState(false);
  const allAuto = photos.length > 0 && photos.every((p) => p.adjust?.auto);

  /** Liga o ajuste automático em todas as fotos (calculado pela miniatura) ou desliga em todas. */
  async function autoAll() {
    const before = photos;
    const next = new Map<string, Adjust | null>();
    setAutoBusy(true);
    if (allAuto) {
      for (const p of before) {
        const adjust = { ...(p.adjust ?? DEFAULT_ADJUST), auto: null };
        next.set(p.id, isNeutralAdjust(adjust) ? null : adjust);
      }
    } else {
      await runPool(
        before.filter((p) => !p.adjust?.auto),
        4,
        async (p) => {
          const src = thumbOf(p);
          if (!src) return;
          try {
            const image = await loadImage(src);
            const auto = analyzeImage(image);
            image.close();
            next.set(p.id, { ...(p.adjust ?? DEFAULT_ADJUST), auto });
          } catch (err) {
            // Miniatura indisponível: essa foto fica como está.
            reportError("ajuste", err, { etapa: "ajuste automático em todas", photo: p.id }, "warning");
          }
        },
      );
    }

    setPhotos((list) => list.map((p) => (next.has(p.id) ? { ...p, adjust: next.get(p.id)! } : p)));
    try {
      if (next.size) await saveMany([...next].map(([id, adjust]) => ({ id, adjust })));
      const message = allAuto ? "Ajuste automático removido de todas." : "Ajuste automático aplicado a todas.";
      setNotice(message);
      setToast(message);
    } catch (err) {
      reportError("ajuste", err, { etapa: "gravar ajuste automático em todas", count: next.size });
      setPhotos(before);
      const message = err instanceof Error ? err.message : "Não foi possível aplicar a todas. Tente de novo.";
      setNotice(message);
      setToast(message);
    }
    setAutoBusy(false);
  }

  /** Liga ou desliga "imprimir a foto inteira" de uma foto, sem abrir o editor. */
  function toggleFit(photo: PhotoView) {
    patch(photo.id, { fit: !photo.fit }).catch(() => setNotice("Não foi possível salvar. Tente de novo."));
  }

  const [borderBusy, setBorderBusy] = useState(false);
  const [borderOpen, setBorderOpen] = useState(false);
  /** Borda que todas as fotos já têm igual (para o botão mostrar o estado). */
  const commonBorder =
    photos.length > 0 &&
    photos[0].adjust?.border &&
    photos.every((p) => p.adjust?.border?.color === photos[0].adjust?.border?.color && p.adjust?.border?.mm === photos[0].adjust?.border?.mm)
      ? photos[0].adjust!.border
      : null;

  /** Grava a mesma borda (ou nenhuma) em todas as fotos. O corte de cada uma segue a nova janela. */
  async function borderAll(border: Adjust["border"]) {
    const before = photos;
    setBorderBusy(true);
    const next = new Map<string, Adjust | null>();
    for (const p of before) {
      const adjust = { ...(p.adjust ?? DEFAULT_ADJUST), border };
      next.set(p.id, isNeutralAdjust(adjust) ? null : adjust);
    }
    setPhotos((list) => list.map((p) => ({ ...p, adjust: next.get(p.id) ?? null })));
    try {
      if (next.size) await saveMany([...next].map(([id, adjust]) => ({ id, adjust })));
      const message = border ? "Borda aplicada a todas." : "Borda tirada de todas.";
      setNotice(message);
      setToast(message);
      router.refresh();
    } catch (err) {
      reportError("ajuste", err, { etapa: "borda em todas", count: next.size });
      setPhotos(before);
      const message = err instanceof Error ? err.message : "Não foi possível aplicar a todas. Tente de novo.";
      setNotice(message);
      setToast(message);
    }
    setBorderBusy(false);
  }

  const editingIndex = editing ? photos.findIndex((p) => p.id === editing.id) : -1;
  const nextToEdit = editingIndex >= 0 ? photos[editingIndex + 1] : undefined;

  const goToCart = async (e: React.MouseEvent) => {
    if (progress) return e.preventDefault();
    // Remoção ou cópias ainda por gravar: grava antes, para o carrinho abrir já certo
    if (pendingRemoval.current || quantitiesPending()) {
      e.preventDefault();
      await Promise.all([flushRemoval(), flushQuantities()]);
      router.push("/carrinho");
    }
  };

  const fileInput = (
    <input
      ref={inputRef}
      id="arquivos"
      type="file"
      multiple
      className="hidden"
      tabIndex={-1}
      aria-hidden
      onChange={(e) => {
        const input = e.currentTarget;
        if (!input.files?.length) return;
        // Só limpa o campo depois do envio: no Android, limpar antes pode cortar o acesso às fotos.
        void upload(input.files).finally(() => {
          input.value = "";
        });
      }}
    />
  );

  const progressBar = progress && (
    <div className={compact ? "w-full" : "mx-auto mt-6 max-w-md"} role="status" aria-live="polite">
      <div
        className="h-2.5 overflow-hidden rounded-[2px] bg-rule"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress.ratio * 100)}
        aria-label="Progresso do envio"
      >
        <div
          className="h-full origin-left bg-action transition-transform duration-200"
          style={{ transform: `scaleX(${progress.ratio})` }}
        />
      </div>
      <p className="mt-2 text-sm font-semibold">
        Enviando {Math.min(progress.done + 1, progress.total)} de {progress.total}. Não feche esta página.
      </p>
    </div>
  );

  return (
    <div>
      {!storageReady && (
        <p className="alert alert-warning mb-6" role="status">
          Envio indisponível no momento. Tente mais tarde.
        </p>
      )}

      {/* Com fotos, o resumo vai para uma coluna fixa à direita no desktop, como no carrinho e no pagamento */}
      <div className={compact ? "lg:grid lg:grid-cols-[1fr_20rem] lg:items-start lg:gap-8" : undefined}>
        <div className="min-w-0">
          {/* Área de envio: clique, teclado ou arrastar e soltar */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              upload(e.dataTransfer.files);
            }}
            className={`rounded-panel border-2 border-dashed transition-colors duration-200 ${
              dragging ? "border-action bg-action-soft" : "border-action/40 bg-surface"
            } ${
              // Com fotos na lista, a área encolhe numa faixa: o que importa agora são as fotos
              compact ? "flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4" : "px-6 py-10 text-center"
            }`}
          >
            {fileInput}
            {compact ? (
              <>
                <ImagesIcon size={26} className="shrink-0 text-action" aria-hidden />
                <p className="min-w-0 flex-1 text-sm text-ink-2">
                  JPG, PNG, WebP ou HEIC, até 50 MB.<span className="hidden sm:inline"> Ou arraste para cá.</span>
                </p>
                <button
                  type="button"
                  className="btn btn-outline w-full sm:w-auto"
                  disabled={!storageReady || Boolean(progress)}
                  onClick={pickFiles}
                >
                  Adicionar fotos
                </button>
                {progressBar}
              </>
            ) : (
              <>
                {/* O papel escolhido, na proporção dele: o cliente vê onde a foto vai entrar */}
                <div className="flex justify-center" aria-hidden>
                  <PrintShape
                    product={product}
                    scale={72 / Math.max(product.width_cm, product.height_cm)}
                    color="var(--color-action-soft)"
                  />
                </div>


                <button
                  type="button"
                  className="btn btn-accent btn-lg mt-6"
                  disabled={!storageReady || Boolean(progress)}
                  onClick={pickFiles}
                >
                  Selecionar fotos
                </button>
                <p className="mt-3 text-sm text-ink-2">
                  JPG, PNG, WebP ou HEIC, até 50 MB.<span className="hidden sm:inline"> Ou arraste para cá.</span>
                </p>
                {minimum > 1 && <p className="mt-1 text-sm font-semibold">Mínimo de {minimum} fotos.</p>}
                {progressBar}
              </>
            )}
          </div>

          <p className="sr-only" role="status" aria-live="polite">
            {notice}
          </p>

          {sessionLost && (
            <div className="alert alert-danger mt-4" role="alert">
              <WarningIcon size={20} aria-hidden className="mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-bold">Sua sessão expirou</p>
                <p className="mt-1">Entre de novo e selecione as fotos que faltaram.</p>
                <Link
                  href={`/entrar?proximo=${encodeURIComponent(`/enviar/${product.id}`)}`}
                  className="btn btn-primary btn-sm mt-2"
                >
                  Entrar
                </Link>
              </div>
            </div>
          )}

          {failures.length > 0 && (
            <div className="alert alert-danger mt-4" role="alert">
              <WarningIcon size={20} aria-hidden className="mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-bold">{plural(failures.length, "foto não foi enviada", "fotos não foram enviadas")}</p>
                <ul className="mt-1 space-y-0.5">
                  {failures.map((f, i) => (
                    <li key={`${f.name}-${i}`}>
                      <span className="font-semibold break-all">{f.name}</span>: {f.message}
                    </li>
                  ))}
                </ul>
                {failures.some((f) => f.file) && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm mt-2"
                    disabled={Boolean(progress)}
                    onClick={() => {
                      const files = failures.flatMap((f) => (f.file ? [f.file] : []));
                      setFailures((list) => list.filter((f) => !f.file));
                      void send(files, product.finishes[0]);
                    }}
                  >
                    Tentar de novo
                  </button>
                )}
              </div>
            </div>
          )}

          {skipped.length > 0 && (
            <div className="alert alert-info mt-4" role="status">
              <CopyIcon size={20} aria-hidden className="mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-bold">
                  {skipped.length === 1 ? "1 foto já está na lista" : `${skipped.length} fotos já estão na lista`}
                </p>
                <p className="mt-1 break-words">
                  {skipped.map((f) => f.name).join(", ")}. Para imprimir mais vezes, aumente as cópias.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={Boolean(progress)}
                    onClick={() => {
                      const files = skipped;
                      setSkipped([]);
                      void send(files, product.finishes[0]);
                    }}
                  >
                    Enviar mesmo assim
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSkipped([])}>
                    Fechar
                  </button>
                </div>
              </div>
            </div>
          )}

          {photos.length > 0 && (
            <>
              <div className="mt-10 flex flex-wrap items-end justify-between gap-4">
                <h2 className="text-2xl font-bold">
                  Suas fotos <span className="text-ink-2">({photos.length})</span>
                </h2>
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label htmlFor="todas-copias" className="field-label">
                      Cópias de cada
                    </label>
                    <div className="flex gap-2">
                      <div className="flex min-h-11 w-20 items-center rounded-control border border-field bg-surface">
                        <CopiesInput
                          id="todas-copias"
                          key={bulkCopies}
                          value={bulkCopies}
                          label="Cópias de cada foto"
                          onCommit={setBulkCopies}
                          className="h-11 w-full rounded-control"
                        />
                      </div>
                      <button type="button" className="btn btn-outline" onClick={() => applyToAll({ quantity: bulkCopies })}>
                        Aplicar
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-pressed={framing}
                    className={`btn ${framing ? "btn-primary" : "btn-outline"}`}
                    onClick={() => setFraming((v) => !v)}
                  >
                    <ArrowsOutCardinalIcon size={18} aria-hidden />
                    {framing ? "Concluir" : "Enquadrar"}
                  </button>
                  <button
                    type="button"
                    aria-pressed={allAuto}
                    className={`btn ${allAuto ? "btn-primary" : "btn-outline"}`}
                    disabled={autoBusy}
                    onClick={autoAll}
                  >
                    {autoBusy ? (
                      <CircleNotchIcon size={18} className="spinner" aria-hidden />
                    ) : (
                      <MagicWandIcon size={18} aria-hidden />
                    )}
                    Ajuste automático
                  </button>
                  {product.kind !== "polaroid" && (
                    <button
                      type="button"
                      aria-pressed={borderOpen}
                      aria-expanded={borderOpen}
                      aria-controls="borda-todas"
                      className={`btn ${borderOpen || commonBorder ? "btn-primary" : "btn-outline"}`}
                      onClick={() => setBorderOpen((v) => !v)}
                    >
                      <FrameCornersIcon size={18} aria-hidden />
                      Borda
                    </button>
                  )}
                  {confirmClear ? (
                    <span className="flex flex-wrap items-center gap-2" role="group" aria-label="Confirmar remoção de todas as fotos">
                      <button type="button" className="btn bg-danger text-white hover:bg-danger/90" onClick={clearAll} disabled={clearing}>
                        {clearing && <CircleNotchIcon size={18} className="spinner" aria-hidden />}
                        Remover {plural(photos.length, "foto", "fotos")}
                      </button>
                      <button type="button" className="btn btn-ghost" onClick={() => setConfirmClear(false)} disabled={clearing}>
                        Cancelar
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="btn btn-danger-ghost" onClick={() => setConfirmClear(true)}>
                      <TrashIcon size={18} aria-hidden />
                      Remover todas
                    </button>
                  )}
                </div>
              </div>

              {borderOpen && product.kind !== "polaroid" && (
                <BorderAll current={commonBorder} busy={borderBusy} onApply={borderAll} onClose={() => setBorderOpen(false)} />
              )}
              {framing && (
                <p className="mt-4 text-sm font-semibold text-action" role="status">
                  Arraste cada foto para enquadrar.
                </p>
              )}
              {/* Largura mínima em rem: com a fonte do sistema aumentada, a grade passa sozinha para uma coluna */}
              <ul className="mt-5 grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
                {photos.map((photo, index) => {
                  const lowRes = printDpi(photo, product) < LOW_DPI;
                  return (
                    <li key={photo.id} className="card flex flex-col p-3">
                      {/* Arrastar a prévia enquadra na hora; clicar abre o ajuste completo */}
                      <div className="relative">
                        <QuickFrame
                          src={thumbOf(photo)}
                          label={`Foto ${index + 1}: ajustar ${photo.file_name}. Arraste para enquadrar.`}
                          photo={photo}
                          product={product}
                          framing={framing}
                          onCommit={(crop) => patch(photo.id, { crop }).catch(() => setNotice("Não foi possível salvar o enquadramento."))}
                          onOpen={() => setEditing(photo)}
                        />
                        {/* Número da foto, a 6px do topo e da esquerda do cartão: círculo com 1-2 algarismos, cápsula com 3-4 */}
                        <span className="pointer-events-none absolute -top-1.5 -left-1.5 inline-flex h-7 min-w-7 items-center justify-center rounded-full bg-counter px-2 font-display text-xs font-semibold text-white tabular-nums shadow-print ring-2 ring-surface">
                          {index + 1}
                        </span>
                        {/* Imprimir a foto inteira (sem cortar), sem abrir o editor */}
                        <button
                          type="button"
                          aria-pressed={photo.fit}
                          aria-label={`Imprimir ${photo.file_name} inteira, sem cortar`}
                          title="Imprimir a foto inteira"
                          className="absolute right-0 bottom-0 inline-flex size-11 items-center justify-center rounded-full"
                          onClick={() => toggleFit(photo)}
                        >
                          <span
                            className={`inline-flex size-9 items-center justify-center rounded-full shadow-lift transition-colors ${
                              photo.fit ? "bg-action text-white" : "bg-surface/95 text-ink hover:bg-action-soft hover:text-action-strong"
                            }`}
                          >
                            <CornersOutIcon size={18} weight={photo.fit ? "bold" : "regular"} aria-hidden />
                          </span>
                        </button>
                      </div>
                      <p className="mt-2 truncate text-xs text-ink-2" title={photo.file_name}>
                        {photo.file_name}
                      </p>
                      {lowRes && (
                        <p className="badge mt-1 self-start bg-warning-soft text-warning">
                          <WarningIcon size={12} aria-hidden /> Resolução baixa
                        </p>
                      )}

                      {/* Contador numa linha só; Ajustar e remover na linha de baixo: cabe em cartões de 150px */}
                      <div className="mt-3">
                        <div
                          className="flex w-full items-center justify-between rounded-control border border-field"
                          role="group"
                          aria-label="Cópias"
                        >
                          <button
                            type="button"
                            className="inline-flex size-11 items-center justify-center rounded-control hover:bg-action-soft disabled:opacity-40"
                            aria-label={`Diminuir cópias de ${photo.file_name}`}
                            disabled={photo.quantity <= 1}
                            onClick={() => setQuantity(photo, photo.quantity - 1)}
                          >
                            <MinusIcon size={18} aria-hidden />
                          </button>
                          <CopiesInput
                            key={photo.quantity}
                            value={photo.quantity}
                            label={`Cópias de ${photo.file_name}`}
                            onCommit={(n) => setQuantity(photo, n)}
                            className="h-11 flex-1"
                          />
                          <button
                            type="button"
                            className="inline-flex size-11 items-center justify-center rounded-control hover:bg-action-soft disabled:opacity-40"
                            aria-label={`Aumentar cópias de ${photo.file_name}`}
                            disabled={photo.quantity >= MAX_COPIES}
                            onClick={() => setQuantity(photo, photo.quantity + 1)}
                          >
                            <PlusIcon size={18} aria-hidden />
                          </button>
                        </div>
                      </div>

                      <div className="mt-2 flex gap-2">
                        <button type="button" className="btn btn-outline min-w-0 flex-1 px-3" onClick={() => setEditing(photo)}>
                          <SlidersHorizontalIcon size={16} aria-hidden className="shrink-0" />
                          Ajustar
                        </button>
                        <button
                          type="button"
                          className="inline-flex size-11 shrink-0 items-center justify-center rounded-control text-danger hover:bg-danger-soft"
                          aria-label={`Remover ${photo.file_name}`}
                          onClick={() => remove(photo)}
                        >
                          <TrashIcon size={18} aria-hidden />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>

        {/* Resumo no desktop: coluna fixa à direita */}
        {compact && (
          <aside
            className="card mt-10 hidden p-5 lg:sticky lg:top-24 lg:mt-0 lg:block print:hidden"
            aria-labelledby="resumo-envio"
          >
            <h2 id="resumo-envio" className="text-xl font-bold">
              Resumo
            </h2>
            <p className="mt-3 text-ink-2">
              {plural(copies, "foto", "fotos")} {product.name}
              {unit < regular && (
                <>
                  ,{" "}
                  <s className="text-ink-3">
                    <span className="sr-only">de </span>
                    {formatBRL(regular)}
                  </s>{" "}
                  {formatBRL(unit)} cada
                </>
              )}
            </p>
            <p className="mt-1 font-display text-2xl font-bold tabular-nums">{formatBRL(subtotal)}</p>
            {missing > 0 ? (
              <p className="alert alert-warning mt-3" role="status">
                Mínimo de {minimum} fotos neste tamanho. Adicione mais {missing}.
              </p>
            ) : (
              next && (
                <p className="mt-2 text-sm font-semibold text-success">
                  Com mais {next.min - copies} fotos, {formatBRL(next.price_cents)} cada.
                </p>
              )
            )}
            <Link
              href="/carrinho"
              aria-disabled={Boolean(progress)}
              className="btn btn-accent btn-lg mt-5 w-full"
              onClick={goToCart}
            >
              Ir para o carrinho
            </Link>
            <Link href="/enviar" className="btn btn-ghost mt-2 w-full">
              Outro tamanho
            </Link>
            <p className="mt-4 border-t border-rule pt-3 text-center text-sm">
              Dúvidas?{" "}
              <a href={whatsappLink()} target="_blank" rel="noopener noreferrer" className="link">
                Falar no WhatsApp
              </a>
            </p>
          </aside>
        )}
      </div>

      {/* Resumo no celular: barra fixa embaixo, opaca, com a próxima ação */}
      {compact && (
        <>
          <div className="h-24 lg:hidden" aria-hidden />
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden">
            <div className="container-page flex items-center justify-between gap-3 py-3">
              <p className="min-w-0 leading-tight">
                <span className="block font-display text-lg font-bold tabular-nums">{formatBRL(subtotal)}</span>
                <span className="block truncate text-sm text-ink-2">
                  {plural(copies, "foto", "fotos")} {product.name}
                </span>
                {missing > 0 ? (
                  <span className="block text-sm font-semibold text-warning">
                    Mínimo {minimum}: adicione mais {missing}
                  </span>
                ) : (
                  next && (
                    <span className="block text-sm font-semibold text-success">
                      Com mais {next.min - copies} fotos, {formatBRL(next.price_cents)} cada
                    </span>
                  )
                )}
              </p>
              <Link href="/carrinho" aria-disabled={Boolean(progress)} className="btn btn-accent shrink-0" onClick={goToCart}>
                Ir para o carrinho
              </Link>
            </div>
          </div>
        </>
      )}

      {(undoable || toast) && (
        <div
          role="status"
          className="fixed bottom-28 left-1/2 z-40 flex w-[min(100vw-2rem,28rem)] -translate-x-1/2 items-center justify-between gap-4 rounded-control bg-ink py-2 pr-2 pl-4 text-surface shadow-lift lg:bottom-8"
        >
          {undoable ? (
            <>
              <p className="min-w-0 truncate text-sm">
                <span className="font-semibold">{undoable.file_name}</span> removida
              </p>
              <button type="button" onClick={undoRemoval} className="btn btn-sm shrink-0 text-surface underline hover:bg-surface/10">
                Desfazer
              </button>
            </>
          ) : (
            <p className="py-2 text-sm font-semibold">{toast}</p>
          )}
        </div>
      )}

      {editing && (
        <PhotoEditor
          key={editing.id}
          photo={editing}
          product={product}
          localUrl={localUrls[editing.id]?.original}
          place={editingIndex >= 0 ? { index: editingIndex, total: photos.length } : undefined}
          onClose={() => setEditing(null)}
          onSave={async (changes: { crop: Crop; fit: boolean; adjust: Adjust | null }) => {
            await patch(editing.id, changes);
            setEditing(null);
          }}
          onSaveNext={
            nextToEdit
              ? async (changes: { crop: Crop; fit: boolean; adjust: Adjust | null }) => {
                  await patch(editing.id, changes);
                  setEditing(nextToEdit);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
