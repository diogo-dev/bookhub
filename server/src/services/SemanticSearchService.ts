import { Embeddings } from "@langchain/core/embeddings";
import { Book } from "@/domain/Book";
import { assertValidVector } from "@/infra/llm/embeddings";
import { queryEmbeddingDuration } from "@/infra/metrics/embeddings";
import { searchFallbacks } from "@/infra/metrics/hiddenFailures";
import { BookEmbeddingRepository } from "@/repositories/BookEmbeddingRepository";
import { BookRepository } from "@/repositories/BookRepository";

/** Após uma falha do Ollama, tempo sem tentar de novo (evita cada busca esperar o timeout). */
const RETRY_AFTER_MS = 30_000;

export type SearchMode = "hybrid" | "lexical";

export interface SemanticSearchResult {
  books: Book[];
  mode: SearchMode;
}

export class SemanticSearchService {
  private unavailableUntil = 0;

  constructor(
    private bookRepository: BookRepository,
    private bookEmbeddingRepository: BookEmbeddingRepository,
    private queryEmbeddings: Embeddings,
    private warmUpEmbeddings: Embeddings,
    private model: string,
  ) {}

  async search(query: string, limit: number): Promise<SemanticSearchResult> {
    const vector = await this.embedQuery(query);

    const isbns = vector
      ? await this.bookEmbeddingRepository.searchHybrid(query, { vector, model: this.model }, limit)
      : await this.bookEmbeddingRepository.searchLexical(query, limit);

    return { books: await this.bookRepository.findByIsbns(isbns), mode: vector ? "hybrid" : "lexical" };
  }

  /** Carrega o modelo na memória para a primeira busca não estourar o timeout. */
  async warmUp(): Promise<void> {
    try {
      await this.warmUpEmbeddings.embedQuery("warmup");
      this.unavailableUntil = 0;
      console.log(`Modelo de embedding ${this.model} carregado.`);
    } catch (error) {
      console.warn(`Ollama indisponível, a busca semântica usará só texto: ${errorMessage(error)}`);
    }
  }

  /** Devolve null quando não é possível gerar o embedding. */
  private async embedQuery(query: string): Promise<number[] | null> {
    if (Date.now() < this.unavailableUntil) {
      searchFallbacks.inc({ reason: "cooldown" });
      return null;
    }

    const stopTimer = queryEmbeddingDuration.startTimer();

    try {
      const vector = await this.queryEmbeddings.embedQuery(query);
      assertValidVector(vector);
      stopTimer({ outcome: "success" });
      return vector;
    } catch (error) {
      this.unavailableUntil = Date.now() + RETRY_AFTER_MS;
      stopTimer({ outcome: "error" });
      searchFallbacks.inc({ reason: "error" });
      console.warn(`Falha ao gerar embedding, usando busca textual: ${errorMessage(error)}`);
      return null;
    }
  }
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
