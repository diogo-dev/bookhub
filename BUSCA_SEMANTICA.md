# Busca semântica no BookHub: contexto e andamento

Situação em **27/11/2026**. Implementa a ideia 2 do [`LANGCHAIN.md`](LANGCHAIN.md). Código no commit `85e4407`.

**Estado:** código escrito, mas **ainda não executado** com o banco e o modelo reais.

## Contexto

A busca atual (`GET /books/search`) usa full-text, que exige todos os termos, além de trigram/LIKE no título. Ela não atende pedidos como *"um suspense psicológico parecido com Garota Exemplar"*, ainda mais em português sobre um acervo quase todo em inglês.

A solução é uma busca híbrida: full-text somado à similaridade entre vetores gerados por um modelo de embedding.

## Decisões

| Tema | Decisão | Motivo |
|---|---|---|
| Modelo | `bge-m3` no Ollama (Docker) | Multilíngue, contexto de 8K, sem prefixos, roda em CPU |
| Armazenamento | Tabela própria `book_embedding` + SQL, sem `PGVectorStore` | Facilita juntar com `book`, apagar em cascata e combinar com o full-text |
| LangChain | Só para gerar embeddings (`OllamaEmbeddings`) | O restante é SQL |
| Escopo | Só backend, em um endpoint novo | A busca atual e o frontend não mudam |
| Banco | `pgvector/pgvector:pg17`, com volume recriado | A imagem Alpine não traz o pgvector, e a nova é baseada em Debian (ordenação de texto pode diferir) |

O Ollama serve apenas para embeddings (na carga e em cada busca). O `enrich-books` continua usando a API do Claude.

## O que foi feito

Caminhos relativos a `server/`.

| Parte | Arquivos |
|---|---|
| Docker (serviços `ollama` e `ollama-pull`, imagem do banco) | `../docker-compose.yaml` (na raiz do repositório) |
| Variáveis de ambiente | `src/config/env.ts`, `.env.example` |
| Migration (tabela e índice HNSW) | `src/migrations/1795000000000_create-book-embedding.ts` |
| Cliente de embeddings e texto do livro | `src/infra/llm/` |
| Repositório com as buscas | `src/repositories/BookEmbeddingRepository.ts`, `src/repositories/impl/postgres/BookEmbeddingRepositoryPostgresImpl.ts` |
| Service, rota e controller | `src/services/SemanticSearchService.ts`, `src/routes/books.routes.ts`, `src/controllers/bookController.ts`, `src/container.ts` |
| Aquecimento do modelo | `src/index.ts` |
| Carga e avaliação | `src/scripts/embed_books.ts`, `src/scripts/eval_semantic_search.ts` |
| `findByIsbns` e correção de livros sem editora | repositórios de livros |

Também foram adicionados `@langchain/ollama` e `@langchain/core` (o `zod` instalado subiu para 4.6.7). Antes disso, os prompts do `enrich_books.ts` passaram para o inglês, inclusive a sinopse.

## Como funciona

- **Texto vetorizado:** título, subtítulo, autores, gêneros, categoria Dewey e descrição (até 2.000 caracteres).
- **Carga:** só processa livros novos ou cujo texto ou modelo mudou (hash SHA-256), então pode ser interrompida e retomada.
- **Busca:** `GET /books/search/semantic?q=...&limit=20` junta os 100 melhores da busca textual (termos unidos por OR) e da vetorial com Reciprocal Rank Fusion.
- **Fallback:** se o Ollama não responder, usa só a busca textual e espera 30 s para tentar de novo. O cabeçalho `X-Search-Mode` informa `hybrid` ou `lexical`.

Variáveis novas, todas com valor padrão: `OLLAMA_BASE_URL`, `EMBEDDING_MODEL`, `OLLAMA_KEEP_ALIVE`, `EMBEDDING_QUERY_TIMEOUT_MS`. O compose também aceita `OLLAMA_VERSION` para fixar a versão (padrão `latest`).

## O que foi testado

- Checagem de tipos (`tsc --noEmit`).
- Com um Ollama simulado: modo híbrido quando há resposta e fallback no timeout e sem conexão (repositórios também simulados).

**Não testado:** compose em execução, migration, SQL, modelo real, velocidade da carga e qualidade em português.

## Como retomar

```bash
cd server

# opcional: backup, com o banco atual no ar
docker compose exec db pg_dump -U bookhub_user -Fc bookhub_db > ~/bookhub.dump

docker compose down
docker volume ls | grep bookhub_data
docker volume rm <nome_do_volume_antigo>     # apaga os dados
docker compose up -d
docker compose logs -f ollama-pull           # esperar o download terminar

# deve imprimir 1024
curl -s localhost:11434/api/embed -d '{"model":"bge-m3","input":"teste"}' \
  | python3 -c 'import sys,json; print(len(json.load(sys.stdin)["embeddings"][0]))'

npm run migrate:up
npm run populate

npm run embed-books -- --limit 200           # medir a velocidade
npm run embed-books                          # carga completa (pode levar horas)
npm run dev
npm run eval-search
curl -i 'http://localhost:<PORT>/books/search/semantic?q=vampiro+na+Transilvânia'
```

- O `DATABASE_URL` local precisa de `?sslmode=disable`.
- O volume pode se chamar `server_bookhub_data` ou `bookhub_bookhub_data`. Conferir qual guarda o banco antes de apagar.
- Não usar `npm run migrate:down` para testar uma migration: ele reverte **todas**.

## Pendências e limitações

- Cerca de 80% dos livros do `books.jsonl` não têm descrição e 90% não têm gêneros, o que limita a qualidade. O `enrich-books` ajuda (tem custo de API); depois dele, rodar o `embed-books` de novo.
- Livros novos ou editados só ganham embedding quando a carga roda de novo. Agendar com `node-cron` é um próximo passo.
- Se o `bge-m3` decepcionar na avaliação, comparar com `qwen3-embedding:0.6b` (também 1024 dimensões, segundo conhecimento prévio a confirmar).
- Frontend ainda não usa o endpoint novo. Ao integrar, usar debounce, porque cada busca gera um embedding.
- Deploy em produção não foi tratado: o script atual não roda migrations nem sobe o Ollama.
- `BookRepository.save` aparenta estar quebrado (erro de sintaxe no `UPDATE`, entre outros, pela leitura do código). Não foi corrigido.
- O `npm audit` aponta 10 vulnerabilidades, ainda não analisadas.
