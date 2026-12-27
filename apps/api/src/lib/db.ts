import postgres from "postgres";
import { config } from "../config.ts";

export const sql = postgres(config.DATABASE_URL, {
  max: 15,
  transform: postgres.camel,
  onnotice: () => {},
});

export type Sql = postgres.Sql | postgres.TransactionSql;
