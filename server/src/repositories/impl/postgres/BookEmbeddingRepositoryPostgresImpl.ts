import { Client } from "pg";
import {
  BookEmbedding,
  BookEmbeddingRepository,
  BookEmbeddingSource,
  ListEmbeddingSourcesOptions,
  VectorQuery,
} from "@/repositories/BookEmbeddingRepository";

/** Quantos livros cada busca (textual e vetorial) leva para a fusão. */
const CANDIDATES = 100;
/** Constante usual do Reciprocal Rank Fusion. */
const RRF_K = 60;
/** Palavras comuns em pedidos que não são stopwords dos dicionários do PostgreSQL. */
const EXTRA_STOPWORDS = ["livro", "livros", "quero", "sobre", "parecido", "book", "books"];

// Busca textual: $1 consulta, $2 stopwords extras, $3 candidatos.
// Os termos são unidos por OR, para uma frase em linguagem natural encontrar algo;
// quem contém todos os termos vem primeiro. As stopwords são removidas antes do unaccent.
const LEXICAL_CTES = `
  terms AS (
    SELECT string_agg(plainto_tsquery('simple', unaccent(t.lex))::text, ' | ')::tsquery AS loose
    FROM unnest(tsvector_to_array(to_tsvector('simple', $1::text))) AS t(lex)
    WHERE length(t.lex) > 1
      AND length(to_tsvector('portuguese', t.lex)) > 0
      AND length(to_tsvector('english', t.lex)) > 0
      AND t.lex <> ALL($2::text[])
      AND numnode(plainto_tsquery('simple', unaccent(t.lex))) > 0
  ),
  q AS (
    SELECT
      plainto_tsquery('simple', unaccent($1::text)) AS strict,
      COALESCE(loose, plainto_tsquery('simple', unaccent($1::text))) AS any_term
    FROM terms
  ),
  lex AS (
    SELECT isbn, row_number() OVER (ORDER BY is_strict DESC, score DESC, isbn) AS position
    FROM (
      SELECT b.isbn, b.search_vector @@ q.strict AS is_strict, ts_rank(b.search_vector, q.any_term) AS score
      FROM book b CROSS JOIN q
      WHERE b.search_vector @@ q.any_term
      ORDER BY is_strict DESC, score DESC, b.isbn
      LIMIT $3::int
    ) matches
  )`;

export class BookEmbeddingRepositoryPostgresImpl implements BookEmbeddingRepository {
  private sessionSetup: Promise<unknown> | null = null;

  constructor(private client: Client) {}

  public async listSources(options: ListEmbeddingSourcesOptions): Promise<BookEmbeddingSource[]> {
    const params: unknown[] = [options.afterIsbn, options.limit];
    const filters = ["b.isbn > $1"];

    if (options.isbn) {
      params.push(options.isbn);
      filters.push(`b.isbn = $${params.length}`);
    }
    if (options.withDescriptionOnly) filters.push("coalesce(trim(b.description), '') <> ''");

    const result = await this.client.query(
      `SELECT
         b.isbn,
         b.title,
         b.subtitle,
         b.description,
         c.name AS category,
         e.content_hash,
         e.model,
         ARRAY(
           SELECT a.name FROM book_author ba JOIN author a ON a.id = ba.author_id
           WHERE ba.book_isbn = b.isbn
         )::text[] AS authors,
         ARRAY(
           SELECT g.display_name FROM book_genre bg JOIN genre g ON g.name = bg.genre
           WHERE bg.book_isbn = b.isbn
         )::text[] AS genres
       FROM book b
       LEFT JOIN dewey_category c ON c.id = b.category_id
       LEFT JOIN book_embedding e ON e.book_isbn = b.isbn
       WHERE ${filters.join(" AND ")}
       ORDER BY b.isbn
       LIMIT $2;`,
      params
    );

    return result.rows.map(row => ({
      isbn: row.isbn,
      title: row.title,
      subtitle: row.subtitle,
      description: row.description,
      category: row.category,
      authors: row.authors,
      genres: row.genres,
      storedHash: row.content_hash,
      storedModel: row.model,
    }));
  }

  public async upsert(embeddings: BookEmbedding[]): Promise<void> {
    if (embeddings.length === 0) return;

    await this.client.query(
      `INSERT INTO book_embedding (book_isbn, embedding, content_hash, model, embedded_at)
       SELECT isbn, embedding::vector, content_hash, model, $5::bigint
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS t(isbn, embedding, content_hash, model)
       ON CONFLICT (book_isbn) DO UPDATE
         SET embedding = EXCLUDED.embedding, content_hash = EXCLUDED.content_hash,
             model = EXCLUDED.model, embedded_at = EXCLUDED.embedded_at;`,
      [
        embeddings.map(e => e.isbn),
        embeddings.map(e => JSON.stringify(e.embedding)),
        embeddings.map(e => e.contentHash),
        embeddings.map(e => e.model),
        Date.now(),
      ]
    );
  }

  public async analyze(): Promise<void> {
    await this.client.query("ANALYZE book_embedding;");
  }

  public async searchHybrid(query: string, { vector, model }: VectorQuery, limit: number): Promise<string[]> {
    await this.setUpSession();

    // A subconsulta de "vec" precisa de ORDER BY <=> com LIMIT para usar o índice HNSW
    const result = await this.client.query(
      `WITH ${LEXICAL_CTES},
       vec AS (
         SELECT isbn, row_number() OVER (ORDER BY distance, isbn) AS position
         FROM (
           SELECT e.book_isbn AS isbn, e.embedding <=> $4::vector AS distance
           FROM book_embedding e
           WHERE e.model = $5
           ORDER BY e.embedding <=> $4::vector
           LIMIT $3::int
         ) neighbours
       )
       SELECT isbn
       FROM lex FULL OUTER JOIN vec USING (isbn)
       ORDER BY
         COALESCE(1.0 / ($6::int + lex.position), 0) + COALESCE(1.0 / ($6::int + vec.position), 0) DESC,
         isbn
       LIMIT $7::int;`,
      [query, EXTRA_STOPWORDS, CANDIDATES, JSON.stringify(vector), model, RRF_K, limit]
    );

    return result.rows.map(row => row.isbn);
  }

  public async searchLexical(query: string, limit: number): Promise<string[]> {
    const result = await this.client.query(
      `WITH ${LEXICAL_CTES}
       SELECT isbn FROM lex ORDER BY position LIMIT $4::int;`,
      [query, EXTRA_STOPWORDS, CANDIDATES, limit]
    );

    return result.rows.map(row => row.isbn);
  }

  public async searchVector({ vector, model }: VectorQuery, limit: number): Promise<string[]> {
    await this.setUpSession();

    const result = await this.client.query(
      `SELECT book_isbn AS isbn
       FROM book_embedding
       WHERE model = $2
       ORDER BY embedding <=> $1::vector
       LIMIT $3;`,
      [JSON.stringify(vector), model, limit]
    );

    return result.rows.map(row => row.isbn);
  }

  /**
   * O padrão do HNSW (40) limitaria os candidatos. É um SET de sessão, uma única vez:
   * o pg.Client é compartilhado, então não dá para usar BEGIN + SET LOCAL por requisição.
   */
  private async setUpSession(): Promise<void> {
    this.sessionSetup ??= this.client.query(`SET hnsw.ef_search = ${CANDIDATES};`).catch(error => {
      this.sessionSetup = null;
      throw error;
    });

    await this.sessionSetup;
  }
}
