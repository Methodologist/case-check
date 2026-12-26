/**
 * Saved photos live in a private S3 bucket, connected to the app as the Amplify `s3` integration,
 * which gives the server BUCKET_NAME and BUCKET_REGION and the right to read and write that bucket
 * only. Nothing in the bucket is public: pages show a photo through /api/checks/<id>/<file>, which
 * checks that the signed-in user owns the check first. Each environment writes and deletes only under
 * its own folder (photoSpace in lib/checks/saved.ts), because preview and production share the bucket.
 */
import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { deletableKeys, photoSpace } from "@/lib/checks/saved";

let client: S3Client | undefined;

function bucket(): { s3: S3Client; name: string } | null {
  const name = process.env.BUCKET_NAME;
  const region = process.env.BUCKET_REGION;
  if (!name || !region) return null;
  client ??= new S3Client({ region });
  return { s3: client, name };
}

export const photosConfigured = () => bucket() !== null;

/** This environment's folder in the shared bucket ("" when run locally). */
export const thisPhotoSpace = () => photoSpace(process.env.AMPLIFY_ENVIRONMENT_NAME);

export async function putPhoto(key: string, body: Uint8Array): Promise<void> {
  const b = bucket();
  if (!b) throw new Error("Photo storage is not set up (BUCKET_NAME, BUCKET_REGION).");
  await b.s3.send(new PutObjectCommand({ Bucket: b.name, Key: key, Body: body, ContentType: "image/jpeg" }));
}

export async function getPhoto(key: string): Promise<Uint8Array | null> {
  const b = bucket();
  if (!b) return null;
  try {
    const out = await b.s3.send(new GetObjectCommand({ Bucket: b.name, Key: key }));
    return out.Body ? await out.Body.transformToByteArray() : null;
  } catch (e) {
    if (e instanceof Error && e.name === "NoSuchKey") return null;
    throw e;
  }
}

/** Deletes the files this environment owns; a file shared with the other environment is left alone. */
export async function deletePhotos(keys: string[]): Promise<void> {
  const b = bucket();
  const own = deletableKeys(keys, thisPhotoSpace());
  if (!b || own.length === 0) return;
  await b.s3.send(new DeleteObjectsCommand({ Bucket: b.name, Delete: { Objects: own.map((Key) => ({ Key })), Quiet: true } }));
}
