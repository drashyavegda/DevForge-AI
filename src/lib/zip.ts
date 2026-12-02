// ─────────────────────────────────────────────────────────────
// ZIP packaging (archiver, pure JS — no native deps).
//   • zipFiles:   from an in-memory file map (Supabase-backed) → Buffer
//   • zipDirectory: from a materialized scratch dir (dev/QA use)
// ─────────────────────────────────────────────────────────────
import fs from "fs";
import path from "path";
import archiver from "archiver";

/** Zip an in-memory file map into a Buffer (no disk required). */
export async function zipFiles(files: { path: string; content: string }[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const archive = archiver("zip", { zlib: { level: 6 } });
    const chunks: Buffer[] = [];
    archive.on("data", (c: Buffer) => chunks.push(c));
    archive.on("error", (err) => reject(err));
    archive.on("end", () => resolve(Buffer.concat(chunks)));
    for (const f of files) {
      if (!f.path || f.path.split("/").some((seg) => seg === ".." || seg === "")) {
        reject(new Error(`Illegal zip entry path: ${f.path}`));
        return;
      }
      archive.append(Buffer.from(f.content, "utf8"), { name: f.path });
    }
    archive.finalize();
  });
}

/** Zip a directory tree to a file (used with scratch dirs in local/dev flows). */
export async function zipDirectory(srcDir: string, destFile: string): Promise<number> {
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(destFile);
    const archive = archiver("zip", { zlib: { level: 6 } });
    output.on("close", () => resolve(archive.pointer()));
    archive.on("error", (err) => reject(err));
    output.on("error", (err) => reject(err));
    archive.pipe(output);
    archive.directory(srcDir, false);
    archive.finalize();
  });
}
