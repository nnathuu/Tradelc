import "dotenv/config";
import express from "express";
import cors from "cors";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { keccak256 } from "viem";

const PORT = process.env.PORT || 4000;
const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;
const UPLOAD_DIR = path.resolve("uploads");
const DB_FILE = path.resolve("metadata.json");
const ALLOWED = [".pdf", ".png", ".jpg", ".jpeg", ".txt"];
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const loadDb = () => (fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, "utf8")) : []);
const saveDb = (d) => fs.writeFileSync(DB_FILE, JSON.stringify(d, null, 2));

async function pinToIpfs(buffer, filename) {
  const form = new FormData();
  form.append("file", new Blob([buffer]), filename);
  const res = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.PINATA_JWT}` },
    body: form,
  });
  if (!res.ok) throw new Error("Pinata: " + (await res.text()));
  return (await res.json()).IpfsHash;
}

const app = express();
app.use(cors());
app.use(express.json());
app.use("/api/files", express.static(UPLOAD_DIR)); // chế độ lưu local

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Nộp chứng từ: lưu file ngoài chuỗi, trả về hash keccak256 + URI
app.post("/api/documents", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Thiếu file" });
    const ext = path.extname(req.file.originalname).toLowerCase();
    if (!ALLOWED.includes(ext)) return res.status(400).json({ error: "Định dạng không được hỗ trợ" });

    const fileHash = keccak256(new Uint8Array(req.file.buffer));
    const localName = fileHash.slice(2) + ext;
    fs.writeFileSync(path.join(UPLOAD_DIR, localName), req.file.buffer);

    let uri = `${PUBLIC_URL}/api/files/${localName}`;
    let cid = null;
    if (process.env.PINATA_JWT) {
      cid = await pinToIpfs(req.file.buffer, req.file.originalname);
      uri = `ipfs://${cid}`;
    }

    const rec = {
      lcId: req.body.lcId, uploader: req.body.uploader,
      filename: req.file.originalname, size: req.file.size,
      fileHash, cid, uri, createdAt: new Date().toISOString(),
    };
    const db = loadDb(); db.push(rec); saveDb(db);
    res.json(rec);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/documents/:lcId", (req, res) => {
  res.json(loadDb().filter((d) => d.lcId === req.params.lcId));
});

app.listen(PORT, () => console.log(`Backend chạy tại ${PUBLIC_URL}`));