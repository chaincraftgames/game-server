import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { SpecRef, SpecSource } from "#chaincraft/spec-source.js";

/** Also keeps a version id from leaving the directory. */
const SAFE_VERSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Serves `<dir>/<versionId>.yaml`. For self-hosting: the caller sends each file's sha256 as `specHash`. */
export class FileSpecSource implements SpecSource {
  constructor(private readonly dir: string) {}

  async get({ versionId }: SpecRef): Promise<Uint8Array | null> {
    if (!SAFE_VERSION_ID.test(versionId)) return null;
    try {
      return await readFile(join(this.dir, `${versionId}.yaml`));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }
}
