import { EmbeddableBook } from "@/infra/llm/bookEmbeddingText";

export interface BookEmbeddingSource extends EmbeddableBook {
  isbn: string;
  storedHash: string | null;
  storedModel: string | null;
}

export interface ListEmbeddingSourcesOptions {
  afterIsbn: string;
  limit: number;
  isbn?: string;
  withDescriptionOnly?: boolean;
}

export interface BookEmbedding {
  isbn: string;
  embedding: number[];
  contentHash: string;
  model: string;
}

export interface VectorQuery {
  vector: number[];
  model: string;
}

export interface BookEmbeddingRepository {
  /** Livros em ordem de ISBN, com o hash e o modelo do embedding já gravado (se houver). */
  listSources(options: ListEmbeddingSourcesOptions): Promise<BookEmbeddingSource[]>;
  upsert(embeddings: BookEmbedding[]): Promise<void>;
  analyze(): Promise<void>;
  /** As buscas devolvem ISBNs do mais para o menos relevante. */
  searchHybrid(query: string, vectorQuery: VectorQuery, limit: number): Promise<string[]>;
  searchLexical(query: string, limit: number): Promise<string[]>;
  searchVector(vectorQuery: VectorQuery, limit: number): Promise<string[]>;
}
