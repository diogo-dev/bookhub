import { transaction } from "../infra/umzug/transaction";
import { Client } from "pg";

// Embeddings dos livros para a busca semântica (src/scripts/embed_books.ts).
// A dimensão 1024 é a do bge-m3: um modelo com outra dimensão exige uma nova migration.
export const up = transaction(async (client: Client) => {
  await client.query("CREATE EXTENSION IF NOT EXISTS vector;");

  await client.query(`
    CREATE TABLE book_embedding (
      book_isbn VARCHAR(13) PRIMARY KEY,
      embedding vector(1024) NOT NULL,
      content_hash CHAR(64) NOT NULL,
      model VARCHAR(100) NOT NULL,
      embedded_at BIGINT NOT NULL DEFAULT (EXTRACT (EPOCH FROM NOW()) * 1000),
      FOREIGN KEY (book_isbn) REFERENCES book(isbn) ON DELETE CASCADE
    );
  `);

  await client.query(
    "CREATE INDEX idx_book_embedding_hnsw ON book_embedding USING hnsw (embedding vector_cosine_ops);"
  );
});

export const down = transaction(async (client: Client) => {
  await client.query("DROP TABLE book_embedding;");
  await client.query("DROP EXTENSION vector;");
});
