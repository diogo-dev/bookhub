/**
 * Gera os embeddings dos livros para a busca semântica (ideia 2 do LANGCHAIN.md).
 *
 * Só processa livros sem embedding ou cujo texto (ou modelo) mudou, então pode ser
 * interrompido e executado de novo. Rode após o populate e o enrich-books.
 *
 * Uso:
 *   npm run embed-books -- [--limit N] [--batch-size N] [--isbn ISBN] [--with-description] [--force] [--dry-run]
 *
 * Requer o Ollama no ar com o modelo baixado e a migration de `book_embedding` aplicada.
 */
import "dotenv/config";
import { env } from "@/config/env";
import { client } from "@/infra/pg/connection";
import { buildBookEmbeddingText, hashEmbeddingText } from "@/infra/llm/bookEmbeddingText";
import { assertValidVector, createBatchEmbeddings } from "@/infra/llm/embeddings";
import { BookEmbeddingRepositoryPostgresImpl } from "@/repositories/impl/postgres/BookEmbeddingRepositoryPostgresImpl";

const PAGE_SIZE = 500;
const MAX_CONSECUTIVE_FAILURES = 5;

interface Options {
  limit: number | null;
  batchSize: number;
  isbn: string | undefined;
  withDescription: boolean;
  force: boolean;
  dryRun: boolean;
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    limit: null, batchSize: 16, isbn: undefined, withDescription: false, force: false, dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`Valor ausente para ${arg}`);
      return value;
    };

    switch (arg) {
      case "--limit": options.limit = positiveInt(next(), arg); break;
      case "--batch-size": options.batchSize = positiveInt(next(), arg); break;
      case "--isbn": options.isbn = next(); break;
      case "--with-description": options.withDescription = true; break;
      case "--force": options.force = true; break;
      case "--dry-run": options.dryRun = true; break;
      default: throw new Error(`Argumento desconhecido: ${arg}`);
    }
  }

  return options;
}

function positiveInt(value: string, flag: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${flag} precisa ser um inteiro positivo`);
  return n;
}

interface PendingBook {
  isbn: string;
  text: string;
  contentHash: string;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const repository = new BookEmbeddingRepositoryPostgresImpl(client);
  const embeddings = createBatchEmbeddings();
  const model = env.EMBEDDING_MODEL;

  console.log("🧠 Geração de embeddings");
  console.log(`   modelo: ${model} | lote: ${options.batchSize}${options.dryRun ? " | DRY RUN (nada será gravado)" : ""}\n`);

  const stats = { embedded: 0, unchanged: 0, failed: 0 };
  const startedAt = Date.now();
  let selected = 0;
  let consecutiveFailures = 0;

  async function embed(books: PendingBook[]) {
    const vectors = await embeddings.embedDocuments(books.map(book => book.text));

    await repository.upsert(books.map((book, i) => {
      const embedding = vectors[i];
      assertValidVector(embedding);
      return { isbn: book.isbn, embedding, contentHash: book.contentHash, model };
    }));

    stats.embedded += books.length;
    consecutiveFailures = 0;
  }

  async function processBatch(batch: PendingBook[]) {
    try {
      await embed(batch);
    } catch (error) {
      console.warn(`  ⚠️  lote falhou, tentando um a um: ${error instanceof Error ? error.message : error}`);

      for (const book of batch) {
        try {
          await embed([book]);
        } catch (itemError) {
          stats.failed++;
          console.error(`  ✗ ${book.isbn}: ${itemError instanceof Error ? itemError.message : itemError}`);

          if (++consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            throw new Error(`${MAX_CONSECUTIVE_FAILURES} falhas seguidas: verifique o Ollama e o banco`);
          }
        }
      }
    }

    const seconds = (Date.now() - startedAt) / 1000;
    console.log(`  … ${stats.embedded} gerados (${(stats.embedded / seconds).toFixed(1)} livros/s)`);
  }

  let afterIsbn = "";
  let pending: PendingBook[] = [];

  while (options.limit === null || selected < options.limit) {
    const page = await repository.listSources({
      afterIsbn,
      limit: PAGE_SIZE,
      isbn: options.isbn,
      withDescriptionOnly: options.withDescription,
    });
    if (page.length === 0) break;
    afterIsbn = page[page.length - 1].isbn;

    for (const source of page) {
      if (options.limit !== null && selected >= options.limit) break;

      const text = buildBookEmbeddingText(source);
      const contentHash = hashEmbeddingText(text);

      if (!options.force && source.storedHash === contentHash && source.storedModel === model) {
        stats.unchanged++;
        continue;
      }

      selected++;
      if (options.dryRun) continue;

      pending.push({ isbn: source.isbn, text, contentHash });
      if (pending.length >= options.batchSize) {
        await processBatch(pending);
        pending = [];
      }
    }
  }

  if (pending.length > 0) await processBatch(pending);
  if (stats.embedded > 0) await repository.analyze();

  console.log("\n✅ Processo concluído!");
  if (options.dryRun) console.log(`  • ${selected} livros seriam processados`);
  else console.log(`  ✓ ${stats.embedded} embeddings gravados`);
  console.log(`  - ${stats.unchanged} livros sem mudanças`);

  if (stats.failed > 0) {
    console.log(`  ✗ ${stats.failed} falhas (rode novamente para tentar de novo)`);
    process.exitCode = 1;
  }
}

main()
  .catch(error => {
    console.error("\n❌ Erro ao gerar embeddings:", error);
    process.exitCode = 1;
  })
  .finally(() => client.end());
