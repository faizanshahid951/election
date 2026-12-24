import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { createReadStream, existsSync } from 'fs';
import { chmod, mkdir, writeFile } from 'fs/promises';
import { join, resolve } from 'path';

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;

@Injectable()
export class EvidenceStore {
  root() {
    return resolve(process.env.STORAGE_LOCAL_DIR || join(process.cwd(), 'storage', 'evidence'));
  }

  async save(bytes: Buffer, extension: string) {
    const dir = this.root();
    const created = !existsSync(dir);
    await mkdir(dir, { recursive: true, mode: DIRECTORY_MODE });
    if (created) await chmod(dir, DIRECTORY_MODE);
    const fileKey = `${randomUUID()}${extension}`;
    const path = join(dir, fileKey);
    await writeFile(path, bytes, { mode: FILE_MODE });
    await chmod(path, FILE_MODE);
    return fileKey;
  }

  open(fileKey: string) {
    if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(fileKey)) return null;
    const path = join(this.root(), fileKey);
    if (!existsSync(path)) return null;
    return createReadStream(path);
  }
}
