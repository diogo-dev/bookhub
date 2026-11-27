import { OllamaEmbeddings } from "@langchain/ollama";
import { env } from "@/config/env";

/** Dimensão dos vetores do bge-m3; precisa bater com a coluna book_embedding.embedding. */
export const EMBEDDING_DIMENSIONS = 1024;

interface EmbeddingsOptions {
  timeoutMs: number;
  maxRetries: number;
}

export function createEmbeddings({ timeoutMs, maxRetries }: EmbeddingsOptions) {
  return new OllamaEmbeddings({
    model: env.EMBEDDING_MODEL,
    baseUrl: env.OLLAMA_BASE_URL,
    keepAlive: env.OLLAMA_KEEP_ALIVE,
    truncate: true,
    maxRetries,
    // O wrapper não expõe timeout: ele é aplicado em cada requisição HTTP
    fetch: (input, init) => {
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;

      return fetch(input, { ...init, signal });
    },
  });
}

/** Para a busca: falha rápido, para o serviço cair na busca textual. */
export const createQueryEmbeddings = () =>
  createEmbeddings({ timeoutMs: env.EMBEDDING_QUERY_TIMEOUT_MS, maxRetries: 0 });

/** Para carga em lote e aquecimento: tolera a lentidão da CPU e o carregamento do modelo. */
export const createBatchEmbeddings = () =>
  createEmbeddings({ timeoutMs: 180_000, maxRetries: 2 });

export function assertValidVector(vector: number[] | undefined): asserts vector is number[] {
  if (vector?.length !== EMBEDDING_DIMENSIONS || !vector.every(Number.isFinite)) {
    throw new Error(`Embedding inválido: esperados ${EMBEDDING_DIMENSIONS} números, recebidos ${vector?.length ?? 0}`);
  }
}
