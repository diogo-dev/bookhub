/**
 * Compara a busca atual com a textual, a vetorial e a híbrida em consultas fixas.
 * Mede hit@10, MRR e latência. Rode depois do embed-books:
 *
 *   npm run eval-search
 */
import "dotenv/config";
import { env } from "@/config/env";
import { client } from "@/infra/pg/connection";
import { assertValidVector, createBatchEmbeddings } from "@/infra/llm/embeddings";
import { BookEmbeddingRepositoryPostgresImpl } from "@/repositories/impl/postgres/BookEmbeddingRepositoryPostgresImpl";
import { BookRepositoryPostgresImpl } from "@/repositories/impl/postgres/BookRepositoryPostgresImpl";

const TOP = 10;

// "expected" é um trecho do título (ILIKE) de um livro que deveria aparecer
const CASES = [
  { query: "um suspense psicológico parecido com Garota Exemplar", expected: "gone girl" },
  { query: "romance sobre ciúme e suspeita de traição no Rio de Janeiro", expected: "dom casmurro" },
  { query: "um hobbit que sai em uma aventura para recuperar o tesouro de um dragão", expected: "hobbit" },
  { query: "distopia com governo totalitário que vigia todo mundo", expected: "nineteen eighty-four" },
  { query: "cientista que cria um monstro e se arrepende", expected: "frankenstein" },
  { query: "história de vampiro na Transilvânia", expected: "dracula" },
  { query: "menino que descobre que é bruxo e vai para uma escola de magia", expected: "harry potter" },
  { query: "diário de uma menina escondida durante a guerra", expected: "diary of a young girl" },
  { query: "assassinato em um trem preso na neve", expected: "orient express" },
  { query: "origem do universo explicada para leigos", expected: "brief history of time" },
  { query: "hotel isolado no inverno onde o pai enlouquece", expected: "the shining" },
  { query: "pride and prejudice", expected: "pride and prejudice" },
];

async function main() {
  const books = new BookRepositoryPostgresImpl(client);
  const index = new BookEmbeddingRepositoryPostgresImpl(client);
  const embeddings = createBatchEmbeddings();
  const model = env.EMBEDDING_MODEL;

  await embeddings.embedQuery("warmup");

  const totals = new Map<string, { hits: number; reciprocal: number; ms: number }>();
  let evaluated = 0;

  for (const { query, expected } of CASES) {
    const targets = await client.query(
      `SELECT b.isbn,
              coalesce(trim(b.description), '') <> '' AS has_description,
              e.book_isbn IS NOT NULL AS has_embedding
       FROM book b LEFT JOIN book_embedding e ON e.book_isbn = b.isbn
       WHERE b.title ILIKE $1;`,
      [`%${expected}%`]
    );

    if (targets.rows.length === 0) {
      console.log(`- "${query}": "${expected}" não está no acervo, ignorada`);
      continue;
    }

    evaluated++;
    const relevant = new Set<string>(targets.rows.map(row => row.isbn));
    console.log(
      `• "${query}" (${relevant.size} edições; ${targets.rows.filter(r => r.has_description).length} com descrição; ` +
      `${targets.rows.filter(r => r.has_embedding).length} com embedding)`
    );

    let vector: number[] = [];
    const embed = async () => {
      vector = await embeddings.embedQuery(query);
      assertValidVector(vector);
    };

    // As latências de "vetorial" e "híbrida" incluem a geração do embedding da consulta
    const started = Date.now();
    await embed();
    const embedMs = Date.now() - started;

    const strategies: [string, number, () => Promise<string[]>][] = [
      ["atual", 0, async () => (await books.findByText(query, TOP)).map(book => book.ISBN)],
      ["textual", 0, () => index.searchLexical(query, TOP)],
      ["vetorial", embedMs, () => index.searchVector({ vector, model }, TOP)],
      ["híbrida", embedMs, () => index.searchHybrid(query, { vector, model }, TOP)],
    ];

    for (const [name, extraMs, run] of strategies) {
      const start = Date.now();
      const isbns = await run();
      const ms = Date.now() - start + extraMs;
      const rank = isbns.findIndex(isbn => relevant.has(isbn)) + 1;

      const total = totals.get(name) ?? { hits: 0, reciprocal: 0, ms: 0 };
      total.hits += rank > 0 ? 1 : 0;
      total.reciprocal += rank > 0 ? 1 / rank : 0;
      total.ms += ms;
      totals.set(name, total);

      console.log(`    ${name.padEnd(9)} ${rank > 0 ? `posição ${rank}` : "não achou"} (${ms} ms)`);
    }
  }

  if (evaluated === 0) return;

  console.log(`\nResumo de ${evaluated} consultas (modelo ${model}):`);
  for (const [name, total] of totals) {
    console.log(
      `  ${name.padEnd(9)} hit@${TOP} ${(total.hits / evaluated).toFixed(2)} | ` +
      `MRR ${(total.reciprocal / evaluated).toFixed(2)} | média ${Math.round(total.ms / evaluated)} ms`
    );
  }
}

main()
  .catch(error => {
    console.error("\n❌ Erro na avaliação:", error);
    process.exitCode = 1;
  })
  .finally(() => client.end());
