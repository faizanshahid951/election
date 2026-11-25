import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { createReadStream, existsSync } from 'fs';
import { mkdir, writeFile } from 'fs/promises';
import { join, resolve } from 'path';

@Injectable()
export class EvidenceStore {
  root() {
    return resolve(process.env.STORAGE_LOCAL_DIR || join(process.cwd(), 'storage', 'evidence'));
  }

  async save(bytes: Buffer, extension: string) {
    const dir = this.root();
    await mkdir(dir, { recursive: true });
    const fileKey = `${randomUUID()}${extension}`;
    await writeFile(join(dir, fileKey), bytes);
    return fileKey;
  }

  open(fileKey: string) {
    if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(fileKey)) return null;
    const path = join(this.root(), fileKey);
    if (!existsSync(path)) return null;
    return createReadStream(path);
  }
}
