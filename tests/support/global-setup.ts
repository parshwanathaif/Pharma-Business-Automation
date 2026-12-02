import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

/**
 * Prepare the isolated test database (never the application database):
 * create it if missing and apply migrations. Each test truncates it.
 */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://pls:pls_dev_password@localhost:5432/pls_test?schema=public";
  const u = new URL(url);
  const name = u.pathname.slice(1);
  if (!/_test$/.test(name)) throw new Error(`Refusing to run tests against non-test database "${name}"`);
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const client = new PrismaClient({ datasourceUrl: admin.toString() });
  const exists = await client.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM pg_database WHERE datname = '${name.replace(/'/g, "")}'`);
  if (!exists.length) await client.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
  await client.$disconnect();
  execSync("npx prisma migrate deploy", { stdio: "pipe", env: { ...process.env, DATABASE_URL: url } });
}
