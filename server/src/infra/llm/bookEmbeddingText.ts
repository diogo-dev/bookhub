import { createHash } from "node:crypto";
import striptags from "striptags";

const MAX_DESCRIPTION_LENGTH = 2000;

export interface EmbeddableBook {
  title: string;
  subtitle: string | null;
  description: string | null;
  category: string | null;
  authors: string[];
  genres: string[];
}

const clean = (text: string | null) => striptags(text ?? "", [], " ").replace(/\s+/g, " ").trim();

/** Texto que representa o livro no espaço vetorial. Campos vazios são omitidos. */
export function buildBookEmbeddingText(book: EmbeddableBook): string {
  const subtitle = clean(book.subtitle);
  // Ordenados para o hash não mudar com a ordem vinda do banco
  const authors = [...book.authors].sort().join(", ");
  const genres = [...book.genres].sort().join(", ");

  return [
    subtitle ? `${clean(book.title)}: ${subtitle}` : clean(book.title),
    authors && `Authors: ${authors}`,
    genres && `Genres: ${genres}`,
    book.category && `Category: ${book.category}`,
    clean(book.description).slice(0, MAX_DESCRIPTION_LENGTH),
  ].filter(Boolean).join("\n");
}

export function hashEmbeddingText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
