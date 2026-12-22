import { DatabaseError } from "pg";

const rules: [RegExp, string][] = [
  [/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[token]"],
  [/\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}/g, "[password]"],
  [/(:\/\/[^:/\s"]*:)[^@\s"]+@/g, "$1[password]@"],
  [/(\\[nrt])?[\w.+-]+(?:@|%40)[\w-]+(?:\.[\w-]+)+/g, "$1[email]"],
  [/(?<=[^\\]":)\d{11}(?=[,}\]])/g, '"[cpf]"'],
  [/(?:(?<![\w.])|(?<=\\[nrt]))\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\w)/g, "[cpf]"],
];

/** Recebe a linha JSON já serializada, para cobrir também mensagens e stack traces. */
export const redactLine = (line: string) =>
  rules.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), line);

export const secretPaths = ["password", "passwordHash", "password_hash", "token", "authorization"]
  .flatMap(key => [key, `*.${key}`]);

/** Lista fechada: erros do Postgres e do body-parser carregam valores de colunas e o corpo da requisição. */
export function serializeError(error: unknown) {
  if (!(error instanceof Error)) return { message: String(error) };

  const { name, message, stack } = error;
  const cause = error.cause instanceof Error ? error.cause.message : undefined;

  if (!(error instanceof DatabaseError)) {
    return { type: name, message, stack, cause, code: (error as NodeJS.ErrnoException).code };
  }

  const { code, severity, table, column, constraint } = error;
  return { type: "DatabaseError", message, stack, code, severity, table, column, constraint };
}
