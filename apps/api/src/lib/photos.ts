import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { config } from "../config.ts";
import { badRequest } from "./errors.ts";

const dir = path.resolve(config.UPLOAD_DIR);

/**
 * Re-encodes every upload. That proves the bytes are really an image, caps the
 * size, and drops EXIF, which on phone photos carries the owner's GPS trail.
 * The result stays private until the worker has blurred any faces in it.
 */
export async function savePhoto(input: Buffer): Promise<{ key: string; data: Buffer }> {
  let data: Buffer;
  try {
    data = await sharp(input, { limitInputPixels: 50_000_000 })
      .rotate()
      .resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
  } catch {
    throw badRequest("That file could not be read as an image");
  }
  const key = `${randomUUID()}.webp`;
  await mkdir(path.join(dir, "private"), { recursive: true });
  await writeFile(privatePath(key), data);
  return { key, data };
}

const privatePath = (key: string) => path.join(dir, "private", path.basename(key));
const publicPath = (key: string) => path.join(dir, path.basename(key));

export const readOriginal = (key: string) => readFile(privatePath(key));
export const readPublic = (key: string) => readFile(publicPath(key));
export const publishPhoto = (key: string, blurred: Buffer) => writeFile(publicPath(key), blurred);
export const deleteOriginal = (key: string) => rm(privatePath(key), { force: true });
export const deletePhoto = async (key: string) => {
  await Promise.all([deleteOriginal(key), rm(publicPath(key), { force: true })]);
};
export const photoUrl = (key: string, ready: boolean) => (ready ? `/api/v1/photos/${key}` : null);
