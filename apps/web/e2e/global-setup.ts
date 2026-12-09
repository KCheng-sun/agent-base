import { resetDb } from "../tests/setup";

export default async function globalSetup() {
  await resetDb();
}
